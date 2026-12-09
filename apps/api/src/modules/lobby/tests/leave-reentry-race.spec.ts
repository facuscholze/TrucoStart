import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createGameServer, type GameServerInstance } from '@truco/game-server';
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
import { BotSeatClient, sleep } from './bot-seat-client.js';

const SHARED_SECRET = 'issue-058-leave-reentry-race-secret-32!!';

/** Retiene la próxima liberación de asiento, como una RPC que tarda en llegar al game-server. */
class DelayedReleaseProvisioner extends HttpGameRoomProvisioner {
  private held: { readonly reached: () => void; readonly gate: Promise<void> } | null = null;

  holdNextRelease(): { readonly reached: Promise<void>; readonly deliver: () => void } {
    let reached!: () => void;
    let deliver!: () => void;
    const reachedPromise = new Promise<void>((resolve) => (reached = resolve));
    const gate = new Promise<void>((resolve) => (deliver = resolve));
    this.held = { reached, gate };
    return { reached: reachedPromise, deliver };
  }

  override async releaseSeat(
    ...args: Parameters<HttpGameRoomProvisioner['releaseSeat']>
  ): Promise<void> {
    const held = this.held;
    this.held = null;
    if (held) {
      held.reached();
      await held.gate;
    }
    return super.releaseSeat(...args);
  }
}

interface Account {
  readonly cookie: string;
  readonly userId: string;
}

function seatOf(state: WsEnvelope, userId: string): number | undefined {
  const seats = (state.payload['seats'] ?? []) as Array<{ seat: number; userId: string | null }>;
  return seats.find((seat) => seat.userId === userId)?.seat;
}

describe('ISSUE-058: volver a entrar antes de que llegue la liberación del asiento', () => {
  let dbHandle: DatabaseConnectionHandle;
  let apiApp: NestFastifyApplication;
  let gameServer: GameServerInstance;
  let gameServerUrl: string;
  let provisioner: DelayedReleaseProvisioner;
  const openClients: BotSeatClient[] = [];

  beforeAll(async () => {
    dbHandle = await createAdaptiveTestDatabase();
    gameServer = createGameServer({
      sessionSecret: SHARED_SECRET,
      internalSecret: SHARED_SECRET,
      seedEncryptionKey: SHARED_SECRET,
      allowAdHocRooms: false,
    });
    const gamePort = await gameServer.listen(0, '127.0.0.1');
    gameServerUrl = `http://127.0.0.1:${gamePort}`;
    provisioner = new DelayedReleaseProvisioner({
      baseUrl: gameServerUrl,
      internalSecret: SHARED_SECRET,
    });

    apiApp = await createApiApp({
      dbHandle,
      authOptions: {
        runtimeConfig: { sessionSecret: SHARED_SECRET },
        rateLimitConfig: { windowMs: 60_000, maxPerIp: 1_000, maxPerAccount: 500 },
      },
      lobbyOptions: {
        gameRoomProvisioner: provisioner,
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
        password: 'ClaveCarrera12345',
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

  /** Abre una pestaña: ticket de asiento de la API y `table.join` en el game-server. */
  async function openTab(account: Account, roomId: string): Promise<BotSeatClient> {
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
    expect(answer.type, JSON.stringify(answer.payload)).toBe('table.state');
    expect(seatOf(answer, account.userId)).toBeDefined();
    return client;
  }

  async function nextAnswer(client: BotSeatClient, from: number): Promise<WsEnvelope> {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const answer = client.transcript
        .slice(from)
        .find((env) => env.type === 'table.state' || env.type === 'error');
      if (answer) return answer;
      await sleep(20);
    }
    throw new Error('Sin respuesta del game-server');
  }

  it('la liberación vieja no saca a quien ya volvió a sentarse', async () => {
    const owner = await register('dueno');
    const player = await register('vuelvo');
    const created = await apiApp.inject({
      method: 'POST',
      url: '/v1/tables',
      headers: { cookie: owner.cookie },
      payload: { mode: '1v1', visibility: 'PRIVATE' },
    });
    expect(created.statusCode, created.body).toBe(201);
    const table = created.json<{ roomId: string; joinCode: string }>();

    await openTab(owner, table.roomId);
    await joinByCode(player, table.joinCode);
    await openTab(player, table.roomId);

    // «Salir» en la primera pestaña; la RPC al game-server queda en vuelo.
    const held = provisioner.holdNextRelease();
    const leaving = apiApp.inject({
      method: 'POST',
      url: `/v1/tables/${table.roomId}/leave`,
      headers: { cookie: player.cookie },
    });
    await held.reached;

    // Otra pestaña vuelve a entrar con el código antes de que la RPC llegue.
    const seatAgain = await joinByCode(player, table.joinCode);
    const secondTab = await openTab(player, table.roomId);

    held.deliver();
    const left = await leaving;
    expect(left.statusCode, left.body).toBe(200);
    await sleep(200);

    const detail = await apiApp.inject({
      method: 'GET',
      url: `/v1/tables/${table.roomId}`,
      headers: { cookie: player.cookie },
    });
    expect(detail.json<{ mySeat: number | null }>().mySeat, 'la API lo tiene sentado').toBe(
      seatAgain,
    );

    const from = secondTab.transcript.length;
    secondTab.send('table.ready', { roomId: table.roomId, ready: true });
    const answer = await nextAnswer(secondTab, from);
    expect(answer.type, JSON.stringify(answer.payload)).toBe('table.state');
    expect(seatOf(answer, player.userId), 'el game-server también').toBe(seatAgain);
  }, 60_000);
});
