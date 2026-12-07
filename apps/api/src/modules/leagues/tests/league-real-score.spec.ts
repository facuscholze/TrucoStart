import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { MatchCompletedLifecycleEvent } from '@truco/shared';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../../../bootstrap.js';
import { TEST_LEGAL_ACCEPTANCE } from '../../../common/testing/legal-acceptance.fixture.js';
import {
  createAdaptiveTestDatabase,
  type DatabaseConnectionHandle,
} from '../../../db/database.provider.js';
import {
  leagueMatchesTable,
  leagueParticipantsTable,
  leagueRoundsTable,
} from '../../../db/schema/index.js';
import type { AuthenticatedPrincipal } from '../../auth/guards/session-auth.guard.js';
import { MatchPersistenceService } from '../../lobby/match-persistence.service.js';
import { InMemoryGameRoomProvisioner } from '../../lobby/ports/game-room-provisioner.js';
import { NoopMatchLifecycleConsumer } from '../../lobby/ports/match-lifecycle-consumer.js';
import { LeaguesService } from '../leagues.service.js';

const SECRET = 'issue-043-league-real-score-secret-32!!';
const TARGET_SCORE = 15;

type LeagueMatchRow = typeof leagueMatchesTable.$inferSelect;

describe('ISSUE-043: la liga guarda el puntaje real de la partida', () => {
  let dbHandle: DatabaseConnectionHandle;
  let app: NestFastifyApplication;
  let clockMs = Date.now();

  beforeAll(async () => {
    dbHandle = await createAdaptiveTestDatabase();
    app = await createApiApp({
      dbHandle,
      authOptions: {
        runtimeConfig: { sessionSecret: SECRET },
        rateLimitConfig: { windowMs: 60_000, maxPerIp: 1_000, maxPerAccount: 500 },
      },
      lobbyOptions: {
        gameRoomProvisioner: new InMemoryGameRoomProvisioner(),
        matchLifecycleConsumer: new NoopMatchLifecycleConsumer(),
        runtimeConfig: { sessionSecret: SECRET, internalSecret: SECRET, cleanupIntervalMs: 0 },
      },
      leaguesOptions: {
        runtimeConfig: { nowFn: () => clockMs, maintenanceIntervalMs: 0 },
      },
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  async function register(label: string): Promise<AuthenticatedPrincipal> {
    const suffix = randomUUID().slice(0, 6);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: {
        email: `${label}.${suffix}@truco.ar`,
        password: 'ClavePuntaje123',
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
      userId: body.user.id,
      nickname: body.user.nickname,
      sessionId: body.sessionId,
      familyId: body.sessionId,
      email: null,
      isGuest: false,
      emailVerified: false,
      role: body.user.role ?? 'PLAYER',
      mutedUntil: null,
    };
  }

  /** Liga de cuatro a 15 puntos con la primera jornada abierta: dos partidas con sala. */
  async function startFourPlayerLeague() {
    const leagues = app.get(LeaguesService);
    const organizer = await register('org');
    const players = [
      await register('puna'),
      await register('punb'),
      await register('punc'),
      await register('pund'),
    ];
    const league = await leagues.create(
      organizer,
      {
        name: `Liga ${randomUUID().slice(0, 6)}`,
        mode: '1v1',
        division: 'PLATA',
        season: {
          label: `T${randomUUID().slice(0, 6)}`,
          startsAt: new Date(clockMs + 60 * 60_000).toISOString(),
          endsAt: new Date(clockMs + 60 * 24 * 60 * 60_000).toISOString(),
        },
        rules: {
          rulesetCode: 'ar-corto-15-v1',
          targetScore: TARGET_SCORE,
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
      { ip: '10.0.43.1' },
    );
    for (const player of players) await leagues.join(player, league.id);
    await leagues.start(organizer, league.id);
    const [round] = await dbHandle.db
      .select({ startsAt: leagueRoundsTable.startsAt })
      .from(leagueRoundsTable)
      .where(eq(leagueRoundsTable.leagueId, league.id))
      .orderBy(asc(leagueRoundsTable.number))
      .limit(1);
    clockMs = round!.startsAt.getTime() + 60_000;
    await leagues.runMaintenance();
    await leagues.runMaintenance();
    const matches = await dbHandle.db
      .select()
      .from(leagueMatchesTable)
      .where(eq(leagueMatchesTable.leagueId, league.id));
    expect(matches).toHaveLength(2);
    for (const match of matches) expect(match.roomId, 'la partida tiene sala').toBeTruthy();
    const seeds = await dbHandle.db
      .select({ userId: leagueParticipantsTable.userId, seed: leagueParticipantsTable.seed })
      .from(leagueParticipantsTable)
      .where(eq(leagueParticipantsTable.leagueId, league.id));
    const seedOf = new Map(seeds.map((row) => [row.userId, row.seed]));
    return { leagues, organizer, league, matches, seedOf };
  }

  /** Lo que publica el game-server al terminar: el local en el equipo 0 gana. */
  async function homeWins(match: LeagueMatchRow, homeScore: number, awayScore: number) {
    const startedAtMs = clockMs;
    const event: MatchCompletedLifecycleEvent = {
      kind: 'match.completed',
      matchId: randomUUID(),
      roomId: match.roomId!,
      mode: '1v1',
      rulesetCode: 'ar-corto-15-v1',
      seedCommitment: 'a'.repeat(64),
      seedReveal: 'b'.repeat(64),
      startedAtMs,
      endedAtMs: startedAtMs + 5 * 60_000,
      winnerTeam: 0,
      scoresByTeam: { '0': homeScore, '1': awayScore },
      reason: 'TARGET_SCORE',
      players: [
        {
          seat: 0,
          userId: match.homeUserId,
          nickname: 'local',
          team: 0,
          score: homeScore,
          outcome: 'WIN',
        },
        {
          seat: 1,
          userId: match.awayUserId,
          nickname: 'visitante',
          team: 1,
          score: awayScore,
          outcome: 'LOSS',
        },
      ],
      events: [{ seq: 1, type: 'game.started', ts: startedAtMs, payload: {} }],
    };
    await app.get(MatchPersistenceService).handleLifecycleEvent(event);
  }

  it('la partida guarda el marcador de la mesa y la tabla desempata por la diferencia real', async () => {
    const { leagues, organizer, league, matches, seedOf } = await startFourPlayerLeague();
    // Los dos locales ganan y empatan en puntos, victorias y resultado directo (no se cruzaron).
    // Con 30 a 0 fijo también empatan en diferencia y en tantos a favor, y decide el número de
    // inscripción. Por eso el triunfo ajustado va al ganador con mejor número: con el puntaje
    // real queda segundo.
    const [narrow, wide] = [...matches].sort(
      (a, b) => seedOf.get(a.homeUserId)! - seedOf.get(b.homeUserId)!,
    );
    await homeWins(narrow!, 15, 14);
    await homeWins(wide!, 15, 3);

    const stored = await dbHandle.db
      .select()
      .from(leagueMatchesTable)
      .where(eq(leagueMatchesTable.leagueId, league.id));
    const scoresOf = (id: string) => {
      const row = stored.find((match) => match.id === id)!;
      return { status: row.status, homeScore: row.homeScore, awayScore: row.awayScore };
    };
    expect.soft(scoresOf(narrow!.id), 'marcador de la partida ajustada').toEqual({
      status: 'COMPLETED',
      homeScore: 15,
      awayScore: 14,
    });
    expect.soft(scoresOf(wide!.id), 'marcador de la partida holgada').toEqual({
      status: 'COMPLETED',
      homeScore: 15,
      awayScore: 3,
    });

    const detail = await leagues.detail(organizer, league.id);
    const table = detail.standings.map((row) => ({
      userId: row.userId,
      scoreDifference: row.scoreDifference,
      decidedBy: row.decidedBy,
    }));
    expect(table, 'tabla ordenada por la diferencia real').toEqual([
      { userId: wide!.homeUserId, scoreDifference: 12, decidedBy: 'SCORE_DIFFERENCE' },
      { userId: narrow!.homeUserId, scoreDifference: 1, decidedBy: 'POINTS' },
      { userId: narrow!.awayUserId, scoreDifference: -1, decidedBy: 'SCORE_DIFFERENCE' },
      { userId: wide!.awayUserId, scoreDifference: -12, decidedBy: null },
    ]);
  }, 60_000);
});
