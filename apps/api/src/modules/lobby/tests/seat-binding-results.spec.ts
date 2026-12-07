import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { chooseBotAction, type PlayerView } from '@truco/engine';
import {
  createGameServer,
  type GameServerInstance,
  InMemoryMatchLifecycleBus,
} from '@truco/game-server';
import { type WsEnvelope, WsEnvelopeSchema } from '@truco/shared';
import { and, asc, eq } from 'drizzle-orm';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';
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
  matchesTable,
  matchPlayersTable,
  ratingJobsTable,
  tableSeatsTable,
  tournamentMatchesTable,
  tournamentParticipantsTable,
  walletTransactionsTable,
} from '../../../db/schema/index.js';
import { buildCookieHeader, extractAuthCookies } from '../../auth/tests/test-cookie-jar.js';
import type { AuthenticatedPrincipal } from '../../auth/guards/session-auth.guard.js';
import { LeaguesService } from '../../leagues/leagues.service.js';
import { TournamentsService } from '../../tournaments/tournaments.service.js';
import { HttpGameRoomProvisioner } from '../ports/game-room-provisioner.js';
import { InMemoryMatchLifecycleConsumer } from '../ports/match-lifecycle-consumer.js';

/**
 * ISSUE-040: el resultado de un cruce de torneo o de una partida de liga tiene que acreditarse a
 * la cuenta que ganó en la mesa, aunque el visitante se siente antes que el local.
 *
 * Los jugadores entran en el orden "visitante primero" y sin `preferredSeat`, como la web. Se
 * juega la partida entera con el bot del motor y se compara, contra quien ganó de verdad
 * (`match_players.outcome`), lo que acreditaron el cuadro, la tabla, los premios y los ascensos.
 */

const SHARED_SECRET = 'issue-040-seat-binding-secret-32-chars!!';
const PRIZE_FIRST = 100;
const PRIZE_SECOND = 40;

interface Account {
  readonly cookie: string;
  readonly principal: AuthenticatedPrincipal;
}

class BotSeatClient {
  readonly transcript: WsEnvelope[] = [];
  latestView: PlayerView | null = null;
  private socket!: ClientSocket;
  private lastSeq = 0;

  constructor(readonly account: Account) {}

  async connect(gameServerUrl: string, ticket: string): Promise<void> {
    this.socket = createSocketClient(gameServerUrl, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth: { token: ticket },
    });
    this.socket.on('envelope', (raw: unknown) => {
      const parsed = WsEnvelopeSchema.parse(raw);
      this.transcript.push(parsed);
      if (typeof parsed.seq === 'number' && parsed.seq > this.lastSeq) this.lastSeq = parsed.seq;
      const view = parsed.payload['view'];
      if (view && typeof view === 'object') this.latestView = view as unknown as PlayerView;
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout conectando al game-server')), 5_000);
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

  /** Pide asiento sin `preferredSeat`, como la web, y devuelve `table.state` o el error. */
  async join(roomId: string): Promise<WsEnvelope> {
    const from = this.transcript.length;
    this.send('table.join', { roomId });
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const answer = this.transcript
        .slice(from)
        .find((env) => env.type === 'table.state' || env.type === 'error');
      if (answer) return answer;
      await sleep(20);
    }
    throw new Error(`Sin respuesta a table.join en ${roomId}`);
  }

  ended(): boolean {
    return this.transcript.some((env) => env.type === 'game.ended');
  }

  async playToEnd(roomId: string, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.ended()) return;
      const view = this.latestView;
      if (!view || view.hand.activeSeat !== view.mySeat || view.legalActions.length === 0) {
        await sleep(10);
        continue;
      }
      const before = this.lastSeq;
      this.applyBotDecision(roomId, view);
      const waitUntil = Date.now() + 2_000;
      while (Date.now() < waitUntil && this.lastSeq <= before && !this.ended()) await sleep(5);
    }
    throw new Error(`La partida no terminó en ${timeoutMs} ms`);
  }

  close(): void {
    this.socket?.disconnect();
  }

  private applyBotDecision(roomId: string, view: PlayerView): void {
    const action = chooseBotAction(view);
    if (action.type === 'PLAY_CARD') {
      this.send('game.playCard', { roomId, cardId: action.cardId });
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

async function waitUntil<T>(
  label: string,
  read: () => Promise<T | null | undefined>,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== null && value !== undefined) return value;
    await sleep(50);
  }
  throw new Error(`Timeout esperando ${label}`);
}

