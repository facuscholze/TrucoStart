import { randomBytes } from 'node:crypto';
import {
  buildSignedInternalRpcHeaders,
  type RoomProvisionSpec,
  type SeatReleaseRequest,
  type SpectatorAccessReason,
} from '@truco/shared';

export const GAME_ROOM_PROVISIONER = Symbol('GAME_ROOM_PROVISIONER');

/** Política de espectadores que la API manda al `game-server` (ya decidida, no se reevalúa). */
export interface SpectatorAccessSpec {
  readonly openToPublic: boolean;
  readonly delaySeconds: number;
  readonly policy: SpectatorAccessReason | null;
}

export interface GameRoomProvisioner {
  provisionRoom(spec: RoomProvisionSpec): Promise<void>;
  deleteRoom(roomId: string): Promise<void>;
  /** Libera el asiento que respaldaba la fila de `table_seats` con ese `joined_at` (ISSUE-058). */
  releaseSeat(roomId: string, userId: string, joinedAtMs: number): Promise<void>;
  /** Abre o cierra la ventana de espectadores de una sala. No falla si la sala no existe. */
  setSpectatorAccess(roomId: string, spec: SpectatorAccessSpec): Promise<void>;
  /** Presencia de espectadores. `null` si la sala no existe del otro lado. */
  describeSpectators(roomId: string): Promise<{
    count: number;
    maxSpectators: number;
    spectators: Array<{
      spectatorId: string;
      nickname: string | null;
      joinedAt: string;
      policy: SpectatorAccessReason;
    }>;
  } | null>;
}

/**
 * Adaptador en memoria para tests HTTP donde no se levanta un proceso `game-server` real.
 */
export class InMemoryGameRoomProvisioner implements GameRoomProvisioner {
  private readonly rooms = new Map<string, RoomProvisionSpec>();
  private readonly spectatorAccess = new Map<string, SpectatorAccessSpec>();

  async provisionRoom(spec: RoomProvisionSpec): Promise<void> {
    this.rooms.set(spec.roomId, structuredClone(spec));
  }

  async deleteRoom(roomId: string): Promise<void> {
    this.rooms.delete(roomId);
    this.spectatorAccess.delete(roomId);
  }

  async releaseSeat(): Promise<void> {}

  async setSpectatorAccess(roomId: string, spec: SpectatorAccessSpec): Promise<void> {
    this.spectatorAccess.set(roomId, { ...spec });
  }

  async describeSpectators(roomId: string): Promise<{
    count: number;
    maxSpectators: number;
    spectators: Array<{
      spectatorId: string;
      nickname: string | null;
      joinedAt: string;
      policy: SpectatorAccessReason;
    }>;
  } | null> {
    const spec = this.spectatorAccess.get(roomId);
    if (!spec) return null;
    return { count: 0, maxSpectators: 50, spectators: [] };
  }

  getSpectatorAccess(roomId: string): SpectatorAccessSpec | undefined {
    const found = this.spectatorAccess.get(roomId);
    return found ? { ...found } : undefined;
  }

  getProvisionedRoom(roomId: string): RoomProvisionSpec | undefined {
    const found = this.rooms.get(roomId);
    return found ? structuredClone(found) : undefined;
  }
}

/**
 * Adaptador HTTP con protección anti-replay (`x-internal-timestamp`, `x-internal-nonce`,
 * `x-internal-signature` con HMAC-SHA256 `internal-rpc-v2:<secret>`) hacia `apps/game-server`.
 */
export class HttpGameRoomProvisioner implements GameRoomProvisioner {
  private readonly baseUrl: string;
  private readonly internalSecret: string;
  private readonly nowFn: () => number;

  constructor(options: {
    readonly baseUrl: string;
    readonly internalSecret: string;
    readonly nowFn?: () => number;
  }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.internalSecret = options.internalSecret;
    this.nowFn = options.nowFn ?? Date.now;
  }

  async provisionRoom(spec: RoomProvisionSpec): Promise<void> {
    const path = '/internal/rooms';
    const rawBody = JSON.stringify(spec);
    const rpcHeaders = buildSignedInternalRpcHeaders(
      {
        method: 'POST',
        path,
        timestampMs: this.nowFn(),
        nonce: randomBytes(16).toString('base64url'),
        rawBody,
      },
      this.internalSecret,
    );

    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...rpcHeaders,
      },
      body: rawBody,
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Fallo aprovisionando sala en game-server (${res.status}): ${text}`);
    }
  }

  async setSpectatorAccess(roomId: string, spec: SpectatorAccessSpec): Promise<void> {
    const path = `/internal/rooms/${encodeURIComponent(roomId)}/spectators`;
    const rawBody = JSON.stringify(spec);
    const rpcHeaders = buildSignedInternalRpcHeaders(
      {
        method: 'POST',
        path,
        timestampMs: this.nowFn(),
        nonce: randomBytes(16).toString('base64url'),
        rawBody,
      },
      this.internalSecret,
    );
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...rpcHeaders },
      body: rawBody,
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Fallo actualizando espectadores en game-server (${res.status}): ${text}`);
    }
  }

  async describeSpectators(roomId: string): Promise<{
    count: number;
    maxSpectators: number;
    spectators: Array<{
      spectatorId: string;
      nickname: string | null;
      joinedAt: string;
      policy: SpectatorAccessReason;
    }>;
  } | null> {
    const res = await fetch(
      `${this.baseUrl}/internal/rooms/${encodeURIComponent(roomId)}/spectators`,
      {
        headers: { authorization: `Bearer ${this.internalSecret}` },
      },
    );
    if (!res.ok) return null;
    return (await res.json()) as {
      count: number;
      maxSpectators: number;
      spectators: Array<{
        spectatorId: string;
        nickname: string | null;
        joinedAt: string;
        policy: SpectatorAccessReason;
      }>;
    };
  }

  async releaseSeat(roomId: string, userId: string, joinedAtMs: number): Promise<void> {
    const path = `/internal/rooms/${encodeURIComponent(roomId)}/seats/${encodeURIComponent(userId)}`;
    const body: SeatReleaseRequest = { joinedAtMs };
    const rawBody = JSON.stringify(body);
    const rpcHeaders = buildSignedInternalRpcHeaders(
      {
        method: 'DELETE',
        path,
        timestampMs: this.nowFn(),
        nonce: randomBytes(16).toString('base64url'),
        rawBody,
      },
      this.internalSecret,
    );
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json', ...rpcHeaders },
      body: rawBody,
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Fallo liberando el asiento en game-server (${res.status}): ${text}`);
    }
  }

  async deleteRoom(roomId: string): Promise<void> {
    const path = `/internal/rooms/${encodeURIComponent(roomId)}`;
    const rpcHeaders = buildSignedInternalRpcHeaders(
      {
        method: 'DELETE',
        path,
        timestampMs: this.nowFn(),
        nonce: randomBytes(16).toString('base64url'),
        rawBody: '',
      },
      this.internalSecret,
    );

    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'DELETE',
      headers: rpcHeaders,
    });
    if (!res.ok && res.status !== 404) {
      const text = await res.text();
      throw new Error(`Fallo eliminando sala en game-server (${res.status}): ${text}`);
    }
  }
}
