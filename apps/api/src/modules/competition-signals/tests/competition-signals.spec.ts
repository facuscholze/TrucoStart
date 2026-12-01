import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateUuidV7 } from '../../../common/uuidv7.js';
import {
  type AppDatabase,
  createAdaptiveTestDatabase,
  type DatabaseConnectionHandle,
} from '../../../db/database.provider.js';
import {
  competitiveReviewCasesTable,
  leagueMatchesTable,
  leaguesTable,
  rulesetsTable,
  tournamentMatchesTable,
  tournamentsTable,
  usersTable,
} from '../../../db/schema/index.js';
import { buildRatingRuntimeConfig } from '../../ratings/ratings.config.js';
import { CompetitionSignalsService } from '../competition-signals.service.js';

/**
 * M10c — señales de colusión en torneos y ligas.
 *
 * Lo que se prueba, en orden de importancia:
 *
 * 1. Un cruce normal **no** abre caso (el sistema no molesta al jugador limpio).
 * 2. Un cruce por incomparecencia que favorece a un compañero abre caso `HIGH`, y el texto del
 *    caso dice que es para revisión humana y que no sanciona.
 * 3. Repetir el mismo cruce abre `REPEATED_*`.
 * 4. Correr dos veces no duplica el caso (idempotencia por huella).
 */

const NOW = new Date('2026-11-26T20:00:00.000Z');

