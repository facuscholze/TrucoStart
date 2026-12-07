import { randomUUID } from 'node:crypto';
import { chooseBotAction, type PlayerView } from '@truco/engine';
import { type WsEnvelope, WsEnvelopeSchema } from '@truco/shared';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';

/**
 * Cliente de juego sin navegador para los E2E de torneo.
 *
 * Jugar un cruce con cuatro navegadores reales cuesta minutos por partida (cada turno espera
 * al DOM de cuatro pestañas), y un torneo 2v2 tiene tres cruces: se pasaba del tiempo del
 * runner. Acá los cuatro asientos juegan por WebSocket contra el game-server real, con las
 * mismas reglas, el mismo motor y la misma persistencia; el navegador queda para lo que
 * tiene que verse en pantalla: inscripción, llave y resultado.
 *
 * Las decisiones se piden al bot del motor (`chooseBotAction`): no valida la interfaz, pero
 * sí valida turnos, cantos y resolución del cruce, que es lo que mira el torneo.
 */
export class TournamentWsPlayer {
  readonly userId: string;
  readonly nickname: string;
  socket!: ClientSocket;
  latestView: PlayerView | null = null;
  private readonly transcriptEvents: WsEnvelope[] = [];
  private readonly serverErrors: string[] = [];
  private lastSeq = 0;

  constructor(input: { readonly userId: string; readonly nickname: string }) {
    this.userId = input.userId;
    this.nickname = input.nickname;
  }

  async connect(gameServerUrl: string, ticket: string): Promise<void> {
    this.socket = createSocketClient(gameServerUrl, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth: { token: ticket },
    });
    this.socket.on('envelope', (raw: unknown) => {
      const parsed = WsEnvelopeSchema.parse(raw);
      this.transcriptEvents.push(parsed);
      if (typeof parsed.seq === 'number' && parsed.seq > this.lastSeq) this.lastSeq = parsed.seq;
      const view = parsed.payload['view'];
      if (view && typeof view === 'object') this.latestView = view as unknown as PlayerView;
      // Un rechazo del servidor (acción ilegal, ticket vencido, asiento ocupado) se guarda para
      // que el test lo muestre como causa en vez de morir con un timeout sin explicación.
      if (parsed.type === 'error') {
        this.serverErrors.push(
          String(parsed.payload['message'] ?? parsed.payload['code'] ?? 'error sin detalle'),
        );
      }
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Timeout conectando al game-server')),
        10_000,
      );
      this.socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      this.socket.once('connect_error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  send(type: string, payload: Record<string, unknown>): void {
    this.socket.emit('envelope', { eventId: randomUUID(), ts: Date.now(), type, payload });
  }

  /** Errores que el game-server devolvió a este asiento durante la partida. */
  errors(): readonly string[] {
    return this.serverErrors;
  }

  /**
   * Todo lo que el servidor le mandó a este asiento.
   *
   * Lo usa la auditoría de espectadores para saber **qué cartas se jugaron de verdad**: si el test
   * comparara la pantalla del espectador contra su propio snapshot, estaría validando la salida
   * contra sí misma.
   */
  transcript(): ReadonlyArray<{
    readonly type: string;
    readonly payload: Record<string, unknown>;
  }> {
    return this.transcriptEvents;
  }

  /**
   * Ejecuta **una** acción legal, con la última vista recibida.
   *
   * A diferencia de `playToEnd`, no espera a que el servidor confirme antes de devolver: sirve
   * para los escenarios que sólo necesitan que la partida avance unas cuantas jugadas (la
   * auditoría de la vista de espectador, que necesita cartas jugadas y marcador, no una partida
   * entera).
   */
  playOneAction(roomId: string): void {
    if (!this.latestView) return;
    this.applyBotDecision(roomId, this.latestView);
  }

  ended(): boolean {
    return this.transcriptEvents.some((event) => event.type === 'game.ended');
  }

  /**
   * `true` si el equipo de este asiento ganó la partida, según `game.ended` del servidor; `null`
   * mientras no terminó. Es lo que pasó en la mesa: el cuadro tiene que decir lo mismo.
   */
  wonAtTable(): boolean | null {
    const ended = this.transcriptEvents.find((event) => event.type === 'game.ended');
    if (!ended || !this.latestView) return null;
    return ended.payload['winnerTeam'] === this.latestView.myTeam;
  }

  disconnect(): void {
    this.socket?.disconnect();
  }

  /**
   * Juega hasta que la partida termina, usando las decisiones del bot del motor.
   *
   * Con `foldEveryHand` el asiento se va al mazo cada vez que puede: así un E2E decide qué lado
   * gana sin tocar el motor ni el servidor, sólo con jugadas legales.
   */
  async playToEnd(
    roomId: string,
    timeoutMs: number,
    options: { readonly foldEveryHand?: boolean } = {},
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.ended()) return;
      const view = this.latestView;
      if (!view) {
        await sleep(20);
        continue;
      }
      // Sólo actúa a quien le toca y tiene una acción legal pendiente.
      if (view.hand.activeSeat !== view.mySeat || view.legalActions.length === 0) {
        await sleep(15);
        continue;
      }
      const before = this.lastSeq;
      if (options.foldEveryHand && view.legalActions.some((a) => a.type === 'FOLD_HAND')) {
        this.send('game.foldHand', { roomId });
      } else {
        this.applyBotDecision(roomId, view);
      }
      const waitUntil = Date.now() + 2_000;
      while (Date.now() < waitUntil && this.lastSeq <= before && !this.ended()) await sleep(10);
    }
    throw new Error(`La partida del torneo no terminó en ${timeoutMs} ms (${this.nickname}).`);
  }

  private applyBotDecision(roomId: string, view: PlayerView): void {
    const action = chooseBotAction(view);
    if (action.type === 'PLAY_CARD') {
      this.send('game.playCard', { roomId, cardId: action.cardId });
    } else if (action.type === 'FOLD_HAND') {
      this.send('game.foldHand', { roomId });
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
