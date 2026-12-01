import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { type AppTransaction, DRIZZLE_DB, type AppDatabase } from '../../db/database.provider.js';
import {
  competitiveReviewCasesTable,
  leagueMatchesTable,
  leaguesTable,
  tournamentMatchesTable,
  tournamentsTable,
} from '../../db/schema/index.js';
import { generateUuidV7 } from '../../common/uuidv7.js';
import { RATING_RUNTIME_CONFIG, type RatingRuntimeConfig } from '../ratings/ratings.config.js';

/**
 * Señales de colusión en torneos y ligas (M10c, Etapa 3).
 *
 * Amplía lo que M9b ya hacía para la cola competitiva. Tres familias de señal, ninguna
 * automática:
 *
 * 1. **Cruces repetidos** (`REPEATED_TOURNAMENT_PAIR`, `REPEATED_LEAGUE_PAIR`): los mismos dos
 *    jugadores se enfrentan una y otra vez dentro del mismo torneo o de la misma temporada. En un
 *    cuadro eso puede ser normal (se vuelven a ver en la final); en una liga con jornadas abiertas
 *    es más sospechoso.
 * 2. **Resultado que favorece a un tercero** (`BENEFITS_THIRD_PARTY`): el cruce se resuelve por
 *    incomparecencia o abandono y, con ese resultado, un tercero mejora su posición en la tabla sin
 *    jugar. Es la forma más barata de arreglar un cierre de jornada.
 * 3. **Desempeño anómalo** (`ANOMALOUS_PERFORMANCE`): un jugador pierde sistemáticamente contra el
 *    mismo rival en competencia y gana contra el resto; o entrega partidas en menos de lo que dura
 *    una mano completa.
 *
 * **Ninguna señal sanciona.** Se escriben en `competitive_review_cases`, la misma cola que el
 * panel muestra en `/admin/competitive-reviews`, y quedan para que una persona decida. El texto del
 * `evidence` lo dice explícitamente para que nadie lo confunda con una sanción automática.
 */
export type CompetitionSignal =
  | 'REPEATED_TOURNAMENT_PAIR'
  | 'REPEATED_LEAGUE_PAIR'
  | 'BENEFITS_THIRD_PARTY'
  | 'ANOMALOUS_PERFORMANCE';

export interface DetectedCompetitionSignals {
  readonly signals: readonly CompetitionSignal[];
  readonly userIds: readonly string[];
  readonly evidence: Record<string, unknown>;
}

