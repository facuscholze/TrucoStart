import { generateUuidV7, type MetricsRegistry } from '@truco/shared';
import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE_DB, type AppDatabase } from '../../db/database.provider.js';
import { competitiveReviewCasesTable } from '../../db/schema/index.js';
import { METRICS, REQUEST_LOGGER, type ApiLoggerLike } from '../observability/metrics.service.js';

/** Señal del caso de revisión que abre un resultado sin acreditar. */
export const UNCREDITED_RESULT_SIGNAL = 'UNCREDITED_RESULT';

/**
 * Por qué no se acreditó:
 * - `NO_SINGLE_SIDE`: las cuentas ganadoras no señalan a un solo lado del cruce (ninguno o los dos).
 * - `MISSING_SCORE`: la liga no recibió el marcador de alguno de los dos lados.
 */
export type UncreditedResultReason = 'NO_SINGLE_SIDE' | 'MISSING_SCORE';

export interface UncreditedResult {
  readonly competition: 'TOURNAMENT' | 'LEAGUE';
  readonly competitionId: string;
  readonly competitionMatchId: string;
  readonly reason: UncreditedResultReason;
  readonly roomId: string;
  /** Partida real (`matches.id`) que terminó en la sala. */
  readonly matchId: string;
  readonly winnerUserIds: readonly string[];
  /** Cuentas de cada lado del cruce: una en 1v1, los integrantes del equipo en 2v2. */
  readonly homeUserIds: readonly string[];
  readonly awayUserIds: readonly string[];
}

/**
 * Deja rastro de una partida de torneo o de liga que terminó y no se pudo acreditar (ISSUE-050).
 *
 * Sin esto el cruce queda pendiente sin aviso y el vencimiento lo define por ausencia. Deja tres
 * cosas: un log `competition_result_uncredited`, la métrica
 * `truco_competition_results_uncredited_total` y un caso `UNCREDITED_RESULT` en la cola de
 * integridad competitiva del panel (ADR-047). El caso es idempotente por cruce y partida.
 */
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
      // El log y la métrica ya quedaron: un fallo de la base no tiene que esconder el aviso.
      this.logger.error(
        { ...fields, detail: (error as Error).message },
        'competition_result_uncredited_case_failed',
      );
    }
  }
}
