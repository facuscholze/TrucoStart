import { randomBytes, randomUUID } from 'node:crypto';
import { AR_STANDARD_V1 } from '@truco/engine';
import {
  buildSignedInternalRpcHeaders,
  type PlayerRoomGrant,
  type WsEnvelope,
} from '@truco/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createGameServer, type GameServerInstance } from '../src/server.js';
import { TestWsClient } from './helpers/ws-test-client.js';

const SECRET = 'secreto-liberar-asiento-issue-046-32-chars!';

function seatedUserIds(env: WsEnvelope): string[] {
  const seats = (env.payload['seats'] ?? []) as Array<{ userId: string | null }>;
  return seats.map((seat) => seat.userId).filter((id): id is string => id !== null);
}

describe('ISSUE-046: DELETE /internal/rooms/:roomId/seats/:userId', () => {
  let server: GameServerInstance;
  let port = 0;
  const clients: TestWsClient[] = [];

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
    for (const client of clients.splice(0)) client.disconnect();
  });

  afterAll(async () => {
    await server.close();
  });

  async function provision(): Promise<string> {
    const roomId = randomUUID();
    await server.provisionRoom({
      roomId,
      mode: '1v1',
      visibility: 'PUBLIC',
      admission: 'OPEN',
      rulesetCode: 'ar-standard-v1',
      ruleset: AR_STANDARD_V1 as unknown as Record<string, unknown>,
      targetScore: 15,
      florEnabled: false,
      turnTimeoutMs: 15_000,
    });
    return roomId;
  }

  async function sit(
    roomId: string,
    seat: number,
    options: { readonly userId?: string; readonly grantJoinedAtMs?: number } = {},
  ): Promise<TestWsClient> {
    const userId = options.userId ?? randomUUID();
    const grant: PlayerRoomGrant | undefined =
      options.grantJoinedAtMs === undefined
        ? undefined
        : { roomId, seat, joinedAtMs: options.grantJoinedAtMs };
    const client = new TestWsClient({
      port,
      secret: SECRET,
      userId,
      nickname: `N${userId.slice(-6)}`,
      sessionId: `sess-${randomUUID()}`,
      seat,
      team: seat % 2,
      ...(grant ? { playerRoomGrant: grant } : {}),
    });
    await client.connectToPort(port);
    clients.push(client);
    client.send('table.join', { roomId });
    await client.waitFor(
      (env) => env.type === 'table.state' && seatedUserIds(env).includes(userId),
      'table.state propio',
    );
    return client;
  }

  async function releaseSeat(
    roomId: string,
    userId: string,
    options: { readonly signed?: boolean; readonly rawBody?: string } = {},
  ): Promise<Response> {
    const path = `/internal/rooms/${roomId}/seats/${userId}`;
    const rawBody = options.rawBody ?? JSON.stringify({ joinedAtMs: Date.now() });
    const headers =
      options.signed === false
        ? {}
        : buildSignedInternalRpcHeaders(
            {
              method: 'DELETE',
              path,
              timestampMs: Date.now(),
              nonce: randomBytes(16).toString('base64url'),
              rawBody,
            },
            SECRET,
          );
    return fetch(`http://127.0.0.1:${port}${path}`, { method: 'DELETE', headers, body: rawBody });
  }

  it('antes de empezar libera el asiento y la sala activa de la cuenta', async () => {
    const roomId = await provision();
    const stays = await sit(roomId, 0);
    const leaves = await sit(roomId, 1);

    const unsigned = await releaseSeat(roomId, leaves.userId, { signed: false });
    expect(unsigned.status).toBe(401);

    const res = await releaseSeat(roomId, leaves.userId);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ released: true, roomId });
    await stays.waitFor(
      (env) => env.type === 'table.state' && !seatedUserIds(env).includes(leaves.userId),
      'table.state sin quien salió',
    );

    const otherRoomId = await provision();
    leaves.send('table.join', { roomId: otherRoomId });
    const answer = await leaves.waitFor(
      (env) => env.type === 'table.state' || env.type === 'error',
      'respuesta en la otra sala',
    );
    expect(answer.type, JSON.stringify(answer.payload)).toBe('table.state');
  });

  it('con la partida en curso no toca el asiento', async () => {
    const roomId = await provision();
    const players = [await sit(roomId, 0), await sit(roomId, 1)];
    for (const player of players) player.send('table.ready', { roomId, ready: true });
    await players[0]!.waitFor((env) => env.type === 'game.started', 'game.started');

    const res = await releaseSeat(roomId, players[1]!.userId);
    expect(await res.json()).toEqual({ released: false, roomId });
    const actor = await server.roomManager.getOrRecoverRoom(roomId);
    expect(actor && actor !== 'OWNED_ELSEWHERE' ? actor.getTableStatus() : null).toBe('IN_GAME');
  });

  it('no libera un asiento que respaldó una fila posterior a la borrada (ISSUE-058)', async () => {
    const roomId = await provision();
    await sit(roomId, 0);
    const firstTab = await sit(roomId, 1, { grantJoinedAtMs: 1_000 });
    // Otra pestaña entra con el permiso de la fila nueva antes de que llegue la RPC de la vieja.
    const secondTab = await sit(roomId, 1, { userId: firstTab.userId, grantJoinedAtMs: 2_000 });

    const stale = await releaseSeat(roomId, firstTab.userId, {
      rawBody: JSON.stringify({ joinedAtMs: 1_000 }),
    });
    expect(await stale.json()).toEqual({ released: false, roomId });
    secondTab.send('table.ready', { roomId, ready: true });
    const answer = await secondTab.waitFor(
      (env) => env.type === 'error' || (env.type === 'table.state' && isReady(env, 1)),
      'table.ready de la pestaña nueva',
    );
    expect(answer.type, JSON.stringify(answer.payload)).toBe('table.state');

    const current = await releaseSeat(roomId, firstTab.userId, {
      rawBody: JSON.stringify({ joinedAtMs: 2_000 }),
    });
    expect(await current.json()).toEqual({ released: true, roomId });
  });

  it('libera el asiento aunque lo respalde una fila anterior a la borrada', async () => {
    const roomId = await provision();
    await sit(roomId, 0);
    const leaves = await sit(roomId, 1, { grantJoinedAtMs: 1_000 });

    const res = await releaseSeat(roomId, leaves.userId, {
      rawBody: JSON.stringify({ joinedAtMs: 2_000 }),
    });
    expect(await res.json()).toEqual({ released: true, roomId });
  });

  it('sin joinedAtMs responde 400 y no toca el asiento', async () => {
    const roomId = await provision();
    const seated = await sit(roomId, 0);

    const res = await releaseSeat(roomId, seated.userId, { rawBody: '{}' });
    expect(res.status).toBe(400);
    const valid = await releaseSeat(roomId, seated.userId);
    expect(await valid.json(), 'seguía sentado').toEqual({ released: true, roomId });
  });
});

function isReady(env: WsEnvelope, seat: number): boolean {
  const seats = (env.payload['seats'] ?? []) as Array<{ seat: number; ready: boolean }>;
  return seats.find((s) => s.seat === seat)?.ready === true;
}
