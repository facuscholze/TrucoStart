import { randomUUID } from 'node:crypto';
import { AR_STANDARD_V1 } from '@truco/engine';
import {
  type RoomAdmission,
  type RoomProvisionSpec,
  signWsAuthTicket,
  type WsAuthTicketClaims,
  type WsEnvelope,
  WsEnvelopeSchema,
} from '@truco/shared';
import { io as createClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createGameServer, type GameServerInstance } from '../src/server.js';

const SECRET = 'secreto-admision-issue-037-minimo-32-chars!!';

type ExtraClaims = Pick<
  WsAuthTicketClaims,
  'playerRoomGrant' | 'spectatorRoomId' | 'spectatorPolicy'
>;

/** Socket con un ticket armado a mano: cuenta, y permiso de asiento o de espectador si hace falta. */
class AdmissionClient {
  readonly transcript: WsEnvelope[] = [];
  private socket!: ClientSocket;

  constructor(readonly userId: string) {}

  async connect(port: number, extra: ExtraClaims = {}): Promise<void> {
    const token = signWsAuthTicket(
      {
        jti: randomUUID(),
        userId: this.userId,
        sessionId: `sess-${this.userId}`,
        nickname: `N${this.userId.slice(-6)}`,
        exp: Date.now() + 60_000,
        ...extra,
      },
      SECRET,
    );
    this.socket = createClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth: { token },
    });
    this.socket.on('envelope', (raw: unknown) => this.transcript.push(WsEnvelopeSchema.parse(raw)));
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout conectando')), 4_000);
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

  async waitFor(predicate: (env: WsEnvelope) => boolean, label: string): Promise<WsEnvelope> {
    const deadline = Date.now() + 4_000;
    while (Date.now() < deadline) {
      const found = this.transcript.find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    throw new Error(`Timeout esperando ${label}`);
  }

  /** Pide asiento y devuelve la primera respuesta: el estado de la mesa o un error. */
  async join(roomId: string): Promise<WsEnvelope> {
    const from = this.transcript.length;
    this.send('table.join', { roomId });
    const deadline = Date.now() + 4_000;
    while (Date.now() < deadline) {
      const answer = this.transcript
        .slice(from)
        .find((env) => env.type === 'table.state' || env.type === 'error');
      if (answer) return answer;
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    throw new Error(`Sin respuesta a table.join en ${roomId}`);
  }

  close(): void {
    this.socket?.disconnect();
  }
}

function seatedUserIds(env: WsEnvelope): string[] {
  const seats = (env.payload['seats'] ?? []) as Array<{ userId: string | null }>;
  return seats.map((seat) => seat.userId).filter((id): id is string => id !== null);
}

function buildSpec(admission: RoomAdmission): RoomProvisionSpec {
  return {
    roomId: randomUUID(),
    mode: '1v1',
    visibility: admission === 'GRANT_REQUIRED' ? 'PRIVATE' : 'PUBLIC',
    admission,
    rulesetCode: 'ar-standard-v1',
    ruleset: AR_STANDARD_V1 as unknown as Record<string, unknown>,
    targetScore: 15,
    florEnabled: false,
    turnTimeoutMs: 15_000,
  };
}

describe('ISSUE-037: admisión de asientos por sala (ADR-042)', () => {
  let server: GameServerInstance;
  let port = 0;
  const clients: AdmissionClient[] = [];

  beforeAll(async () => {
    server = createGameServer({
      sessionSecret: SECRET,
      internalSecret: SECRET,
      seedEncryptionKey: SECRET,
      allowAdHocRooms: false,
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

  afterEach(() => {
    for (const client of clients.splice(0)) client.close();
  });

  afterAll(async () => {
    await server.close();
  });

  async function connect(extra: ExtraClaims = {}, userId = randomUUID()) {
    const client = new AdmissionClient(userId);
    await client.connect(port, extra);
    clients.push(client);
    return client;
  }

  async function provision(admission: RoomAdmission): Promise<string> {
    const spec = buildSpec(admission);
    await server.provisionRoom(spec);
    return spec.roomId;
  }

  it('GRANT_REQUIRED: sin permiso no hay asiento y el error lo dice', async () => {
    const roomId = await provision('GRANT_REQUIRED');
    const outsider = await connect();
    const answer = await outsider.join(roomId);
    expect(answer.type).toBe('error');
    expect(answer.payload['code']).toBe('FORBIDDEN');
    expect(answer.payload['details']).toEqual({ reason: 'ROOM_GRANT_REQUIRED' });
  });

  /** La respuesta sin el roomId, para comparar una sala con otra. */
  function anonymized(answer: WsEnvelope, roomId: string) {
    return {
      type: answer.type,
      code: answer.payload['code'],
      message: String(answer.payload['message']).replaceAll(roomId, '<roomId>'),
      details: answer.payload['details'] ?? null,
    };
  }

  it('GRANT_REQUIRED: a quien no tiene permiso le responde igual que si la sala no existiera', async () => {
    const roomId = await provision('GRANT_REQUIRED');
    const missingRoomId = randomUUID();
    const outsider = await connect();
    const answer = anonymized(await outsider.join(roomId), roomId);
    expect(answer).toEqual(anonymized(await outsider.join(missingRoomId), missingRoomId));
    expect(answer.code).toBe('NOT_FOUND');
  });

  it('GRANT_REQUIRED: tener partida activa en otra sala tampoco delata que esta existe', async () => {
    const openRoomId = await provision('OPEN');
    const outsider = await connect();
    expect((await outsider.join(openRoomId)).type).toBe('table.state');

    const roomId = await provision('GRANT_REQUIRED');
    const missingRoomId = randomUUID();
    expect(anonymized(await outsider.join(roomId), roomId)).toEqual(
      anonymized(await outsider.join(missingRoomId), missingRoomId),
    );
  });

  it('GRANT_REQUIRED: el permiso de otra sala no sirve', async () => {
    const roomId = await provision('GRANT_REQUIRED');
    const otherRoomId = await provision('GRANT_REQUIRED');
    const outsider = await connect({ playerRoomGrant: otherRoomId });
    const answer = await outsider.join(roomId);
    expect(answer.type).toBe('error');
    expect(answer.payload['code']).toBe('FORBIDDEN');
  });

  it('GRANT_REQUIRED: con el permiso de la sala se sienta y reconecta sin volver a pedirlo', async () => {
    const roomId = await provision('GRANT_REQUIRED');
    const userId = randomUUID();
    const first = await connect({ playerRoomGrant: roomId }, userId);
    const seated = await first.join(roomId);
    expect(seated.type).toBe('table.state');
    expect(seatedUserIds(seated)).toEqual([userId]);

    // Reconexión con un ticket común: quien ya tiene asiento no necesita permiso nuevo.
    first.close();
    const again = await connect({}, userId);
    const rejoined = await again.join(roomId);
    expect(rejoined.type).toBe('table.state');
    expect(seatedUserIds(rejoined)).toEqual([userId]);
  });

  it('GRANT_REQUIRED: con la partida en curso, a quien no tiene permiso no se le dice que empezó', async () => {
    const roomId = await provision('GRANT_REQUIRED');
    for (const userId of [randomUUID(), randomUUID()]) {
      const player = await connect({ playerRoomGrant: roomId }, userId);
      expect((await player.join(roomId)).type).toBe('table.state');
      player.send('table.ready', { roomId, ready: true });
    }
    await clients[0]!.waitFor((env) => env.type === 'game.started', 'game.started');

    const outsider = await connect();
    const answer = await outsider.join(roomId);
    expect(answer.payload['code']).toBe('FORBIDDEN');
  });

  it('OPEN: cualquier ticket de jugador se sienta, como en las mesas públicas', async () => {
    const roomId = await provision('OPEN');
    const userId = randomUUID();
    const player = await connect({}, userId);
    const answer = await player.join(roomId);
    expect(answer.type).toBe('table.state');
    expect(seatedUserIds(answer)).toEqual([userId]);
  });

  it('el espectador mira una sala GRANT_REQUIRED pero no puede sentarse', async () => {
    const roomId = await provision('GRANT_REQUIRED');
    expect(await server.roomManager.setSpectatorAccess(roomId, 'TOURNAMENT', 1)).toBe(true);
    const spectatorId = randomUUID();
    const spectator = await connect(
      { spectatorRoomId: roomId, spectatorPolicy: 'TOURNAMENT' },
      spectatorId,
    );
    await spectator.waitFor((env) => env.type === 'spectator.snapshot', 'snapshot de espectador');

    const answer = await spectator.join(roomId);
    expect(answer.type).toBe('error');

    const player = await connect({ playerRoomGrant: roomId });
    const state = await player.join(roomId);
    expect(seatedUserIds(state)).not.toContain(spectatorId);
  });

  it('una sala privada guardada antes de ADR-042, sin admisión, exige permiso al recuperarse', async () => {
    const roomId = await provision('GRANT_REQUIRED');
    const snapshot = await server.store.loadRoomSnapshot(roomId);
    expect(snapshot?.admission).toBe('GRANT_REQUIRED');
    const legacyRoomId = randomUUID();
    const { admission: _dropped, ...legacy } = snapshot!;
    await server.store.saveRoomStateAndEvents({ ...legacy, roomId: legacyRoomId }, []);

    const outsider = await connect();
    const answer = await outsider.join(legacyRoomId);
    expect(answer.type).toBe('error');
    expect(answer.payload['code']).toBe('FORBIDDEN');
  });
});
