import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  createGameServer,
  type GameServerInstance,
  InMemoryMatchLifecycleBus,
} from '@truco/game-server';
import type { WsEnvelope } from '@truco/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../../../bootstrap.js';
import { TEST_LEGAL_ACCEPTANCE } from '../../../common/testing/legal-acceptance.fixture.js';
import {
  createAdaptiveTestDatabase,
  type DatabaseConnectionHandle,
} from '../../../db/database.provider.js';
import { buildCookieHeader, extractAuthCookies } from '../../auth/tests/test-cookie-jar.js';
import { HttpGameRoomProvisioner } from '../ports/game-room-provisioner.js';
import { InMemoryMatchLifecycleConsumer } from '../ports/match-lifecycle-consumer.js';
import { BotSeatClient } from './bot-seat-client.js';

const SHARED_SECRET = 'issue-046-waiting-room-leave-secret-32!';

interface Account {
  readonly cookie: string;
  readonly userId: string;
}

function seatOf(state: WsEnvelope, userId: string): number | undefined {
  const seats = (state.payload['seats'] ?? []) as Array<{ seat: number; userId: string | null }>;
  return seats.find((seat) => seat.userId === userId)?.seat;
}

describe('ISSUE-046: «Salir» de la sala de espera libera el asiento en el game-server', () => {
  let dbHandle: DatabaseConnectionHandle;
  let apiApp: NestFastifyApplication;
  let gameServer: GameServerInstance;
  let gameServerUrl: string;
  const openClients: BotSeatClient[] = [];

  beforeAll(async () => {
    dbHandle = await createAdaptiveTestDatabase();
    const lifecycleBus = new InMemoryMatchLifecycleBus();
    gameServer = createGameServer({
      sessionSecret: SHARED_SECRET,
      internalSecret: SHARED_SECRET,
      seedEncryptionKey: SHARED_SECRET,
      allowAdHocRooms: false,
      lifecyclePublisher: lifecycleBus,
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
        password: 'ClaveSalida12345',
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

  async function createTable(
    owner: Account,
    mode: '1v1' | '2v2',
  ): Promise<{ roomId: string; joinCode: string }> {
    const created = await apiApp.inject({
      method: 'POST',
      url: '/v1/tables',
      headers: { cookie: owner.cookie },
      payload: { mode, visibility: 'PRIVATE' },
    });
    expect(created.statusCode, created.body).toBe(201);
    return created.json<{ roomId: string; joinCode: string }>();
  }

  async function joinByCode(account: Account, code: string): Promise<number> {
    const joined = await apiApp.inject({
      method: 'POST',
      url: '/v1/tables/join-by-code',
      headers: { cookie: account.cookie },
      payload: { code },
    });
    expect(joined.statusCode, joined.body).toBe(200);
    return joined.json<{ mySeat: number }>().mySeat;
  }

  /** Lo que hace la web al abrir `/mesa/:id`: pide el ticket de asiento y manda `table.join`. */
  async function sit(account: Account, roomId: string): Promise<WsEnvelope> {
    const ticket = await apiApp.inject({
      method: 'POST',
      url: `/v1/tables/${roomId}/seat-ticket`,
      headers: { cookie: account.cookie },
    });
    expect(ticket.statusCode, ticket.body).toBe(200);
    const client = new BotSeatClient();
    await client.connect(gameServerUrl, ticket.json<{ ticket: string }>().ticket);
    openClients.push(client);
    const answer = await client.join(roomId);
    client.close();
    return answer;
  }

  it('2v2 por invitación: quien sale deja el asiento libre y puede entrar a otra mesa', async () => {
    const owner = await register('dueno');
    const leaver = await register('salgo');
    const newcomer = await register('llego');
    const table = await createTable(owner, '2v2');

    const leaverSeat = await joinByCode(leaver, table.joinCode);
    expect((await sit(owner, table.roomId)).type).toBe('table.state');
    const seated = await sit(leaver, table.roomId);
    expect(seated.type, JSON.stringify(seated.payload)).toBe('table.state');
    expect(seatOf(seated, leaver.userId)).toBe(leaverSeat);

    // WaitingRoomScreen.handleLeave: sólo `POST /leave`, sin `table.leave`.
    const left = await apiApp.inject({
      method: 'POST',
      url: `/v1/tables/${table.roomId}/leave`,
      headers: { cookie: leaver.cookie },
    });
    expect(left.statusCode, left.body).toBe(200);
    expect(left.json<{ tableStatus: string }>().tableStatus).toBe('WAITING');

    const newcomerSeat = await joinByCode(newcomer, table.joinCode);
    expect(newcomerSeat, 'la API le da el asiento que quedó libre').toBe(leaverSeat);
    const newcomerState = await sit(newcomer, table.roomId);
    expect.soft(newcomerState.type, JSON.stringify(newcomerState.payload)).toBe('table.state');
    expect.soft(seatOf(newcomerState, newcomer.userId)).toBe(newcomerSeat);
    expect.soft(seatOf(newcomerState, leaver.userId)).toBeUndefined();

    const elsewhere = await createTable(leaver, '1v1');
    const elsewhereState = await sit(leaver, elsewhere.roomId);
    expect(elsewhereState.type, JSON.stringify(elsewhereState.payload)).toBe('table.state');
    expect(seatOf(elsewhereState, leaver.userId)).toBe(0);
  }, 60_000);
});
