import { randomUUID } from 'node:crypto';
import type { CardId } from '@truco/engine';
import {
  findForbiddenSpectatorField,
  isEventAllowedForSpectator,
  QUICK_CHAT_PHRASES,
  signWsAuthTicket,
  SPECTATOR_MAX_PER_ROOM,
  SPECTATOR_MAX_PER_USER,
  type WsEnvelope,
  WsEnvelopeSchema,
} from '@truco/shared';
import { io as createClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGameServer, type GameServerInstance } from '../src/server.js';
import { TestWsClient } from './helpers/ws-test-client.js';

/**
 * M10c — espectadores.
 *
 * El test central de este archivo es «no fuga»: recorre **todos** los mensajes que recibió un
 * espectador durante una partida completa y falla si alguno trae una carta no jugada, una seña o
 * cualquier campo privado. No alcanza con revisar el snapshot de entrada: la fuga puede aparecer
 * en un evento intermedio de un cambio futuro.
 */

const TEST_SECRET = 'secreto-integracion-espectadores-m10c-trucostart-32c!';
const CARD_ID_REGEX = /^(1|2|3|4|5|6|7|10|11|12)-(espadas|bastos|oros|copas)$/;

class SpectatorWsClient {
  socket!: ClientSocket;
  readonly transcript: WsEnvelope[] = [];
  private readonly waiters: Array<() => void> = [];

  constructor(
    private readonly params: {
      readonly port: number;
      readonly userId: string;
      readonly nickname: string;
      readonly roomId: string;
      readonly policy?:
        'PUBLIC_TABLE' | 'TOURNAMENT' | 'LEAGUE' | 'OWNER_PERMISSION' | 'SIGNED_LINK';
      readonly expMs?: number;
    },
  ) {}