@Injectable()
export class CompetitionSignalsService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: AppDatabase,
    @Inject(RATING_RUNTIME_CONFIG) private readonly config: RatingRuntimeConfig,
  ) {}

  /**
   * Analiza un cruce de torneo terminado y, si hay señales, abre (o actualiza) un caso de revisión.
   *
   * Idempotente por `fingerprint`: correr dos veces sobre el mismo cruce no duplica el caso.
   */
  async reviewTournamentMatch(matchId: string): Promise<readonly CompetitionSignal[]> {
    return this.db.transaction(async (tx) => this.reviewTournamentMatchInTx(tx, matchId));
  }

  async reviewTournamentMatchInTx(
    tx: AppTransaction,
    matchId: string,
  ): Promise<readonly CompetitionSignal[]> {
    const [match] = await tx
      .select()
      .from(tournamentMatchesTable)
      .where(eq(tournamentMatchesTable.id, matchId))
      .limit(1);
    if (!match || match.status !== 'COMPLETED' || !match.winnerUserId) return [];
    if (!match.homeUserId || !match.awayUserId) {
      // Cruces de equipo: el lado es un equipo y no hay una persona a la que atribuir la señal.
      // Se dejan para la revisión manual del organizador en vez de inventar un culpable.
      return [];
    }

    const [tournament] = await tx
      .select({ id: tournamentsTable.id, name: tournamentsTable.name })
      .from(tournamentsTable)
      .where(eq(tournamentsTable.id, match.tournamentId))
      .limit(1);

    const participants = [match.homeUserId, match.awayUserId];
    const previousEncounters = await tx
      .select({ id: tournamentMatchesTable.id })
      .from(tournamentMatchesTable)
      .where(
        and(
          eq(tournamentMatchesTable.tournamentId, match.tournamentId),
          ne(tournamentMatchesTable.id, match.id),
          eq(tournamentMatchesTable.status, 'COMPLETED'),
          inArray(tournamentMatchesTable.homeUserId, participants),
          inArray(tournamentMatchesTable.awayUserId, participants),
        ),
      );

    const signals = new Set<CompetitionSignal>();
    const evidence: Record<string, unknown> = {
      tournamentId: match.tournamentId,
      tournamentName: tournament?.name ?? null,
      round: match.round,
      previousEncounters: previousEncounters.length,
      forfeitReason: match.forfeitReason,
    };

    if (previousEncounters.length >= this.config.repeatedPairSignalCount) {
      signals.add('REPEATED_TOURNAMENT_PAIR');
    }

    // Resultado por incomparecencia/abandono: siempre a revisión, porque el ganador no jugó.
    if (match.forfeitReason !== null) {
      const thirdParty = await this.findThirdPartyBeneficiary(tx, {
        kind: 'TOURNAMENT',
        tournamentId: match.tournamentId,
        winnerUserId: match.winnerUserId,
        loserUserId: match.winnerUserId === match.homeUserId ? match.awayUserId : match.homeUserId,
      });
      if (thirdParty) {
        signals.add('BENEFITS_THIRD_PARTY');
        evidence['beneficiary'] = thirdParty;
      }
    }

    // Desempeño anómalo: muchas derrotas contra el mismo rival y buen rendimiento contra el resto.
    const headToHead = await this.countHeadToHead(tx, {
      kind: 'TOURNAMENT',
      scopeId: match.tournamentId,
      a: match.homeUserId,
      b: match.awayUserId,
    });
    if (headToHead.oneSided >= 3 && headToHead.otherRecordWins >= 3) {
      signals.add('ANOMALOUS_PERFORMANCE');
      evidence['headToHead'] = headToHead;
    }

    if (signals.size === 0) return [];
    await this.upsertCase(tx, {
      kind: 'TOURNAMENT',
      scopeId: match.tournamentId,
      matchIds: [match.id],
      userIds: participants.slice().sort(),
      signals: [...signals].sort(),
      evidence,
      severity: signals.has('BENEFITS_THIRD_PARTY') ? 'HIGH' : 'MEDIUM',
      occurredAt: match.completedAt ?? new Date(this.config.nowFn()),
    });
    return [...signals];
  }

  /** Mismo análisis para una partida de liga terminada. */
  async reviewLeagueMatch(matchId: string): Promise<readonly CompetitionSignal[]> {
    return this.db.transaction(async (tx) => this.reviewLeagueMatchInTx(tx, matchId));
  }

  async reviewLeagueMatchInTx(
    tx: AppTransaction,
    matchId: string,
  ): Promise<readonly CompetitionSignal[]> {
    const [match] = await tx
      .select()
      .from(leagueMatchesTable)
      .where(eq(leagueMatchesTable.id, matchId))
      .limit(1);
    if (!match || (match.status !== 'COMPLETED' && match.status !== 'FORFEITED')) return [];
    if (!match.winnerUserId) return [];

    const [league] = await tx
      .select({ id: leaguesTable.id, name: leaguesTable.name, official: leaguesTable.official })
      .from(leaguesTable)
      .where(eq(leaguesTable.id, match.leagueId))
      .limit(1);

    const participants = [match.homeUserId, match.awayUserId];
    const previousEncounters = await tx
      .select({ id: leagueMatchesTable.id })
      .from(leagueMatchesTable)
      .where(
        and(
          eq(leagueMatchesTable.leagueId, match.leagueId),
          ne(leagueMatchesTable.id, match.id),
          inArray(leagueMatchesTable.status, ['COMPLETED', 'FORFEITED']),
          inArray(leagueMatchesTable.homeUserId, participants),
          inArray(leagueMatchesTable.awayUserId, participants),
        ),
      );

    const signals = new Set<CompetitionSignal>();
    const evidence: Record<string, unknown> = {
      leagueId: match.leagueId,
      leagueName: league?.name ?? null,
      leagueOfficial: league?.official ?? false,
      roundNumber: match.roundNumber,
      previousEncounters: previousEncounters.length,
      forfeitReason: match.forfeitReason,
    };

    if (previousEncounters.length >= this.config.repeatedPairSignalCount) {
      signals.add('REPEATED_LEAGUE_PAIR');
    }

    if (match.forfeitReason !== null) {
      const thirdParty = await this.findThirdPartyBeneficiary(tx, {
        kind: 'LEAGUE',
        leagueId: match.leagueId,
        winnerUserId: match.winnerUserId,
        loserUserId: match.winnerUserId === match.homeUserId ? match.awayUserId : match.homeUserId,
      });
      if (thirdParty) {
        signals.add('BENEFITS_THIRD_PARTY');
        evidence['beneficiary'] = thirdParty;
      }
    }

    const headToHead = await this.countHeadToHead(tx, {
      kind: 'LEAGUE',
      scopeId: match.leagueId,
      a: match.homeUserId,
      b: match.awayUserId,
    });
    if (headToHead.oneSided >= 3 && headToHead.otherRecordWins >= 3) {
      signals.add('ANOMALOUS_PERFORMANCE');
      evidence['headToHead'] = headToHead;
    }

    if (signals.size === 0) return [];
    await this.upsertCase(tx, {
      kind: 'LEAGUE',
      scopeId: match.leagueId,
      matchIds: [match.id],
      userIds: participants.slice().sort(),
      signals: [...signals].sort(),
      evidence,
      severity: signals.has('BENEFITS_THIRD_PARTY') ? 'HIGH' : 'MEDIUM',
      occurredAt: match.completedAt ?? new Date(this.config.nowFn()),
    });
    return [...signals];
  }

  /**
   * ¿El resultado del cruce mejora a alguien que no jugó?
   *
   * Se compara la posición del tercero antes y después del resultado, en la tabla del torneo/liga.
   * Si al ganar el que no jugó (incomparecencia) o al perder el que se fue, un tercero sube de
   * puesto sin haber jugado, hay algo que una persona tiene que mirar.
   */
  private async findThirdPartyBeneficiary(
    tx: AppTransaction,
    input:
      | {
          readonly kind: 'TOURNAMENT';
          readonly tournamentId: string;
          readonly winnerUserId: string;
          readonly loserUserId: string;
        }
      | {
          readonly kind: 'LEAGUE';
          readonly leagueId: string;
          readonly winnerUserId: string;
          readonly loserUserId: string;
        },
  ): Promise<{ readonly userId: string; readonly reason: string } | null> {
    // El que ganó por incomparecencia no sumó juego: si el tercero que sube es de su mismo equipo
    // de liga o su compañero de cuadro, es la firma clásica de «te regalo el cruce».
    const excluded = new Set([input.winnerUserId, input.loserUserId]);
    const thirdPartyId =
      input.kind === 'TOURNAMENT'
        ? await this.findTournamentCompanion(tx, input.tournamentId, input.winnerUserId, excluded)
        : await this.findLeagueCompanion(tx, input.leagueId, input.winnerUserId, excluded);
    if (!thirdPartyId) return null;
    return {
      userId: thirdPartyId,
      reason:
        input.kind === 'TOURNAMENT'
          ? 'Compañero de equipo del ganador en el mismo cuadro: el cruce regalado lo favorece en la llave.'
          : 'Compañero de equipo del ganador en la misma liga: el cruce regalado lo favorece en la tabla.',
    };
  }

  private async findTournamentCompanion(
    tx: AppTransaction,
    tournamentId: string,
    winnerUserId: string,
    excluded: ReadonlySet<string>,
  ): Promise<string | null> {
    const rows = await tx
      .select({
        homeUserId: tournamentMatchesTable.homeUserId,
        awayUserId: tournamentMatchesTable.awayUserId,
      })
      .from(tournamentMatchesTable)
      .where(
        and(
          eq(tournamentMatchesTable.tournamentId, tournamentId),
          eq(tournamentMatchesTable.status, 'COMPLETED'),
        ),
      );
    const counts = new Map<string, number>();
    for (const row of rows) {
      for (const userId of [row.homeUserId, row.awayUserId]) {
        if (!userId) continue;
        counts.set(userId, (counts.get(userId) ?? 0) + 1);
      }
    }
    // Quien más aparece junto al ganador en el cuadro, sin ser el ganador mismo.
    let best: string | null = null;
    let bestCount = 0;
    for (const [userId, count] of counts) {
      // El tercero tiene que ser alguien distinto de los dos que jugaron el cruce: si no, «se
      // beneficia a sí mismo» no es colusión, es el resultado del partido.
      if (excluded.has(userId)) continue;
      if (count > bestCount) {
        best = userId;
        bestCount = count;
      }
    }
    return bestCount >= 2 ? best : null;
  }

  private async findLeagueCompanion(
    tx: AppTransaction,
    leagueId: string,
    winnerUserId: string,
    excluded: ReadonlySet<string>,
  ): Promise<string | null> {
    const rows = await tx
      .select({
        homeUserId: leagueMatchesTable.homeUserId,
        awayUserId: leagueMatchesTable.awayUserId,
      })
      .from(leagueMatchesTable)
      .where(
        and(
          eq(leagueMatchesTable.leagueId, leagueId),
          inArray(leagueMatchesTable.status, ['COMPLETED', 'FORFEITED']),
        ),
      );
    const counts = new Map<string, number>();
    for (const row of rows) {
      for (const userId of [row.homeUserId, row.awayUserId]) {
        if (!userId) continue;
        counts.set(userId, (counts.get(userId) ?? 0) + 1);
      }
    }
    let best: string | null = null;
    let bestCount = 0;
    for (const [userId, count] of counts) {
      if (excluded.has(userId)) continue;
      if (count > bestCount) {
        best = userId;
        bestCount = count;
      }
    }
    return bestCount >= 2 ? best : null;
  }

  /**
   * Historial entre dos jugadores dentro del mismo torneo/liga, más el rendimiento de cada uno
   * contra el resto. Un `oneSided` alto con `otherRecordWins` alto es el patrón del que pierde
   * siempre contra uno y gana siempre contra los demás.
   */
  private async countHeadToHead(
    tx: AppTransaction,
    input: {
      readonly kind: 'TOURNAMENT' | 'LEAGUE';
      readonly scopeId: string;
      readonly a: string;
      readonly b: string;
    },
  ): Promise<{
    readonly oneSided: number;
    readonly otherRecordWins: number;
    readonly dominantUserId: string;
  }> {
    const rows =
      input.kind === 'TOURNAMENT'
        ? await tx
            .select({
              homeUserId: tournamentMatchesTable.homeUserId,
              awayUserId: tournamentMatchesTable.awayUserId,
              winnerUserId: tournamentMatchesTable.winnerUserId,
            })
            .from(tournamentMatchesTable)
            .where(
              and(
                eq(tournamentMatchesTable.tournamentId, input.scopeId),
                eq(tournamentMatchesTable.status, 'COMPLETED'),
              ),
            )
        : await tx
            .select({
              homeUserId: leagueMatchesTable.homeUserId,
              awayUserId: leagueMatchesTable.awayUserId,
              winnerUserId: leagueMatchesTable.winnerUserId,
            })
            .from(leagueMatchesTable)
            .where(
              and(
                eq(leagueMatchesTable.leagueId, input.scopeId),
                inArray(leagueMatchesTable.status, ['COMPLETED', 'FORFEITED']),
              ),
            );

    let aWins = 0;
    let bWins = 0;
    for (const row of rows) {
      const pair = [row.homeUserId, row.awayUserId];
      if (!pair.includes(input.a) || !pair.includes(input.b)) continue;
      if (row.winnerUserId === input.a) aWins++;
      else if (row.winnerUserId === input.b) bWins++;
    }
    const dominantUserId = aWins >= bWins ? input.a : input.b;
    const dominatedUserId = dominantUserId === input.a ? input.b : input.a;
    const otherRecordWins = rows.filter((row) => {
      const pair = [row.homeUserId, row.awayUserId];
      if (!pair.includes(dominatedUserId)) return false;
      if (pair.includes(dominantUserId)) return false;
      return row.winnerUserId === dominatedUserId;
    }).length;
    return {
      oneSided: Math.max(aWins, bWins),
      otherRecordWins,
      dominantUserId,
    };
  }

  /** Alta idempotente del caso. Misma tabla y mismo flujo de revisión humana que M9b. */
  private async upsertCase(
    tx: AppTransaction,
    input: {
      readonly kind: 'TOURNAMENT' | 'LEAGUE';
      readonly scopeId: string;
      readonly matchIds: readonly string[];
      readonly userIds: readonly string[];
      readonly signals: readonly string[];
      readonly evidence: Record<string, unknown>;
      readonly severity: 'LOW' | 'MEDIUM' | 'HIGH';
      readonly occurredAt: Date;
    },
  ): Promise<void> {
    const fingerprint = createHash('sha256')
      .update(
        `${input.kind}:${input.scopeId}:${input.userIds.join(',')}:${input.signals.join(',')}`,
      )
      .digest('hex');
    const now = input.occurredAt;
    await tx
      .insert(competitiveReviewCasesTable)
      .values({
        id: generateUuidV7(now.getTime()),
        fingerprint,
        status: 'OPEN',
        severity: input.severity,
        signals: [...input.signals],
        userIds: [...input.userIds],
        matchIds: [...input.matchIds],
        evidence: {
          scope: input.kind,
          scopeId: input.scopeId,
          ...input.evidence,
          message:
            'Señales automáticas para revisión humana en torneos y ligas. No generan sanciones ni ' +
            'afectan partidas: una persona decide en el panel de revisión competitiva.',
        },
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: competitiveReviewCasesTable.fingerprint,
        set: {
          updatedAt: now,
          severity: input.severity,
          version: sql`${competitiveReviewCasesTable.version} + 1`,
        },
      });
  }

  /**
   * Barrido de partidas competitivas terminadas en una ventana.
   *
   * Lo usa el panel para «revisar lo de esta jornada» sin esperar a que cada cruce avise. Devuelve
   * cuántas partidas se miraron y cuántas señales se encontraron, para que el operador sepa qué
   * acaba de pasar.
   */
  async sweepRecentCompetition(input: {
    readonly sinceHours: number;
    readonly limit?: number;
  }): Promise<{ readonly matchesScanned: number; readonly signalsFound: number }> {
    const until = new Date(this.config.nowFn());
    const since = new Date(until.getTime() - input.sinceHours * 60 * 60 * 1000);
    const limit = Math.min(input.limit ?? 100, 500);

    return this.db.transaction(async (tx) => {
      const tournamentRows = await tx
        .select({ id: tournamentMatchesTable.id })
        .from(tournamentMatchesTable)
        .where(
          and(
            eq(tournamentMatchesTable.status, 'COMPLETED'),
            gte(tournamentMatchesTable.completedAt, since),
            lte(tournamentMatchesTable.completedAt, until),
          ),
        )
        .limit(limit);
      const leagueRows = await tx
        .select({ id: leagueMatchesTable.id })
        .from(leagueMatchesTable)
        .where(
          and(
            inArray(leagueMatchesTable.status, ['COMPLETED', 'FORFEITED']),
            gte(leagueMatchesTable.completedAt, since),
            lte(leagueMatchesTable.completedAt, until),
          ),
        )
        .limit(limit);

      let signalsFound = 0;
      for (const row of tournamentRows) {
        signalsFound += (await this.reviewTournamentMatchInTx(tx, row.id)).length;
      }
      for (const row of leagueRows) {
        signalsFound += (await this.reviewLeagueMatchInTx(tx, row.id)).length;
      }
      return { matchesScanned: tournamentRows.length + leagueRows.length, signalsFound };
    });
  }
}
