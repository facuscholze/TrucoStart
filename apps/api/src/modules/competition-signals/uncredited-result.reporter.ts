import { generateUuidV7, type MetricsRegistry } from '@truco/shared';
import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE_DB, type AppDatabase } from '../../db/database.provider.js';
import { competitiveReviewCasesTable } from '../../db/schema/index.js';
import { METRICS, REQUEST_LOGGER, type ApiLoggerLike } from '../observability/metrics.service.js';

export const UNCREDITED_RESULT_SIGNAL = 'UNCREDITED_RESULT';

export type UncreditedResultReason = 'NO_SINGLE_SIDE' | 'MISSING_SCORE';

export interface UncreditedResult {
  readonly competition: 'TOURNAMENT' | 'LEAGUE';
  readonly competitionId: string;
  readonly competitionMatchId: string;
  readonly reason: UncreditedResultReason;
  readonly roomId: string;
  readonly matchId: string;
  readonly winnerUserIds: readonly string[];
  readonly homeUserIds: readonly string[];
  readonly awayUserIds: readonly string[];
}

@Injectable()
export class UncreditedResultReporter {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: AppDatabase,
    @Inject(METRICS) private readonly metrics: MetricsRegistry,
    @Inject(REQUEST_LOGGER) private readonly logger: ApiLoggerLike,
  ) {}

  async report(result: UncreditedResult): Promise<void> {
    const fields = {
      competition: result.competition,
      competitionId: result.competitionId,
      competitionMatchId: result.competitionMatchId,
      reason: result.reason,
      roomId: result.roomId,
      matchId: result.matchId,
      winnerUserIds: result.winnerUserIds,
      homeUserIds: result.homeUserIds,
      awayUserIds: result.awayUserIds,
    };
    this.logger.warn(fields, 'competition_result_uncredited');
    this.metrics.increment('truco_competition_results_uncredited_total', {
      competition: result.competition,
      reason: result.reason,
    });
    try {
      await this.db
        .insert(competitiveReviewCasesTable)
        .values({
          id: generateUuidV7(),
          fingerprint: `uncredited:${result.competition}:${result.competitionMatchId}:${result.matchId}`,
          severity: 'HIGH',
          signals: [UNCREDITED_RESULT_SIGNAL],
          userIds: [
            ...new Set([...result.homeUserIds, ...result.awayUserIds, ...result.winnerUserIds]),
          ],
          matchIds: [result.matchId],
          evidence: {
            ...fields,
            note:
              'La partida terminó pero el resultado no se acreditó al cruce. Revisá quién ocupó ' +
              'cada asiento de la sala y definí el cruce a mano: si nadie interviene, el ' +
              'vencimiento lo cierra por ausencia.',
          },
        })
        .onConflictDoNothing({ target: competitiveReviewCasesTable.fingerprint });
    } catch (error) {
      this.logger.error(
        { ...fields, detail: (error as Error).message },
        'competition_result_uncredited_case_failed',
      );
    }
  }
}
