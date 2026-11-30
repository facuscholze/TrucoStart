import { randomUUID } from 'node:crypto';
import {
  findForbiddenSpectatorField,
  isSpectatorChatPhrase,
  QUICK_CHAT_PHRASES,
  SPECTATOR_MAX_PER_ROOM,
  SPECTATOR_MAX_PER_USER,
  type SpectatorAccessReason,
  type SpectatorClosedReason,
  type SpectatorSnapshot,
  type WsEnvelope,
} from '@truco/shared';
import type { GameState } from '@truco/engine';
import type { Socket } from 'socket.io';

/**
 * Espectadores de una sala: presencia, retraso y chat moderado.
 *
 * Decisiones que sostienen la garantía de que un espectador **nunca** ve información privada:
 *
 * 1. **Un espectador no es un asiento.** Guarda su propio `socketId` en `spectators`, fuera de
 *    `socketsBySeat`. Ningún evento con audiencia `SEAT`/`TEAM` se le entrega, porque la entrega
 *    de la sala recorre los asientos. No hay que "filtrar" nada: no hay camino.
 * 2. **Lo que ve es una foto vieja.** Se guarda una cola de `SpectatorSnapshot` con su instante y
 *    se entrega el snapshot más reciente cuyo instante sea ≤ `now − retraso`. El reloj lo inyecta
 *    la sala (`nowFn`), así que el retraso se puede probar sin esperar un minuto real.
 * 3. **El retraso no se saltea reconectando.** El espectador que se va y vuelve recibe el snapshot
 *    de `now − retraso` de ese momento —nunca uno más nuevo—, y la cola no se reinicia. Si la
 *    mesa cambia el retraso al alza, la cola existente se descarta y se vuelve a llenar desde el
 *    estado actual: es la única forma de no revelar el tramo que el retraso nuevo debería tapar.
 * 4. **No consume asientos ni afecta la partida.** Su desconexión sólo lo saca de `spectators`.
 */

/** Un snapshot guardado con el instante en que se tomó, para poder entregarlo con retraso. */
interface BufferedSnapshot {
  readonly atMs: number;
  readonly snapshot: SpectatorSnapshot;
}

interface SpectatorEntry {
  readonly spectatorId: string;
  readonly userId: string;
  readonly nickname: string | null;
  readonly socket: Socket;
  readonly policy: SpectatorAccessReason;
  readonly joinedAtMs: number;
}

export interface JoinSpectatorInput {
  readonly socket: Socket;
  readonly userId: string;
  readonly nickname: string | null;
  readonly policy: SpectatorAccessReason;
}

export type JoinSpectatorResult =
  | { readonly ok: true; readonly spectatorId: string; readonly delaySeconds: number }
  | { readonly ok: false; readonly code: 'ROOM_FULL' | 'USER_LIMIT' };

/** Cuántos snapshots se guardan. Con un retraso máximo de 300 s y un tick de 1 s, 400 alcanza. */
const MAX_BUFFERED_SNAPSHOTS = 400;

/** Frecuencia con la que se publica el snapshot a los espectadores (independiente del retraso). */
export const SPECTATOR_TICK_INTERVAL_MS = 1_000;

/**
 * Anti-flood del chat de espectadores: una frase cada 3 s y 20 por minuto.
 * Es más estricto que el chat de la mesa porque hay muchos más espectadores que jugadores.
 */
const CHAT_MIN_INTERVAL_MS = 3_000;
const CHAT_WINDOW_MS = 60_000;
const CHAT_WINDOW_MAX = 20;

export class SpectatorRegistry {
  private readonly spectators = new Map<string, SpectatorEntry>();
  private readonly spectatorIdBySocket = new Map<string, string>();
  private buffer: BufferedSnapshot[] = [];
  private delaySeconds: number;
  private chatTimestamps = new Map<string, number[]>();
  private accessWindow: SpectatorAccessReason | null = null;

  constructor(options: { readonly delaySeconds: number }) {
    this.delaySeconds = options.delaySeconds;
  }

  getDelaySeconds(): number {
    return this.delaySeconds;
  }