describe('ISSUE-040: el resultado se acredita a quien ganó en la mesa', () => {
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
        password: 'ClaveAsiento123',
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

  /**
   * Sienta a las cuentas en el orden dado (el visitante primero), todas con su permiso de
   * asiento y sin `preferredSeat`, y juega la partida entera con el bot del motor.
   *
   * Devuelve el asiento que cada cuenta ocupó en el game-server y quién ganó de verdad según la
   * partida persistida (`match_players.outcome`).
   */
  async function playRoom(
    roomId: string,
    arrivalOrder: readonly Account[],
  ): Promise<{
    readonly gameSeatByUser: ReadonlyMap<string, number>;
    readonly winners: readonly string[];
    readonly losers: readonly string[];
    readonly matchId: string;
  }> {
    const clients: BotSeatClient[] = [];
    let lastState: WsEnvelope | null = null;
    for (const account of arrivalOrder) {
      const ticket = await apiApp.inject({
        method: 'POST',
        url: `/v1/tables/${roomId}/seat-ticket`,
        headers: { cookie: account.cookie },
      });
      expect(ticket.statusCode, ticket.body).toBe(200);
      const client = new BotSeatClient(account);
      await client.connect(gameServerUrl, ticket.json<{ ticket: string }>().ticket);
      openClients.push(client);
      clients.push(client);
      lastState = await client.join(roomId);
      expect(lastState.type, JSON.stringify(lastState.payload)).toBe('table.state');
    }
    const seats = (lastState!.payload['seats'] ?? []) as Array<{
      seat: number;
      userId: string | null;
    }>;
    const gameSeatByUser = new Map(
      seats
        .filter((seat): seat is { seat: number; userId: string } => seat.userId !== null)
        .map((seat) => [seat.userId, seat.seat]),
    );

    for (const client of clients) client.send('table.ready', { roomId, ready: true });
    await Promise.all(clients.map((client) => client.playToEnd(roomId, 90_000)));

    const match = await waitUntil('la partida persistida', async () => {
      const [row] = await dbHandle.db
        .select({ id: matchesTable.id, endedAt: matchesTable.endedAt })
        .from(matchesTable)
        .where(eq(matchesTable.tableId, roomId))
        .limit(1);
      return row?.endedAt ? row : null;
    });
    const players = await dbHandle.db
      .select({ userId: matchPlayersTable.userId, outcome: matchPlayersTable.outcome })
      .from(matchPlayersTable)
      .where(eq(matchPlayersTable.matchId, match.id));
    expect(players).toHaveLength(arrivalOrder.length);
    for (const client of clients) client.close();
    return {
      gameSeatByUser,
      winners: players.filter((p) => p.outcome === 'WIN').map((p) => p.userId),
      losers: players.filter((p) => p.outcome !== 'WIN').map((p) => p.userId),
      matchId: match.id,
    };
  }

  async function apiSeatByUser(roomId: string): Promise<Map<string, number>> {
    const rows = await dbHandle.db
      .select({ userId: tableSeatsTable.userId, seat: tableSeatsTable.seat })
      .from(tableSeatsTable)
      .where(eq(tableSeatsTable.tableId, roomId));
    return new Map(rows.map((row) => [row.userId, row.seat]));
  }

  /** Monedas de premio por cuenta, cuando ya se acreditaron `recipients` premios. */
  async function prizeCoinsByUser(
    referenceId: string,
    recipients: number,
  ): Promise<Map<string, number>> {
    return waitUntil('los premios', async () => {
      const rows = await dbHandle.db
        .select({ userId: walletTransactionsTable.userId, amount: walletTransactionsTable.amount })
        .from(walletTransactionsTable)
        .where(eq(walletTransactionsTable.referenceId, referenceId));
      if (rows.length < recipients) return null;
      const totals = new Map<string, number>();
      for (const row of rows) totals.set(row.userId, (totals.get(row.userId) ?? 0) + row.amount);
      return totals;
    });
  }

  async function expectNoRating(matchId: string): Promise<void> {
    const [match] = await dbHandle.db
      .select({ isCompetitive: matchesTable.isCompetitive })
      .from(matchesTable)
      .where(eq(matchesTable.id, matchId));
    expect(match?.isCompetitive, 'torneos y ligas no son competitivos (ADR-030)').toBe(false);
    const jobs = await dbHandle.db
      .select()
      .from(ratingJobsTable)
      .where(eq(ratingJobsTable.matchId, matchId));
    expect(jobs).toHaveLength(0);
  }

  async function createTournament(mode: '1v1' | '2v2', owner: Account): Promise<string> {
    const tournament = await apiApp.get(TournamentsService).create(
      owner.principal,
      {
        name: `Copa ${randomUUID().slice(0, 6)}`,
        format: 'SINGLE_ELIMINATION',
        visibility: 'PRIVATE',
        capacity: 2,
        rules: {
          mode,
          rulesetCode: 'ar-corto-15-v1',
          targetScore: 15,
          florEnabled: false,
          turnTimeoutMs: 25_000,
        },
        registrationMinutes: 5,
        checkInMinutes: 5,
        noShowMinutes: 10,
        prizes: [
          { position: 1, coins: PRIZE_FIRST, cosmeticId: null },
          { position: 2, coins: PRIZE_SECOND, cosmeticId: null },
        ],
        official: false,
      },
      { ip: `10.0.40.${Math.floor(Math.random() * 200) + 1}` },
    );
    return tournament.id;
  }

  async function startTournament(tournamentId: string) {
    competitionClockMs += 41 * 60_000;
    expect(
      await apiApp
        .get(TournamentsService)
        .startTournament(tournamentId, new Date(competitionClockMs)),
    ).toBe(true);
    const [match] = await dbHandle.db
      .select()
      .from(tournamentMatchesTable)
      .where(
        and(
          eq(tournamentMatchesTable.tournamentId, tournamentId),
          eq(tournamentMatchesTable.status, 'READY'),
        ),
      )
      .limit(1);
    expect(match?.roomId, 'el cruce tiene sala').toBeTruthy();
    return match!;
  }

  async function finishedTournamentMatch(matchRowId: string) {
    return waitUntil('el cierre del cruce', async () => {
      const [row] = await dbHandle.db
        .select()
        .from(tournamentMatchesTable)
        .where(eq(tournamentMatchesTable.id, matchRowId));
      return row?.status === 'COMPLETED' ? row : null;
    });
  }

  async function participantStatus(tournamentId: string): Promise<Map<string, string>> {
    const rows = await dbHandle.db
      .select({
        userId: tournamentParticipantsTable.userId,
        status: tournamentParticipantsTable.status,
      })
      .from(tournamentParticipantsTable)
      .where(eq(tournamentParticipantsTable.tournamentId, tournamentId));
    return new Map(rows.map((row) => [row.userId, row.status]));
  }

  it('cruce de torneo 1v1: el visitante se sienta primero y el cuadro acredita al ganador real', async () => {
    const tournaments = apiApp.get(TournamentsService);
    const players = [await register('copa1a'), await register('copa1b')];
    const tournamentId = await createTournament('1v1', players[0]!);
    for (const player of players) {
      await tournaments.register(player.principal, tournamentId);
      await tournaments.checkIn(player.principal, tournamentId);
    }
    const cross = await startTournament(tournamentId);
    const byId = (userId: string | null) => players.find((p) => p.principal.userId === userId)!;
    const home = byId(cross.homeUserId);
    const away = byId(cross.awayUserId);

    const played = await playRoom(cross.roomId!, [away, home]);
    expect(played.winners).toHaveLength(1);
    const [winner] = played.winners;
    const [loser] = played.losers;

    const closed = await finishedTournamentMatch(cross.id);
    // Los premios se pagan después de cerrar el torneo: con ellos, los estados ya son finales.
    const coins = await prizeCoinsByUser(tournamentId, 2);
    const statuses = await participantStatus(tournamentId);
    expect.soft(closed.winnerUserId, 'ganador del cruce en el cuadro').toBe(winner);
    expect.soft(closed.loserUserId, 'perdedor del cruce en el cuadro').toBe(loser);
    expect.soft(statuses.get(winner!), 'el ganador real es campeón').toBe('WINNER');
    expect.soft(statuses.get(loser!), 'el perdedor real queda eliminado').toBe('ELIMINATED');
    expect.soft(coins.get(winner!), 'premio del primer puesto').toBe(PRIZE_FIRST);
    expect.soft(coins.get(loser!), 'premio del segundo puesto').toBe(PRIZE_SECOND);
    expect
      .soft(Object.fromEntries(played.gameSeatByUser), 'asientos del game-server = table_seats')
      .toEqual(Object.fromEntries(await apiSeatByUser(cross.roomId!)));
    await expectNoRating(played.matchId);
  }, 150_000);

  it('cruce de torneo 2v2: el equipo visitante se sienta primero y avanza el equipo que ganó', async () => {
    const tournaments = apiApp.get(TournamentsService);
    const players = [
      await register('copa2a'),
      await register('copa2b'),
      await register('copa2c'),
      await register('copa2d'),
    ];
    const tournamentId = await createTournament('2v2', players[0]!);
    for (const [captain, mate] of [
      [players[0]!, players[1]!],
      [players[2]!, players[3]!],
    ] as const) {
      await tournaments.registerTeam(captain.principal, tournamentId, {
        name: `Equipo ${randomUUID().slice(0, 4)}`,
        teammateUserIds: [mate.principal.userId],
      });
    }
    for (const player of players) await tournaments.checkIn(player.principal, tournamentId);
    const cross = await startTournament(tournamentId);

    const members = await dbHandle.db
      .select({
        userId: tournamentParticipantsTable.userId,
        teamId: tournamentParticipantsTable.teamId,
      })
      .from(tournamentParticipantsTable)
      .where(eq(tournamentParticipantsTable.tournamentId, tournamentId))
      .orderBy(asc(tournamentParticipantsTable.userId));
    const teamOf = new Map(members.map((m) => [m.userId, m.teamId]));
    const side = (teamId: string | null) =>
      players.filter((p) => teamOf.get(p.principal.userId) === teamId);
    const homeTeam = side(cross.homeTeamId);
    const awayTeam = side(cross.awayTeamId);
    expect(homeTeam).toHaveLength(2);
    expect(awayTeam).toHaveLength(2);

    const played = await playRoom(cross.roomId!, [...awayTeam, ...homeTeam]);
    expect(played.winners).toHaveLength(2);
    const winnerTeams = new Set(played.winners.map((userId) => teamOf.get(userId)));
    expect
      .soft([...winnerTeams], 'los dos ganadores en la mesa son del mismo equipo')
      .toHaveLength(1);

    const closed = await finishedTournamentMatch(cross.id);
    // Los premios se pagan después de cerrar el torneo: con ellos, los estados ya son finales.
    const coins = await prizeCoinsByUser(tournamentId, 4);
    const statuses = await participantStatus(tournamentId);
    const creditedWinners = players
      .filter((p) => teamOf.get(p.principal.userId) === closed.winnerTeamId)
      .map((p) => p.principal.userId)
      .sort();
    expect
      .soft(creditedWinners, 'el equipo que avanza es el que ganó en la mesa')
      .toEqual([...played.winners].sort());
    for (const userId of played.winners) {
      expect.soft(statuses.get(userId), `campeón ${userId}`).toBe('WINNER');
      expect.soft(coins.get(userId), `premio del primer puesto ${userId}`).toBe(PRIZE_FIRST);
    }
    for (const userId of played.losers) {
      expect.soft(statuses.get(userId), `eliminado ${userId}`).toBe('ELIMINATED');
      expect.soft(coins.get(userId), `premio del segundo puesto ${userId}`).toBe(PRIZE_SECOND);
    }
    expect
      .soft(Object.fromEntries(played.gameSeatByUser), 'asientos del game-server = table_seats')
      .toEqual(Object.fromEntries(await apiSeatByUser(cross.roomId!)));
    await expectNoRating(played.matchId);
  }, 150_000);

  it('partida de liga: el visitante se sienta primero y la tabla suma al ganador real', async () => {
    const leagues = apiApp.get(LeaguesService);
    const organizer = await register('liga0');
    const players = [await register('ligaa'), await register('ligab')];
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
        prizes: [{ position: 1, coins: PRIZE_FIRST, cosmeticId: null }],
        official: false,
      },
      { ip: '10.0.40.250' },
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
    const [leagueMatch] = await dbHandle.db
      .select()
      .from(leagueMatchesTable)
      .where(eq(leagueMatchesTable.leagueId, league.id))
      .limit(1);
    expect(leagueMatch?.roomId, 'la partida de liga tiene sala').toBeTruthy();
    const byId = (userId: string) => players.find((p) => p.principal.userId === userId)!;
    const home = byId(leagueMatch!.homeUserId);
    const away = byId(leagueMatch!.awayUserId);

    const played = await playRoom(leagueMatch!.roomId!, [away, home]);
    const [winner] = played.winners;
    const [loser] = played.losers;

    const closed = await waitUntil('el cierre de la partida de liga', async () => {
      const [row] = await dbHandle.db
        .select()
        .from(leagueMatchesTable)
        .where(eq(leagueMatchesTable.id, leagueMatch!.id));
      return row?.status === 'COMPLETED' ? row : null;
    });
    expect.soft(closed.winnerUserId, 'ganador de la partida de liga').toBe(winner);

    const detail = await leagues.detail(organizer.principal, league.id);
    const table = detail.standings as ReadonlyArray<{ userId: string; points: number }>;
    const pointsOf = (userId: string) => table.find((row) => row.userId === userId)?.points;
    expect.soft(pointsOf(winner!)! > pointsOf(loser!)!, 'la tabla suma al ganador real').toBe(true);

    const closure = await leagues.closeSeason(organizer.principal, league.id);
    expect.soft(closure.championUserId, 'campeón de la liga').toBe(winner);
    expect.soft(closure.promoted, 'asciende el ganador real').toEqual([winner]);
    expect.soft(closure.relegated, 'desciende el perdedor real').toEqual([loser]);
    const coins = await prizeCoinsByUser(league.id, 1);
    expect.soft(coins.get(winner!), 'premio de la liga al ganador real').toBe(PRIZE_FIRST);
    expect.soft(coins.get(loser!) ?? 0, 'el perdedor real no cobra premio').toBe(0);
    expect
      .soft(Object.fromEntries(played.gameSeatByUser), 'asientos del game-server = table_seats')
      .toEqual(Object.fromEntries(await apiSeatByUser(leagueMatch!.roomId!)));
    await expectNoRating(played.matchId);
  }, 150_000);
});