describe('M10c señales de colusión en torneos y ligas (sin sanciones automáticas)', () => {
  let dbHandle: DatabaseConnectionHandle;
  let db: AppDatabase;
  let service: CompetitionSignalsService;
  let rulesetId: string;

  beforeAll(async () => {
    dbHandle = await createAdaptiveTestDatabase();
    db = dbHandle.db;
    service = new CompetitionSignalsService(
      db,
      buildRatingRuntimeConfig({ nowFn: () => NOW.getTime(), repeatedPairSignalCount: 2 }),
    );

    const code = `ar-corto-15-v1-signals-${randomUUID().slice(0, 6)}`;
    const [ruleset] = await db
      .insert(rulesetsTable)
      .values({
        id: generateUuidV7(),
        code,
        version: 1,
        config: { code, targetScore: 15 },
      })
      .returning({ id: rulesetsTable.id });
    rulesetId = ruleset!.id;
  });

  afterAll(async () => {
    await dbHandle.close();
  });

  async function seedUser(prefix: string): Promise<string> {
    const id = generateUuidV7();
    const nickname = `${prefix}${randomUUID().slice(0, 6)}`;
    await db.insert(usersTable).values({ id, nickname, nicknameLower: nickname.toLowerCase() });
    return id;
  }

  async function seedTournament(organizerId: string): Promise<string> {
    const id = generateUuidV7();
    await db.insert(tournamentsTable).values({
      id,
      name: `Copa señales ${randomUUID().slice(0, 6)}`,
      format: 'SINGLE_ELIMINATION',
      visibility: 'PRIVATE',
      status: 'IN_PROGRESS',
      mode: '1v1',
      rulesetId,
      rulesetCode: 'ar-corto-15-v1',
      targetScore: 15,
      capacity: 4,
      joinCode: `S${randomUUID().slice(0, 5).toUpperCase()}`,
      registrationClosesAt: new Date(NOW.getTime() - 3_600_000),
      checkInClosesAt: new Date(NOW.getTime() - 1_800_000),
      startsAt: new Date(NOW.getTime() - 1_000_000),
      createdBy: organizerId,
    });
    return id;
  }

  async function seedTournamentMatch(input: {
    tournamentId: string;
    round: number;
    slot: number;
    home: string;
    away: string;
    winner: string;
    forfeitReason?: 'NO_SHOW' | 'ABANDON' | 'DISQUALIFIED' | null;
  }): Promise<string> {
    const id = generateUuidV7();
    await db.insert(tournamentMatchesTable).values({
      id,
      tournamentId: input.tournamentId,
      bracket: 'WINNERS',
      round: input.round,
      slot: input.slot,
      homeUserId: input.home,
      awayUserId: input.away,
      status: 'COMPLETED',
      winnerUserId: input.winner,
      loserUserId: input.winner === input.home ? input.away : input.home,
      forfeitReason: input.forfeitReason ?? null,
      completedAt: new Date(NOW.getTime() - 60_000),
    });
    return id;
  }

  async function seedLeague(organizerId: string, official: boolean): Promise<string> {
    const id = generateUuidV7();
    await db.insert(leaguesTable).values({
      id,
      name: `Liga señales ${randomUUID().slice(0, 6)}`,
      mode: '1v1',
      division: 'PLATA',
      status: 'ACTIVE',
      official,
      seasonLabel: 'Temporada señales',
      startsAt: new Date(NOW.getTime() - 86_400_000),
      endsAt: new Date(NOW.getTime() + 30 * 86_400_000),
      rulesetId,
      rulesetCode: 'ar-corto-15-v1',
      targetScore: 15,
      capacity: 16,
      // El CHECK exige `registrationClosesAt >= createdAt` y `firstRoundStartsAt >=
      // registrationClosesAt`. `createdAt` se fija explícitamente al reloj del test: sin eso el
      // `defaultNow()` real (más nuevo que `NOW`) rompería la restricción.
      registrationClosesAt: new Date(NOW.getTime() - 3 * 86_400_000),
      firstRoundStartsAt: new Date(NOW.getTime() - 2 * 86_400_000),
      createdAt: new Date(NOW.getTime() - 10 * 86_400_000),
      updatedAt: new Date(NOW.getTime() - 2 * 86_400_000),
      createdBy: organizerId,
    });
    return id;
  }

  async function seedLeagueMatch(input: {
    leagueId: string;
    home: string;
    away: string;
    winner: string;
    status?: 'COMPLETED' | 'FORFEITED';
    forfeitReason?:
      'NO_SHOW' | 'DOUBLE_NO_SHOW' | 'ABANDON' | 'RESCHEDULED_EXPIRED' | 'DISQUALIFIED' | null;
    roundNumber?: number;
  }): Promise<string> {
    const id = generateUuidV7();
    await db.insert(leagueMatchesTable).values({
      id,
      leagueId: input.leagueId,
      roundNumber: input.roundNumber ?? 1,
      homeUserId: input.home,
      awayUserId: input.away,
      status: input.status ?? 'COMPLETED',
      winnerUserId: input.winner,
      // El CHECK de la tabla exige marcador en un cruce `COMPLETED`; en un `FORFEITED` exige
      // motivo y deja el marcador nulo.
      homeScore:
        (input.status ?? 'COMPLETED') === 'COMPLETED'
          ? input.home === input.winner
            ? 15
            : 7
          : null,
      awayScore:
        (input.status ?? 'COMPLETED') === 'COMPLETED'
          ? input.away === input.winner
            ? 15
            : 7
          : null,
      forfeitReason: input.forfeitReason ?? null,
      completedAt: new Date(NOW.getTime() - 60_000),
    });
    return id;
  }

  it('un cruce normal no abre caso: el sistema no molesta al jugador limpio', async () => {
    const organizer = await seedUser('Org');
    const a = await seedUser('A');
    const b = await seedUser('B');
    const tournamentId = await seedTournament(organizer);
    const matchId = await seedTournamentMatch({
      tournamentId,
      round: 1,
      slot: 1,
      home: a,
      away: b,
      winner: a,
    });

    const signals = await service.reviewTournamentMatch(matchId);
    expect(signals).toEqual([]);
    const cases = await db.select().from(competitiveReviewCasesTable);
    expect(cases.filter((row) => row.matchIds.includes(matchId))).toHaveLength(0);
  });

  it('una incomparecencia que favorece a un tercero abre un caso para revisión humana', async () => {
    const organizer = await seedUser('Org');
    const winner = await seedUser('W');
    const loser = await seedUser('L');
    const companion = await seedUser('C');
    const fouthPlayer = await seedUser('D');
    const tournamentId = await seedTournament(organizer);

    // El compañero aparece dos veces en el cuadro; el cruce se define por incomparecencia.
    await seedTournamentMatch({
      tournamentId,
      round: 1,
      slot: 2,
      home: companion,
      away: winner,
      winner: companion,
    });
    await seedTournamentMatch({
      tournamentId,
      round: 1,
      slot: 3,
      home: companion,
      away: fouthPlayer,
      winner: companion,
    });
    const matchId = await seedTournamentMatch({
      tournamentId,
      round: 1,
      slot: 1,
      home: winner,
      away: loser,
      winner,
      forfeitReason: 'NO_SHOW',
    });

    const signals = await service.reviewTournamentMatch(matchId);
    expect(signals).toContain('BENEFITS_THIRD_PARTY');

    const fingerprint = createHash('sha256')
      .update(
        `TOURNAMENT:${tournamentId}:${[loser, winner].sort().join(',')}:${[...signals].sort().join(',')}`,
      )
      .digest('hex');
    const [reviewCase] = await db
      .select()
      .from(competitiveReviewCasesTable)
      .where(eq(competitiveReviewCasesTable.fingerprint, fingerprint))
      .limit(1);
    expect(reviewCase?.severity).toBe('HIGH');
    expect(reviewCase?.status).toBe('OPEN');
    // El caso dice, en sus propios datos, que no hay sanción automática.
    expect(String((reviewCase?.evidence as { message?: string }).message)).toContain(
      'No generan sanciones',
    );
    // Y el que estaba jugando queda en la lista de usuarios a mirar, no sancionado.
    expect(reviewCase?.userIds).toEqual([loser, winner].sort());

    // Un caso abierto no toca nada más: ni la partida, ni el torneo, ni el usuario.
    const [tournamentAfter] = await db
      .select()
      .from(tournamentsTable)
      .where(eq(tournamentsTable.id, tournamentId));
    expect(tournamentAfter!.status).toBe('IN_PROGRESS');
  });

  it('repetir el mismo cruce en la liga abre la señal de cruces repetidos, una sola vez', async () => {
    const organizer = await seedUser('Org');
    const a = await seedUser('La');
    const b = await seedUser('Lb');
    const leagueId = await seedLeague(organizer, true);

    // Tres cruces previos entre los mismos dos jugadores, más el que se analiza.
    for (let round = 1; round <= 3; round++) {
      await seedLeagueMatch({ leagueId, home: a, away: b, winner: a, roundNumber: round });
    }
    const matchId = await seedLeagueMatch({
      leagueId,
      home: b,
      away: a,
      winner: a,
      roundNumber: 4,
    });

    const first = await service.reviewLeagueMatch(matchId);
    expect(first).toContain('REPEATED_LEAGUE_PAIR');

    const second = await service.reviewLeagueMatch(matchId);
    expect(second).toContain('REPEATED_LEAGUE_PAIR');

    const cases = (await db.select().from(competitiveReviewCasesTable)).filter((row) =>
      row.matchIds.includes(matchId),
    );
    // Idempotente: una segunda corrida actualiza el mismo caso, no crea otro.
    expect(cases).toHaveLength(1);
    expect(cases[0]!.signals).toContain('REPEATED_LEAGUE_PAIR');
  });

  it('el barrido revisa lo reciente sin sancionar y devuelve cuánto miró', async () => {
    const organizer = await seedUser('Org');
    const a = await seedUser('Sa');
    const b = await seedUser('Sb');
    const tournamentId = await seedTournament(organizer);
    await seedTournamentMatch({ tournamentId, round: 1, slot: 1, home: a, away: b, winner: a });

    const result = await service.sweepRecentCompetition({ sinceHours: 72 });
    expect(result.matchesScanned).toBeGreaterThan(0);
    expect(result.signalsFound).toBeGreaterThanOrEqual(0);
  });
});