  getPolicy(): SpectatorAccessReason | null {
    return this.accessWindow;
  }

  count(): number {
    return this.spectators.size;
  }

  countForUser(userId: string): number {
    let count = 0;
    for (const entry of this.spectators.values()) {
      if (entry.userId === userId) count++;
    }
    return count;
  }

  hasSpectator(socketId: string): boolean {
    return this.spectatorIdBySocket.has(socketId);
  }

  /**
   * Abre (o cierra) la ventana de espectadores de la sala.
   *
   * Al cambiar el retraso se descarta la cola: los snapshots viejos se tomaron con otro retraso y
   * entregarlos revelaría justo el tramo que el retraso nuevo tiene que tapar.
   */
  setAccess(policy: SpectatorAccessReason | null, delaySeconds: number): void {
    const changedDelay = delaySeconds !== this.delaySeconds;
    this.accessWindow = policy;
    this.delaySeconds = delaySeconds;
    if (changedDelay) this.buffer = [];
    if (policy === null) {
      // Cerrar la ventana no expulsa a quien ya está mirando: la política se evalúa al entrar.
      // (Decisión en ADR-036: cortar transmisiones en curso castigaría al público por un cambio
      // administrativo; lo que no se permite es entrar a la mesa una vez cerrada.)
    }
  }

  join(input: JoinSpectatorInput): JoinSpectatorResult {
    if (this.accessWindow === null) {
      // Defensa en profundidad: la API ya niega el acceso, pero el game-server no confía en ella.
      return { ok: false, code: 'USER_LIMIT' };
    }
    if (this.spectators.size >= SPECTATOR_MAX_PER_ROOM) {
      return { ok: false, code: 'ROOM_FULL' };
    }
    if (this.countForUser(input.userId) >= SPECTATOR_MAX_PER_USER) {
      return { ok: false, code: 'USER_LIMIT' };
    }

    const spectatorId = randomUUID();
    this.spectators.set(spectatorId, {
      spectatorId,
      userId: input.userId,
      nickname: input.nickname,
      socket: input.socket,
      policy: input.policy,
      joinedAtMs: Date.now(),
    });
    this.spectatorIdBySocket.set(input.socket.id, spectatorId);

    // Al entrar recibe el snapshot vigente **con el retraso aplicado**, no el actual.
    const due = this.snapshotDueNow();
    if (due) this.emitSnapshot(input.socket, due);
    return { ok: true, spectatorId, delaySeconds: this.delaySeconds };
  }

  leave(socketId: string): void {
    const spectatorId = this.spectatorIdBySocket.get(socketId);
    if (!spectatorId) return;
    this.spectatorIdBySocket.delete(socketId);
    this.spectators.delete(spectatorId);
    this.chatTimestamps.delete(spectatorId);
  }

  /** Publica un snapshot nuevo en la cola y entrega lo que ya cumplió el retraso. */
  recordSnapshot(snapshot: SpectatorSnapshot, nowMs: number): void {
    this.buffer.push({ atMs: nowMs, snapshot });
    if (this.buffer.length > MAX_BUFFERED_SNAPSHOTS) {
      this.buffer = this.buffer.slice(-MAX_BUFFERED_SNAPSHOTS);
    }
    // Guarda extra: un snapshot con un campo privado no sale nunca, ni siquiera por error de un
    // futuro cambio en la proyección. Preferimos no emitir a filtrar.
    const last = this.buffer[this.buffer.length - 1]!.snapshot as unknown as Record<
      string,
      unknown
    >;
    if (findForbiddenSpectatorField(last)) {
      this.buffer = this.buffer.slice(0, -1);
      return;
    }
    const due = this.snapshotDueNow(nowMs);
    if (due) for (const entry of this.spectators.values()) this.emitSnapshot(entry.socket, due);
  }

  /** Snapshot más reciente que ya cumplió el retraso. `null` si todavía no hay ninguno. */
  snapshotDueNow(nowMs = Date.now()): SpectatorSnapshot | null {
    const cutoff = nowMs - this.delaySeconds * 1_000;
    for (let index = this.buffer.length - 1; index >= 0; index--) {
      const candidate = this.buffer[index]!;
      if (candidate.atMs <= cutoff) return candidate.snapshot;
    }
    return null;
  }

