import { randomUUID } from 'node:crypto';
import { chooseBotAction, type PlayerView } from '@truco/engine';
import type { InMemoryMatchLifecycleBus } from '@truco/game-server';
import { type MatchLifecycleEvent, type WsEnvelope, WsEnvelopeSchema } from '@truco/shared';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';

export class BotSeatClient {
  readonly transcript: WsEnvelope[] = [];
  latestView: PlayerView | null = null;
  private socket!: ClientSocket;
  private lastSeq = 0;

  async connect(gameServerUrl: string, ticket: string): Promise<void> {
    this.socket = createSocketClient(gameServerUrl, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth: { token: ticket },
    });
    this.socket.on('envelope', (raw: unknown) => {
      const parsed = WsEnvelopeSchema.parse(raw);
      this.transcript.push(parsed);
      if (typeof parsed.seq === 'number' && parsed.seq > this.lastSeq) this.lastSeq = parsed.seq;
      const view = parsed.payload['view'];
      if (view && typeof view === 'object') this.latestView = view as unknown as PlayerView;
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout conectando al game-server')), 5_000);
      this.socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      this.socket.once('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  send(type: string, payload: Record<string, unknown>): void {
    this.socket.emit('envelope', { eventId: randomUUID(), ts: Date.now(), type, payload });
  }

  async join(roomId: string): Promise<WsEnvelope> {
    const from = this.transcript.length;
    this.send('table.join', { roomId });
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const answer = this.transcript
        .slice(from)
        .find((env) => env.type === 'table.state' || env.type === 'error');
      if (answer) return answer;
      await sleep(20);
    }
    throw new Error(`Sin respuesta a table.join en ${roomId}`);
  }

  ended(): boolean {
    return this.transcript.some((env) => env.type === 'game.ended');
  }

  async playToEnd(roomId: string, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.ended()) return;
      const view = this.latestView;
      if (!view || view.hand.activeSeat !== view.mySeat || view.legalActions.length === 0) {
        await sleep(10);
        continue;
      }
      const before = this.lastSeq;
      this.applyBotDecision(roomId, view);
      const waitUntil = Date.now() + 2_000;
      while (Date.now() < waitUntil && this.lastSeq <= before && !this.ended()) await sleep(5);
    }
    throw new Error(`La partida no terminó en ${timeoutMs} ms`);
  }

  close(): void {
    this.socket?.disconnect();
  }

  private applyBotDecision(roomId: string, view: PlayerView): void {
    const action = chooseBotAction(view);
    if (action.type === 'PLAY_CARD') {
      this.send('game.playCard', { roomId, cardId: action.cardId });
    } else if (
      action.type === 'CALL_TRUCO' ||
      action.type === 'CALL_ENVIDO' ||
      action.type === 'CALL_FLOR'
    ) {
      this.send('game.call', { roomId, type: action.bid });
    } else if (action.type === 'RESPOND_TRUCO') {
      this.send('game.respond', { roomId, call: 'TRUCO', answer: action.decision });
    } else if (action.type === 'RESPOND_ENVIDO') {
      this.send('game.respond', { roomId, call: 'ENVIDO', answer: action.decision });
    } else if (action.type === 'RESPOND_FLOR') {
      this.send('game.respond', { roomId, call: 'FLOR', answer: action.decision });
    } else {
      this.send('game.foldHand', { roomId });
    }
  }
}

/**
 * Resuelve cuando la API ya procesó el primer evento que cumple `matches`.
 *
 * El bus avisa a los suscriptores de a uno y en el orden en que se anotaron. La API se anota al
 * arrancar, así que un suscriptor anotado después recibe el evento cuando la API ya terminó.
 */
export function lifecycleProcessed(
  bus: InMemoryMatchLifecycleBus,
  matches: (event: MatchLifecycleEvent) => boolean,
): Promise<void> {
  return new Promise((resolve) => {
    const unsubscribe = bus.subscribe((event) => {
      if (!matches(event)) return;
      unsubscribe();
      resolve();
    });
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitUntil<T>(
  label: string,
  read: () => Promise<T | null | undefined>,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== null && value !== undefined) return value;
    await sleep(50);
  }
  throw new Error(`Timeout esperando ${label}`);
}
