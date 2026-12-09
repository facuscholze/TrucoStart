import { randomUUID } from 'node:crypto';
import { AR_STANDARD_V1 } from '@truco/engine';
import {
  type GameMode,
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

  async waitFor(
    predicate: (env: WsEnvelope) => boolean,
    label: string,
    from = 0,
  ): Promise<WsEnvelope> {
    const deadline = Date.now() + 4_000;
    while (Date.now() < deadline) {
      const found = this.transcript.slice(from).find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    throw new Error(`Timeout esperando ${label}`);
  }

  async join(roomId: string, preferredSeat?: number): Promise<WsEnvelope> {
    const from = this.transcript.length;
    this.send('table.join', { roomId, ...(preferredSeat !== undefined ? { preferredSeat } : {}) });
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

function seatOf(env: WsEnvelope, userId: string): { seat: number; team: number } | undefined {
  const seats = (env.payload['seats'] ?? []) as Array<{
    seat: number;
    team: number;
    userId: string | null;
  }>;
  return seats.find((seat) => seat.userId === userId);
}

function buildSpec(admission: RoomAdmission, mode: GameMode = '1v1'): RoomProvisionSpec {
  return {
    roomId: randomUUID(),
    mode,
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

  async function provision(admission: RoomAdmission, mode: GameMode = '1v1'): Promise<string> {
    const spec = buildSpec(admission, mode);
    await server.provisionRoom(spec);
    return spec.roomId;
  }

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
    const outsider = await connect({
      playerRoomGrant: { roomId: otherRoomId, seat: 0, joinedAtMs: 0 },
    });
    const answer = await outsider.join(roomId);
    expect(answer.type).toBe('error');
    expect(answer.payload['code']).toBe('NOT_FOUND');
  });

  it('GRANT_REQUIRED: con el permiso de la sala se sienta y reconecta sin volver a pedirlo', async () => {
    const roomId = await provision('GRANT_REQUIRED');
    const userId = randomUUID();
    const first = await connect({ playerRoomGrant: { roomId, seat: 0, joinedAtMs: 0 } }, userId);
    const seated = await first.join(roomId);
    expect(seated.type).toBe('table.state');
    expect(seatedUserIds(seated)).toEqual([userId]);

    first.close();
    const again = await connect({}, userId);
    const rejoined = await again.join(roomId);
    expect(rejoined.type).toBe('table.state');
    expect(seatedUserIds(rejoined)).toEqual([userId]);
  });

  it('GRANT_REQUIRED: con la partida en curso, a quien no tiene permiso no se le dice que empezó', async () => {
    const roomId = await provision('GRANT_REQUIRED');
    for (const [seat, userId] of [randomUUID(), randomUUID()].entries()) {
      const player = await connect({ playerRoomGrant: { roomId, seat, joinedAtMs: 0 } }, userId);
      expect((await player.join(roomId)).type).toBe('table.state');
      player.send('table.ready', { roomId, ready: true });
    }
    await clients[0]!.waitFor((env) => env.type === 'game.started', 'game.started');

    const outsider = await connect();
    const answer = await outsider.join(roomId);
    expect(answer.payload['code']).toBe('NOT_FOUND');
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

    const player = await connect({ playerRoomGrant: { roomId, seat: 0, joinedAtMs: 0 } });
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
    expect(answer.payload['code']).toBe('NOT_FOUND');
  });
});

describe('ISSUE-040: el permiso de asiento sienta en el asiento de table_seats', () => {
  let server: GameServerInstance;
  let port = 0;
  const clients: AdmissionClient[] = [];

  beforeAll(async () => {
    server = createGameServer({
      sessionSecret: SECRET,
      internalSecret: SECRET,
      seedEncryptionKey: SECRET,
      allowAdHocRooms: false,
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

  async function provision(admission: RoomAdmission, mode: GameMode = '1v1'): Promise<string> {
    const spec = buildSpec(admission, mode);
    await server.provisionRoom(spec);
    return spec.roomId;
  }

  it('el que llega primero se sienta en su asiento, no en el primero libre', async () => {
    const roomId = await provision('GRANT_REQUIRED', '2v2');
    const userId = randomUUID();
    const player = await connect({ playerRoomGrant: { roomId, seat: 3, joinedAtMs: 0 } }, userId);
    const state = await player.join(roomId);
    expect(state.type).toBe('table.state');
    expect(seatOf(state, userId)).toEqual(expect.objectContaining({ seat: 3, team: 1 }));
  });

  it('con permiso no se elige otro asiento', async () => {
    const roomId = await provision('GRANT_REQUIRED', '2v2');
    const userId = randomUUID();
    const player = await connect({ playerRoomGrant: { roomId, seat: 2, joinedAtMs: 0 } }, userId);
    const answer = await player.join(roomId, 1);
    expect(answer.type).toBe('error');
    expect(answer.payload['code']).toBe('FORBIDDEN');
    expect(seatedUserIds(await player.join(roomId, 2))).toEqual([userId]);
  });

  it('el permiso de un asiento ocupado no sienta en otro', async () => {
    const roomId = await provision('OPEN');
    const squatter = randomUUID();
    expect((await (await connect({}, squatter)).join(roomId)).type).toBe('table.state');

    const participant = await connect({ playerRoomGrant: { roomId, seat: 0, joinedAtMs: 0 } });
    const answer = await participant.join(roomId);
    expect(answer.type).toBe('error');
    expect(answer.payload['code']).toBe('CONFLICT');
  });

  it('un asiento fuera de la mesa no sienta', async () => {
    const roomId = await provision('GRANT_REQUIRED');
    const player = await connect({ playerRoomGrant: { roomId, seat: 4, joinedAtMs: 0 } });
    const answer = await player.join(roomId);
    expect(answer.type).toBe('error');
    expect(answer.payload['code']).toBe('CONFLICT');
  });

  it('en una sala OPEN el permiso también manda; sin permiso, el primero libre', async () => {
    const roomId = await provision('OPEN');
    const granted = randomUUID();
    const withGrant = await connect(
      { playerRoomGrant: { roomId, seat: 1, joinedAtMs: 0 } },
      granted,
    );
    expect(seatOf(await withGrant.join(roomId), granted)?.seat).toBe(1);

    const plain = randomUUID();
    const withoutGrant = await connect({}, plain);
    expect(seatOf(await withoutGrant.join(roomId), plain)?.seat).toBe(0);
  });

  it('mesa de seis: el asiento que se libera conserva su equipo', async () => {
    const roomId = await provision('OPEN', '3v3');
    const observer = await connect({ playerRoomGrant: { roomId, seat: 0, joinedAtMs: 0 } });
    expect((await observer.join(roomId)).type).toBe('table.state');
    const userId = randomUUID();
    const player = await connect({ playerRoomGrant: { roomId, seat: 2, joinedAtMs: 0 } }, userId);
    expect(seatOf(await player.join(roomId), userId)).toEqual(
      expect.objectContaining({ seat: 2, team: 2 }),
    );
    const beforeLeave = observer.transcript.length;
    player.send('table.leave', { roomId });
    const freed = await observer.waitFor(
      (env) => env.type === 'table.state' && !seatedUserIds(env).includes(userId),
      'el asiento liberado',
      beforeLeave,
    );
    const seats = freed.payload['seats'] as Array<{ seat: number; team: number }>;
    expect(seats.map((seat) => seat.team)).toEqual([0, 1, 2, 0, 1, 2]);
  });
});