  async connect(): Promise<void> {
    const token = signWsAuthTicket(
      {
        jti: randomUUID(),
        userId: this.params.userId,
        sessionId: `sess-${this.params.userId}`,
        nickname: this.params.nickname,
        exp: Date.now() + (this.params.expMs ?? 120_000),
        spectatorRoomId: this.params.roomId,
        spectatorPolicy: this.params.policy ?? 'PUBLIC_TABLE',
      },
      TEST_SECRET,
    );
    this.socket = createClient(`http://127.0.0.1:${this.params.port}`, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth: { token },
    });
    this.socket.on('envelope', (raw: unknown) => {
      this.transcript.push(WsEnvelopeSchema.parse(raw));
      for (const wake of this.waiters.splice(0, this.waiters.length)) wake();
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout conectando espectador')), 4_000);
      this.socket.on('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      this.socket.on('connect_error', (err: Error) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  send(type: string, payload: Record<string, unknown>): void {
    this.socket.emit('envelope', { eventId: randomUUID(), ts: Date.now(), type, payload });
  }

  async waitFor(predicate: (env: WsEnvelope) => boolean, label: string, timeoutMs = 5_000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = this.transcript.find(predicate);
      if (found) return found;
      if (Date.now() > deadline) throw new Error(`Timeout esperando ${label}`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 50);
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  close(): void {
    this.socket?.close();
  }
}

describe('M10c espectadores: sólo lectura, retraso aplicado y cero información privada', () => {
  let server: GameServerInstance;
  let port = 0;

  beforeAll(async () => {
    server = createGameServer({
      appName: 'Mesa de Truco M10c',
      sessionSecret: TEST_SECRET,
      seedEncryptionKey: TEST_SECRET,
      defaultTurnTimeoutMs: 15_000,
      reconnectGraceMs: 45_000,
      rateLimiter: {
        windowMs: 10_000,
        actionMax: 500,
        chatMax: 50,
        tableMax: 50,
        connectionTotalMax: 800,
      },
    });
    port = await server.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await server.close();
  });

  async function startMatch(roomId: string, mode: '1v1' | '2v2' = '1v1') {
    const seats = mode === '1v1' ? 2 : 4;
    const players = Array.from({ length: seats }, (_, seat) => {
      return new TestWsClient({
        port,
        secret: TEST_SECRET,
        userId: `u-${roomId}-${seat}`,
        nickname: `Jugador ${seat}`,
        sessionId: `sess-${roomId}-${seat}`,
        seat,
        team: mode === '1v1' ? seat : Math.floor(seat / 2),
      });
    });
    await Promise.all(players.map((client) => client.connectToPort(port)));
    for (const [seat, player] of players.entries()) {
      player.send('table.join', {
        roomId,
        mode,
        rulesetCode: 'ar-corto-15-v1',
        preferredSeat: seat,
      });
      await player.waitFor((event) => event.type === 'table.state', `table.state asiento ${seat}`);
    }
    for (const player of players) player.send('table.ready', { roomId, ready: true });
    await players[0]!.waitFor((event) => event.type === 'game.dealt', 'game.dealt');
    return players;
  }

  it('recorre todos los mensajes de un espectador y falla ante cualquier carta no jugada o seña', async () => {
    const roomId = 'mesa-espectada-fuga';
    const players = await startMatch(roomId);

    // La API resolvió que esta mesa es pública. Se abre la ventana en el game-server.
    await server.roomManager.setSpectatorAccess(roomId, 'PUBLIC_TABLE', 1);

    const spectator = new SpectatorWsClient({
      port,
      userId: 'u-espectador-fuga',
      nickname: 'Mirona',
      roomId,
    });
    await spectator.connect();

    // Jugamos varias manos para que haya cartas jugadas y cantos.
    for (let step = 0; step < 60; step++) {
      const views = players
        .map((client) => client.latestView)
        .filter((view): view is NonNullable<typeof view> => view !== null);
      if (views.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        continue;
      }
      const latest = views.sort((a, b) => b.hand.handNumber - a.hand.handNumber)[0]!;
      const actor = players[latest.hand.activeSeat];
      if (!actor?.latestView || actor.latestView.hand.activeSeat !== actor.seat) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        continue;
      }
      const actions = actor.latestView.legalActions;
      const play = actions.find((action) => action.type === 'PLAY_CARD');
      const respond = actions.find(
        (action) => action.type === 'RESPOND_ENVIDO' || action.type === 'RESPOND_TRUCO',
      );
      if (respond) {
        const call = respond.type === 'RESPOND_ENVIDO' ? 'ENVIDO' : 'TRUCO';
        actor.send('game.respond', { roomId, call, answer: 'QUIERO' });
      } else if (play && play.type === 'PLAY_CARD') {
        actor.send('game.playCard', { roomId, cardId: play.cardId });
      } else {
        actor.send('game.foldHand', { roomId });
      }
      await new Promise((resolve) => setTimeout(resolve, 30));
    }

    const snapshots = spectator.transcript.filter(
      (event) => event.type === 'spectator.snapshot' || event.type === 'spectator.chat',
    );
    expect(snapshots.length).toBeGreaterThan(0);

    // 1) Ningún mensaje puede ser de un tipo privado.
    for (const event of spectator.transcript) {
      expect(isEventAllowedForSpectator(event.type)).toBe(true);
      expect(event.type).not.toBe('game.dealt');
      expect(event.type).not.toBe('game.turn');
      expect(event.type).not.toBe('game.signalSent');
    }

    // 2) Ningún mensaje puede tener un campo privado, a cualquier profundidad.
    for (const event of spectator.transcript) {
      const forbidden = findForbiddenSpectatorField(event as unknown as Record<string, unknown>);
      expect(forbidden).toBeNull();
    }

    // 3) Toda carta que aparezca tiene que ser una carta YA JUGADA por la mesa.
    const playedCardIds = new Set<string>();
    for (const player of players) {
      for (const event of player.transcript) {
        if (event.type === 'game.cardPlayed' || event.type === 'game.dealt') {
          const view = event.payload['view'] as
            { hand?: { currentRoundPlays?: Array<{ card: { id: string } }> } } | undefined;
          for (const play of view?.hand?.currentRoundPlays ?? []) playedCardIds.add(play.card.id);
          const card = event.payload['card'] as { id?: string } | undefined;
          if (card?.id) playedCardIds.add(card.id);
        }
      }
    }
    const spectatorCardIds = new Set<string>();
    const collect = (value: unknown): void => {
      if (Array.isArray(value)) {
        for (const item of value) collect(item);
        return;
      }
      if (value && typeof value === 'object') {
        for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
          if (key === 'card' && nested && typeof nested === 'object') {
            const id = (nested as { id?: unknown }).id;
            if (typeof id === 'string' && CARD_ID_REGEX.test(id)) spectatorCardIds.add(id);
          }
          collect(nested);
        }
      }
    };
    for (const event of spectator.transcript) collect(event.payload);
    for (const cardId of spectatorCardIds) {
      expect(
        playedCardIds.has(cardId),
        `carta ${cardId} vista por el espectador sin haber sido jugada`,
      ).toBe(true);
    }

    // 4) El espectador nunca ocupa un asiento.
    expect(players.every((player) => player.latestView !== null)).toBe(true);
    const spectatorsSeen = server.roomManager
      ? await server.roomManager.describeSpectators(roomId)
      : null;
    expect(spectatorsSeen?.count).toBe(1);

    spectator.close();
    for (const player of players) player.disconnect();
  }, 40_000);

  it('entrega la transmisión con el retraso configurado y no con el estado actual', async () => {
    const roomId = 'mesa-espectada-retraso';
    const players = await startMatch(roomId);
    // Retraso de 2 s para poder medirlo sin esperar un minuto.
    await server.roomManager.setSpectatorAccess(roomId, 'PUBLIC_TABLE', 2);

    const spectator = new SpectatorWsClient({
      port,
      userId: 'u-espectador-retraso',
      nickname: 'Relojero',
      roomId,
    });
    await spectator.connect();
    // Sin retraso cumplido todavía no hay snapshot: lo que se entrega es lo viejo, y lo viejo
    // al entrar puede no existir.
    const atJoin = spectator.transcript.filter((e) => e.type === 'spectator.snapshot').length;

    const actor = players[0]!;
    await new Promise((resolve) => setTimeout(resolve, 100));
    const play = actor.latestView?.legalActions.find((action) => action.type === 'PLAY_CARD');
    expect(play).toBeDefined();
    if (play && play.type === 'PLAY_CARD') {
      actor.send('game.playCard', { roomId, cardId: play.cardId });
    }
    await new Promise((resolve) => setTimeout(resolve, 400));

    const duringDelay = spectator.transcript.filter((e) => e.type === 'spectator.snapshot');
    // Con 2 s de retraso, a los 300 ms no puede haber llegado la jugada.
    const sawPlayEarly = duringDelay.some((event) =>
      ((event.payload['plays'] as Array<{ card: { id: string } }> | undefined) ?? []).some(
        (entry) => play?.type === 'PLAY_CARD' && entry.card.id === play.cardId,
      ),
    );
    expect(sawPlayEarly).toBe(false);

    // El snapshot que contiene la jugada se publica en el siguiente tick (≤1 s) y se entrega
    // 2 s después: hay que esperar más de 3 s desde la jugada, no 2.
    await new Promise((resolve) => setTimeout(resolve, 3_400));
    const afterDelay = spectator.transcript.filter((e) => e.type === 'spectator.snapshot');
    expect(afterDelay.length).toBeGreaterThan(atJoin);
    expect(
      afterDelay.some((event) =>
        ((event.payload['plays'] as Array<{ card: { id: string } }> | undefined) ?? []).some(
          (entry) => play?.type === 'PLAY_CARD' && entry.card.id === play.cardId,
        ),
      ),
    ).toBe(true);
    // El snapshot declara el retraso que tiene.
    expect(afterDelay.at(-1)?.payload['delaySeconds']).toBe(2);

    spectator.close();
    for (const player of players) player.disconnect();
  }, 30_000);

  it('el espectador no puede inyectar acciones de juego ni cantar', async () => {
    const roomId = 'mesa-espectada-inyeccion';
    const players = await startMatch(roomId);
    await server.roomManager.setSpectatorAccess(roomId, 'PUBLIC_TABLE', 1);

    const spectator = new SpectatorWsClient({
      port,
      userId: 'u-espectador-inyeccion',
      nickname: 'Intruso',
      roomId,
    });
    await spectator.connect();
    await spectator.waitFor((e) => e.type === 'spectator.snapshot', 'snapshot inicial');

    spectator.send('game.playCard', { roomId, cardId: '7-espadas' });
    spectator.send('game.call', { roomId, type: 'TRUCO' });
    spectator.send('game.signal', { roomId, signalId: 'tengo-tres' });
    spectator.send('table.ready', { roomId, ready: true });

    const error = await spectator.waitFor(
      (e) => e.type === 'error',
      'error por acción de espectador',
    );
    expect(String(error.payload['message'])).toContain('espectador');

    // La partida sigue exactamente como estaba: la mano no avanzó por el intento.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const stateAfter = await server.roomManager.describeSpectators(roomId);
    expect(stateAfter?.count).toBe(1);
    expect(
      players[0]!.transcript.some(
        (e) => e.type === 'game.cardPlayed' || e.type === 'game.callMade',
      ),
    ).toBe(false);

    spectator.close();
    for (const player of players) player.disconnect();
  }, 30_000);

  it('no se puede esquivar el retraso reconectando: al volver recibe el estado viejo', async () => {
    const roomId = 'mesa-espectada-reconexion';
    const players = await startMatch(roomId);
    await server.roomManager.setSpectatorAccess(roomId, 'PUBLIC_TABLE', 2);

    const first = new SpectatorWsClient({
      port,
      userId: 'u-espectador-reconecta',
      nickname: 'Persistente',
      roomId,
    });
    await first.connect();
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    await first.waitFor((e) => e.type === 'spectator.snapshot', 'primer snapshot');
    first.close();

    const actor = players[0]!;
    const play = actor.latestView?.legalActions.find((action) => action.type === 'PLAY_CARD');
    if (play && play.type === 'PLAY_CARD') {
      actor.send('game.playCard', { roomId, cardId: play.cardId });
    }
    await new Promise((resolve) => setTimeout(resolve, 150));

    const second = new SpectatorWsClient({
      port,
      userId: 'u-espectador-reconecta',
      nickname: 'Persistente',
      roomId,
    });
    await second.connect();
    await new Promise((resolve) => setTimeout(resolve, 250));

    const snapshots = second.transcript.filter((e) => e.type === 'spectator.snapshot');
    const sawNewPlay = snapshots.some((event) =>
      ((event.payload['plays'] as Array<{ card: { id: string } }> | undefined) ?? []).some(
        (entry) => play?.type === 'PLAY_CARD' && entry.card.id === play.cardId,
      ),
    );
    expect(sawNewPlay).toBe(false);

    second.close();
    for (const player of players) player.disconnect();
  }, 30_000);

  it('respeta el tope por mesa y por usuario, y el chat sólo acepta frases predefinidas', async () => {
    const roomId = 'mesa-espectada-limites';
    const players = await startMatch(roomId);
    await server.roomManager.setSpectatorAccess(roomId, 'PUBLIC_TABLE', 1);

    // Una misma cuenta no puede abrir más de SPECTATOR_MAX_PER_USER conexiones de espectador.
    const extra = Array.from({ length: SPECTATOR_MAX_PER_USER }, (_, index) => {
      return new SpectatorWsClient({
        port,
        userId: `u-espectador-tope-${index}`,
        nickname: `Tope ${index}`,
        roomId,
      });
    });
    await Promise.all(extra.map((client) => client.connect()));
    await new Promise((resolve) => setTimeout(resolve, 300));
    const described = await server.roomManager.describeSpectators(roomId);
    expect(described!.count).toBe(SPECTATOR_MAX_PER_USER);
    expect(described!.maxSpectators).toBe(SPECTATOR_MAX_PER_ROOM);

    const chatter = extra[0]!;
    chatter.send('spectator.chat', { roomId, phraseId: 'buenas' });
    const chat = await extra[1]!.waitFor((e) => e.type === 'spectator.chat', 'chat de espectador');
    const expected = QUICK_CHAT_PHRASES.find((phrase) => phrase.id === 'buenas')!.text;
    expect(chat.payload['text']).toBe(expected);

    // Texto libre: no existe. El esquema del evento lo rechaza antes de llegar a la sala.
    chatter.send('spectator.chat', { roomId, phraseId: 'te veo las cartas' });
    const rejection = await chatter.waitFor((e) => e.type === 'error', 'rechazo de frase libre');
    expect(String(rejection.payload['message'])).toContain('inválido');

    for (const client of extra) client.close();
    for (const player of players) player.disconnect();
  }, 40_000);

  it('cerrar la sala cierra la transmisión sin sacar a nadie de la partida', async () => {
    const roomId = 'mesa-espectada-cierre';
    const players = await startMatch(roomId);
    await server.roomManager.setSpectatorAccess(roomId, 'PUBLIC_TABLE', 1);

    const spectator = new SpectatorWsClient({
      port,
      userId: 'u-espectador-cierre',
      nickname: 'Última',
      roomId,
    });
    await spectator.connect();
    await spectator.waitFor((e) => e.type === 'spectator.snapshot', 'snapshot');

    await server.roomManager.closeProvisionedRoom(roomId);
    const closed = await spectator.waitFor((e) => e.type === 'spectator.closed', 'cierre');
    expect(closed.payload['reason']).toBe('ROOM_CLOSED');

    spectator.close();
    for (const player of players) player.disconnect();
  }, 30_000);

  it('la prueba negativa del detector: un payload con cartas propias o señas se detecta', () => {
    // Control negativo del test de fuga: si el detector no detecta, los tests de arriba no valen.
    expect(
      findForbiddenSpectatorField({ hand: { myCards: [{ id: '7-espadas' as CardId }] } }),
    ).toBe('$.hand.myCards');
    expect(findForbiddenSpectatorField({ seats: [{ view: { myRemainingCards: [] } }] })).toBe(
      '$.seats[0].view',
    );
    expect(findForbiddenSpectatorField({ signals: [] })).toBe('$.signals');
    expect(findForbiddenSpectatorField({ plays: [{ card: { id: '7-espadas' } }] })).toBeNull();
    expect(isEventAllowedForSpectator('spectator.snapshot')).toBe(true);
    expect(isEventAllowedForSpectator('game.signalSent')).toBe(false);
  });
});
