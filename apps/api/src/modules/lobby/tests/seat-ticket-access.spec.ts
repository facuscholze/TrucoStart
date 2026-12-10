import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  createGameServer,
  type GameServerInstance,
  InMemoryMatchLifecycleBus,
} from '@truco/game-server';
import { verifyWsAuthTicket, type WsEnvelope } from '@truco/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../../../bootstrap.js';
import { TEST_LEGAL_ACCEPTANCE } from '../../../common/testing/legal-acceptance.fixture.js';
import {
  createAdaptiveTestDatabase,
  type DatabaseConnectionHandle,
} from '../../../db/database.provider.js';
import { tableSeatsTable, tablesTable } from '../../../db/schema/index.js';
import { buildCookieHeader, extractAuthCookies } from '../../auth/tests/test-cookie-jar.js';
import { HttpGameRoomProvisioner } from '../ports/game-room-provisioner.js';
import { InMemoryMatchLifecycleConsumer } from '../ports/match-lifecycle-consumer.js';
import { BotSeatClient, lifecycleProcessed, waitUntil } from './bot-seat-client.js';

const SHARED_SECRET = 'issue-041-seat-ticket-access-secret-32!!';

interface Account {
  readonly cookie: string;
  readonly userId: string;
}

interface SeatTicketBody {
  readonly ticket: string;
  readonly expiresAt: number;
  readonly access: string;
}

function seatOf(state: WsEnvelope, userId: string): number | undefined {
  const seats = (state.payload['seats'] ?? []) as Array<{ seat: number; userId: string | null }>;
  return seats.find((seat) => seat.userId === userId)?.seat;
}

