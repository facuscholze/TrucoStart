import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  createGameServer,
  type GameServerInstance,
  InMemoryMatchLifecycleBus,
} from '@truco/game-server';
import { signTableInviteToken, type WsEnvelope } from '@truco/shared';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../../../bootstrap.js';
import { TEST_LEGAL_ACCEPTANCE } from '../../../common/testing/legal-acceptance.fixture.js';
import {
  createAdaptiveTestDatabase,
  type DatabaseConnectionHandle,
} from '../../../db/database.provider.js';
import {
  leagueMatchesTable,
  leagueRoundsTable,
  tournamentMatchesTable,
} from '../../../db/schema/index.js';
import { buildCookieHeader, extractAuthCookies } from '../../auth/tests/test-cookie-jar.js';
import type { AuthenticatedPrincipal } from '../../auth/guards/session-auth.guard.js';
import { LeaguesService } from '../../leagues/leagues.service.js';
import { TournamentsService } from '../../tournaments/tournaments.service.js';
import { LobbyService } from '../lobby.service.js';
import { HttpGameRoomProvisioner } from '../ports/game-room-provisioner.js';
import { InMemoryMatchLifecycleConsumer } from '../ports/match-lifecycle-consumer.js';
import { BotSeatClient } from './bot-seat-client.js';

const SHARED_SECRET = 'issue-049-join-by-code-scope-secret-32!!';
const INVITE_TTL_MS = 10 * 60_000;

interface Account {
  readonly cookie: string;
  readonly principal: AuthenticatedPrincipal;
}

interface SeatedTable {
  readonly tableId: string;
  /** Quien sigue sentado y podría pasar el código o el enlace. */
  readonly stays: Account;
  /** Quien sale con «Salir» y deja el asiento libre. */
  readonly leaves: Account;
}