  /** Primer snapshot disponible (sin importar el retraso). Sólo para métricas y tests. */
  latestSnapshot(): SpectatorSnapshot | null {
    return this.buffer[this.buffer.length - 1]?.snapshot ?? null;
  }

  /**
   * Chat de espectadores: sólo frases predefinidas, con anti-flood.
   * Devuelve `false` si el mensaje no se aceptó (frase desconocida, flood o no es espectador).
   */
  handleChat(socketId: string, phraseId: string, nowMs: number): boolean {
    const spectatorId = this.spectatorIdBySocket.get(socketId);
    if (!spectatorId) return false;
    if (!isSpectatorChatPhrase(phraseId)) return false;

    const recent = (this.chatTimestamps.get(spectatorId) ?? []).filter(
      (at) => nowMs - at < CHAT_WINDOW_MS,
    );
    const last = recent[recent.length - 1];
    if (last !== undefined && nowMs - last < CHAT_MIN_INTERVAL_MS) return false;
    if (recent.length >= CHAT_WINDOW_MAX) return false;
    recent.push(nowMs);
    this.chatTimestamps.set(spectatorId, recent);

    const entry = this.spectators.get(spectatorId)!;
    const phrase = QUICK_CHAT_PHRASES.find((candidate) => candidate.id === phraseId)!;
    const wire: WsEnvelope = {
      eventId: randomUUID(),
      ts: nowMs,
      type: 'spectator.chat',
      payload: {
        roomId: '',
        spectatorId,
        nickname: entry.nickname ?? 'Espectador',
        phraseId,
        text: phrase.text,
      },
    };
    // Se entrega a los demás espectadores y a nadie de la mesa: el chat de la audiencia no
    // interrumpe a quien está jugando.
    for (const other of this.spectators.values()) {
      if (other.spectatorId === spectatorId) continue;
      other.socket.emit('envelope', wire);
    }
    return true;
  }

  /** Cierra la transmisión para todos, con su motivo. */
  closeAll(reason: SpectatorClosedReason, nowMs = Date.now()): void {
    for (const entry of this.spectators.values()) {
      entry.socket.emit('envelope', {
        eventId: randomUUID(),
        ts: nowMs,
        type: 'spectator.closed',
        payload: { roomId: '', reason },
      } satisfies WsEnvelope);
    }
    this.spectators.clear();
    this.spectatorIdBySocket.clear();
    this.chatTimestamps.clear();
    this.buffer = [];
  }

  /** Presencia para el panel y para el dueño de la mesa. */
  describe(roomId: string): {
    roomId: string;
    count: number;
    maxSpectators: number;
    spectators: Array<{
      spectatorId: string;
      nickname: string | null;
      joinedAt: string;
      policy: SpectatorAccessReason;
    }>;
  } {
    return {
      roomId,
      count: this.spectators.size,
      maxSpectators: SPECTATOR_MAX_PER_ROOM,
      spectators: [...this.spectators.values()].map((entry) => ({
        spectatorId: entry.spectatorId,
        nickname: entry.nickname,
        joinedAt: new Date(entry.joinedAtMs).toISOString(),
        policy: entry.policy,
      })),
    };
  }

  private emitSnapshot(socket: Socket, snapshot: SpectatorSnapshot): void {
    socket.emit('envelope', {
      eventId: randomUUID(),
      ts: Date.now(),
      type: 'spectator.snapshot',
      payload: snapshot as unknown as Record<string, unknown>,
    } satisfies WsEnvelope);
  }
}

/** ¿Un `GameState` puede proyectarse a espectador sin filtrar nada? Lo comprueba el test de fuga. */
export function assertSpectatorSnapshotHasNoPrivateData(snapshot: SpectatorSnapshot): void {
  const forbidden = findForbiddenSpectatorField(snapshot as unknown as Record<string, unknown>);
  if (forbidden) {
    throw new Error(`Snapshot de espectador con campo privado: ${forbidden}`);
  }
  void (null as unknown as GameState);
}