describe('ISSUE-041: seat-ticket confirma cuándo la mesa no pide permiso de asiento', () => {
  let dbHandle: DatabaseConnectionHandle;
  let apiApp: NestFastifyApplication;
  let gameServer: GameServerInstance;
  let gameServerUrl: string;
  let lifecycleBus: InMemoryMatchLifecycleBus;
  const openClients: BotSeatClient[] = [];

  beforeAll(async () => {
    dbHandle = await createAdaptiveTestDatabase();
    lifecycleBus = new InMemoryMatchLifecycleBus();
    gameServer = createGameServer({
      sessionSecret: SHARED_SECRET,
      internalSecret: SHARED_SECRET,
      seedEncryptionKey: SHARED_SECRET,
      allowAdHocRooms: false,
      lifecyclePublisher: lifecycleBus,
      rateLimiter: {
        windowMs: 10_000,
        actionMax: 600,
        chatMax: 50,
        tableMax: 50,
        connectionTotalMax: 900,
      },
    });
    const gamePort = await gameServer.listen(0, '127.0.0.1');
    gameServerUrl = `http://127.0.0.1:${gamePort}`;

    apiApp = await createApiApp({
      dbHandle,
      authOptions: {
        runtimeConfig: { sessionSecret: SHARED_SECRET },
        rateLimitConfig: { windowMs: 60_000, maxPerIp: 1_000, maxPerAccount: 500 },
      },
      lobbyOptions: {
        gameRoomProvisioner: new HttpGameRoomProvisioner({
          baseUrl: gameServerUrl,
          internalSecret: SHARED_SECRET,
        }),
        matchLifecycleConsumer: new InMemoryMatchLifecycleConsumer(lifecycleBus),
        runtimeConfig: {
          sessionSecret: SHARED_SECRET,
          internalSecret: SHARED_SECRET,
          cleanupIntervalMs: 0,
        },
      },
    });
    await apiApp.init();
  });

  afterAll(async () => {
    for (const client of openClients) client.close();
    await apiApp.close();
    await gameServer.close();
    await dbHandle.close();
  });

  async function register(label: string): Promise<Account> {
    const suffix = randomUUID().slice(0, 6);
    const response = await apiApp.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: {
        email: `${label}.${suffix}@truco.ar`,
        password: 'ClaveAcceso12345',
        nickname: `${label}${suffix}`.slice(0, 20),
        legal: TEST_LEGAL_ACCEPTANCE,
      },
    });
    expect(response.statusCode, `alta de ${label}`).toBe(201);
    return {
      cookie: buildCookieHeader(extractAuthCookies(response.headers['set-cookie']).map),
      userId: response.json<{ user: { id: string } }>().user.id,
    };
  }

  function requestSeatTicket(account: Account, tableId: string) {
    return apiApp.inject({
      method: 'POST',
      url: `/v1/tables/${tableId}/seat-ticket`,
      headers: { cookie: account.cookie },
    });
  }

  async function seatTicket(account: Account, tableId: string): Promise<SeatTicketBody> {
    const response = await requestSeatTicket(account, tableId);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<SeatTicketBody>();
  }

  function grantOf(ticket: string) {
    const claims = verifyWsAuthTicket(ticket, SHARED_SECRET);
    expect(claims, 'el ticket es válido').not.toBeNull();
    return claims!.playerRoomGrant;
  }

  async function connect(ticket: string): Promise<BotSeatClient> {
    const client = new BotSeatClient();
    await client.connect(gameServerUrl, ticket);
    openClients.push(client);
    return client;
  }

  async function createTable(
    owner: Account,
    visibility: 'PUBLIC' | 'PRIVATE',
  ): Promise<{ roomId: string; joinCode: string }> {
    const created = await apiApp.inject({
      method: 'POST',
      url: '/v1/tables',
      headers: { cookie: owner.cookie },
      payload: { mode: '1v1', visibility },
    });
    expect(created.statusCode, created.body).toBe(201);
    return created.json<{ roomId: string; joinCode: string }>();
  }

  async function createPrivateTableWithGuest(): Promise<{
    tableId: string;
    owner: Account;
    guest: Account;
  }> {
    const owner = await register('anfitrion');
    const guest = await register('invitado');
    const table = await createTable(owner, 'PRIVATE');
    const joined = await apiApp.inject({
      method: 'POST',
      url: '/v1/tables/join-by-code',
      headers: { cookie: guest.cookie },
      payload: { code: table.joinCode },
    });
    expect(joined.statusCode, joined.body).toBe(200);
    return { tableId: table.roomId, owner, guest };
  }

  async function expectSameAsMissingTable(account: Account, tableId: string): Promise<void> {
    const foreign = await requestSeatTicket(account, tableId);
    const missing = await requestSeatTicket(account, randomUUID());
    expect(foreign.statusCode).toBe(404);
    expect(missing.statusCode).toBe(404);
    expect(foreign.json()).toEqual(missing.json());
  }

  it('quien ocupa un asiento activo recibe el permiso con su asiento', async () => {
    const { tableId, guest } = await createPrivateTableWithGuest();
    const body = await seatTicket(guest, tableId);
    expect(body.access).toBe('SEAT_GRANT');
    const [row] = await dbHandle.db
      .select({ joinedAt: tableSeatsTable.joinedAt })
      .from(tableSeatsTable)
      .where(and(eq(tableSeatsTable.tableId, tableId), eq(tableSeatsTable.seat, 1)));
    expect(grantOf(body.ticket)).toEqual({
      roomId: tableId,
      seat: 1,
      joinedAtMs: row!.joinedAt.getTime(),
    });
  }, 60_000);

  it('una cuenta ajena recibe el mismo 404 por una mesa privada que por una inexistente', async () => {
    const { tableId } = await createPrivateTableWithGuest();
    await expectSameAsMissingTable(await register('ajeno'), tableId);
  }, 60_000);

  it('en una mesa OPEN sin asiento confirma que no hace falta permiso y la cuenta se sienta', async () => {
    const owner = await register('publico');
    const visitor = await register('visita');
    const { roomId: tableId } = await createTable(owner, 'PUBLIC');

    const body = await seatTicket(visitor, tableId);
    expect(body.access).toBe('OPEN_TABLE');
    expect(grantOf(body.ticket)).toBeUndefined();

    const client = await connect(body.ticket);
    const state = await client.join(tableId);
    expect(state.type, JSON.stringify(state.payload)).toBe('table.state');
    expect(seatOf(state, visitor.userId)).toBeDefined();
  }, 60_000);

  it('después de la partida quien estuvo sentado reconecta sin permiso y un extraño sigue sin ver la mesa', async () => {
    const { tableId, owner, guest } = await createPrivateTableWithGuest();
    const clients: BotSeatClient[] = [];
    let lastState: WsEnvelope | null = null;
    for (const account of [owner, guest]) {
      const client = await connect((await seatTicket(account, tableId)).ticket);
      clients.push(client);
      lastState = await client.join(tableId);
      expect(lastState.type, JSON.stringify(lastState.payload)).toBe('table.state');
    }
    const ownerSeat = seatOf(lastState!, owner.userId);
    for (const client of clients) client.send('table.ready', { roomId: tableId, ready: true });
    await Promise.all(clients.map((client) => client.playToEnd(tableId, 90_000)));

    await waitUntil('la mesa terminada con los asientos inactivos', async () => {
      const [table] = await dbHandle.db
        .select({ status: tablesTable.status })
        .from(tablesTable)
        .where(eq(tablesTable.id, tableId));
      const active = await dbHandle.db
        .select({ userId: tableSeatsTable.userId })
        .from(tableSeatsTable)
        .where(and(eq(tableSeatsTable.tableId, tableId), eq(tableSeatsTable.isActive, true)));
      return table?.status === 'FINISHED' && active.length === 0 ? true : null;
    });
    for (const client of clients) client.close();

    const body = await seatTicket(owner, tableId);
    expect(body.access).toBe('PREVIOUS_SEAT');
    expect(grantOf(body.ticket)).toBeUndefined();
    const again = await connect(body.ticket);
    const state = await again.join(tableId);
    expect(state.type, JSON.stringify(state.payload)).toBe('table.state');
    expect(seatOf(state, owner.userId)).toBe(ownerSeat);

    await expectSameAsMissingTable(await register('extrano'), tableId);
  }, 120_000);

  async function joinAndLeave(account: Account, tableId: string): Promise<void> {
    const client = await connect((await seatTicket(account, tableId)).ticket);
    const state = await client.join(tableId);
    expect(state.type, JSON.stringify(state.payload)).toBe('table.state');
    const processed = lifecycleProcessed(
      lifecycleBus,
      (event) =>
        event.kind === 'table.seatVacated' &&
        event.roomId === tableId &&
        event.userId === account.userId,
    );
    client.send('table.leave', { roomId: tableId });
    await processed;
    client.close();
  }

  async function tableRow(tableId: string) {
    const [row] = await dbHandle.db
      .select({ status: tablesTable.status, closedReason: tablesTable.closedReason })
      .from(tablesTable)
      .where(eq(tablesTable.id, tableId));
    return row;
  }

  it('ISSUE-042: en una mesa por invitación table.leave antes de empezar libera el asiento', async () => {
    const { tableId, owner, guest } = await createPrivateTableWithGuest();
    await joinAndLeave(guest, tableId);

    const seats = await dbHandle.db
      .select({ userId: tableSeatsTable.userId })
      .from(tableSeatsTable)
      .where(eq(tableSeatsTable.tableId, tableId));
    expect(seats.map((seat) => seat.userId)).toEqual([owner.userId]);
    expect((await tableRow(tableId))?.status).toBe('WAITING');
    await expectSameAsMissingTable(guest, tableId);
  }, 60_000);

  it('ISSUE-042: una mesa pública que queda vacía por table.leave se cierra', async () => {
    const owner = await register('solitario');
    const { roomId: tableId } = await createTable(owner, 'PUBLIC');
    await joinAndLeave(owner, tableId);

    expect(await tableRow(tableId)).toEqual({ status: 'CLOSED', closedReason: 'ABANDONED' });
    const seats = await dbHandle.db
      .select({ userId: tableSeatsTable.userId })
      .from(tableSeatsTable)
      .where(eq(tableSeatsTable.tableId, tableId));
    expect(seats).toHaveLength(0);
  }, 60_000);
});