describe('ISSUE-049: nadie entra por código ni enlace a una mesa que sentó el sistema', () => {
  let dbHandle: DatabaseConnectionHandle;
  let apiApp: NestFastifyApplication;
  let gameServer: GameServerInstance;
  let gameServerUrl: string;
  let competitionClockMs = Date.now();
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
      tournamentsOptions: {
        runtimeConfig: { nowFn: () => competitionClockMs, maintenanceIntervalMs: 0 },
      },
      leaguesOptions: {
        runtimeConfig: { nowFn: () => competitionClockMs, maintenanceIntervalMs: 0 },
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
        password: 'ClaveCodigo12345',
        nickname: `${label}${suffix}`.slice(0, 20),
        legal: TEST_LEGAL_ACCEPTANCE,
      },
    });
    expect(response.statusCode, `alta de ${label}`).toBe(201);
    const body = response.json<{
      sessionId: string;
      user: { id: string; nickname: string; role: AuthenticatedPrincipal['role'] };
    }>();
    return {
      cookie: buildCookieHeader(extractAuthCookies(response.headers['set-cookie']).map),
      principal: {
        userId: body.user.id,
        nickname: body.user.nickname,
        sessionId: body.sessionId,
        familyId: body.sessionId,
        email: null,
        isGuest: false,
        emailVerified: false,
        role: body.user.role ?? 'PLAYER',
        mutedUntil: null,
      },
    };
  }

  function joinWithInvite(account: Account, inviteToken: string) {
    return apiApp.inject({
      method: 'POST',
      url: '/v1/tables/join-by-code',
      headers: { cookie: account.cookie },
      payload: { inviteToken },
    });
  }

  /** Lo que hace la web al abrir `/mesa/:id`. `null` si la API no le da ticket. */
  async function trySit(account: Account, tableId: string): Promise<WsEnvelope | null> {
    const ticket = await apiApp.inject({
      method: 'POST',
      url: `/v1/tables/${tableId}/seat-ticket`,
      headers: { cookie: account.cookie },
    });
    if (ticket.statusCode !== 200) return null;
    const client = new BotSeatClient();
    await client.connect(gameServerUrl, ticket.json<{ ticket: string }>().ticket);
    openClients.push(client);
    return client.join(tableId);
  }

  async function leaveWithSalir({ tableId, leaves }: SeatedTable): Promise<void> {
    const left = await apiApp.inject({
      method: 'POST',
      url: `/v1/tables/${tableId}/leave`,
      headers: { cookie: leaves.cookie },
    });
    expect(left.statusCode, left.body).toBe(200);
    expect(left.json<{ tableStatus: string }>().tableStatus).toBe('WAITING');
  }

  async function expectStrangerStaysOut(table: SeatedTable): Promise<void> {
    await leaveWithSalir(table);

    const detail = await apiApp.inject({
      method: 'GET',
      url: `/v1/tables/${table.tableId}`,
      headers: { cookie: table.stays.cookie },
    });
    expect(detail.statusCode, detail.body).toBe(200);
    const shared = detail.json<{ joinCode: string | null; inviteToken: string | null }>();
    expect.soft(shared.joinCode, 'quien juega no tiene código para pasar').toBeNull();
    expect.soft(shared.inviteToken, 'quien juega no tiene enlace para pasar').toBeNull();
    const invite = await apiApp.inject({
      method: 'POST',
      url: `/v1/tables/${table.tableId}/invite`,
      headers: { cookie: table.stays.cookie },
    });
    expect.soft(invite.statusCode, invite.body).toBe(409);

    // Un enlace firmado antes de este cambio sigue vigente hasta su vencimiento.
    const exp = Date.now() + INVITE_TTL_MS;
    const stranger = await register('ajeno');
    const viaLink = await joinWithInvite(
      stranger,
      signTableInviteToken({ tableId: table.tableId, exp }, SHARED_SECRET),
    );
    const viaMissingTable = await joinWithInvite(
      stranger,
      signTableInviteToken({ tableId: randomUUID(), exp }, SHARED_SECRET),
    );
    expect.soft(viaLink.statusCode, viaLink.body).toBe(404);
    expect
      .soft(viaLink.json(), 'el mismo error que una mesa inexistente')
      .toEqual(viaMissingTable.json());

    const seated = await trySit(stranger, table.tableId);
    expect(seated?.type ?? 'sin permiso de asiento', JSON.stringify(seated?.payload)).toBe(
      'sin permiso de asiento',
    );
  }

  async function matchmadeTable(competitive: boolean): Promise<SeatedTable> {
    const stays = await register('cola1');
    const leaves = await register('cola2');
    const aggregate = await apiApp.get(LobbyService).createMatchmadeTable({
      mode: '1v1',
      rulesetCode: 'ar-standard-v1',
      competitive,
      players: [stays, leaves].map((account) => ({
        userId: account.principal.userId,
        nickname: account.principal.nickname,
      })),
    });
    return { tableId: aggregate.row.id, stays, leaves };
  }

  it('matchmaking competitivo', async () => {
    await expectStrangerStaysOut(await matchmadeTable(true));
  }, 60_000);

  it('matchmaking casual', async () => {
    await expectStrangerStaysOut(await matchmadeTable(false));
  }, 60_000);

  it('cruce de torneo', async () => {
    const tournaments = apiApp.get(TournamentsService);
    const players = [await register('copa1'), await register('copa2')];
    const tournament = await tournaments.create(
      players[0]!.principal,
      {
        name: `Copa ${randomUUID().slice(0, 6)}`,
        format: 'SINGLE_ELIMINATION',
        visibility: 'PRIVATE',
        capacity: 2,
        rules: {
          mode: '1v1',
          rulesetCode: 'ar-corto-15-v1',
          targetScore: 15,
          florEnabled: false,
          turnTimeoutMs: 25_000,
        },
        registrationMinutes: 5,
        checkInMinutes: 5,
        noShowMinutes: 10,
        prizes: [],
        official: false,
      },
      { ip: '10.0.49.1' },
    );
    for (const player of players) {
      await tournaments.register(player.principal, tournament.id);
      await tournaments.checkIn(player.principal, tournament.id);
    }
    competitionClockMs += 41 * 60_000;
    expect(await tournaments.startTournament(tournament.id, new Date(competitionClockMs))).toBe(
      true,
    );
    const [cross] = await dbHandle.db
      .select()
      .from(tournamentMatchesTable)
      .where(
        and(
          eq(tournamentMatchesTable.tournamentId, tournament.id),
          eq(tournamentMatchesTable.status, 'READY'),
        ),
      )
      .limit(1);
    const byId = (userId: string | null) => players.find((p) => p.principal.userId === userId)!;
    await expectStrangerStaysOut({
      tableId: cross!.roomId!,
      stays: byId(cross!.homeUserId),
      leaves: byId(cross!.awayUserId),
    });
  }, 60_000);

  it('partida de liga', async () => {
    const leagues = apiApp.get(LeaguesService);
    const organizer = await register('org');
    const players = [
      await register('liga1'),
      await register('liga2'),
      await register('liga3'),
      await register('liga4'),
    ];
    const league = await leagues.create(
      organizer.principal,
      {
        name: `Liga ${randomUUID().slice(0, 6)}`,
        mode: '1v1',
        division: 'PLATA',
        season: {
          label: `T${randomUUID().slice(0, 6)}`,
          startsAt: new Date(competitionClockMs + 60 * 60_000).toISOString(),
          endsAt: new Date(competitionClockMs + 60 * 24 * 60 * 60_000).toISOString(),
        },
        rules: {
          rulesetCode: 'ar-corto-15-v1',
          targetScore: 15,
          florEnabled: false,
          turnTimeoutMs: 25_000,
        },
        schedule: {
          format: 'ROUNDS',
          rounds: 1,
          daysBetweenRounds: 7,
          roundWindowHours: 48,
          maxReschedulesPerMatch: 2,
          rescheduleMinHoursBeforeDeadline: 12,
          rescheduleExtensionHours: 48,
        },
        promotion: { promotions: 1, relegations: 1, minMatchesToMove: 1 },
        capacity: 16,
        registrationMinutes: 30,
        prizes: [],
        official: false,
      },
      { ip: '10.0.49.2' },
    );
    for (const player of players) await leagues.join(player.principal, league.id);
    await leagues.start(organizer.principal, league.id);
    const [round] = await dbHandle.db
      .select({ startsAt: leagueRoundsTable.startsAt })
      .from(leagueRoundsTable)
      .where(eq(leagueRoundsTable.leagueId, league.id))
      .orderBy(asc(leagueRoundsTable.number))
      .limit(1);
    competitionClockMs = round!.startsAt.getTime() + 60_000;
    await leagues.runMaintenance();
    await leagues.runMaintenance();
    const [match] = await dbHandle.db
      .select()
      .from(leagueMatchesTable)
      .where(eq(leagueMatchesTable.leagueId, league.id))
      .limit(1);
    expect(match?.roomId, 'la partida tiene sala').toBeTruthy();
    const byId = (userId: string) => players.find((p) => p.principal.userId === userId)!;
    await expectStrangerStaysOut({
      tableId: match!.roomId!,
      stays: byId(match!.homeUserId),
      leaves: byId(match!.awayUserId),
    });
  }, 60_000);
});
