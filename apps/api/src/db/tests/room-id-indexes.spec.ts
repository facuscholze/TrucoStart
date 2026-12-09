import { readFileSync } from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createAdaptiveTestDatabase,
  type DatabaseConnectionHandle,
  DEFAULT_MIGRATIONS_FOLDER,
} from '../database.provider.js';

const ROOM_ID_MIGRATION_TAG = '0017_issue045_room_id_indexes';

/**
 * Las búsquedas de un cruce por sala: `findMatchByRoomId` de torneos y de ligas en cada
 * `match.completed`, `seatAssignedByCompetition` en cada `table.seatVacated` y
 * `findTournamentMatchByRoomId` / `findLeagueMatchByRoomId` de espectadores.
 */
const ROOM_ID_LOOKUPS = [
  { table: 'tournament_matches', index: 'tournament_matches_room_idx' },
  { table: 'league_matches', index: 'league_matches_room_idx' },
] as const;

function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

describe('ISSUE-045: la búsqueda de un cruce por sala usa un índice', () => {
  let handle: DatabaseConnectionHandle;

  beforeAll(async () => {
    handle = await createAdaptiveTestDatabase();
  });

  afterAll(async () => {
    await handle.close();
  });

  it.each(ROOM_ID_LOOKUPS)(
    '$table tiene un índice parcial por room_id',
    async ({ table, index }) => {
      const [row] = rowsOf<{ indexdef: string }>(
        await handle.db.execute(
          sql`SELECT indexdef FROM pg_indexes WHERE tablename = ${table} AND indexname = ${index}`,
        ),
      );
      expect(row?.indexdef).toMatch(/\(room_id\) WHERE \(room_id IS NOT NULL\)/);
    },
  );

  it.each(ROOM_ID_LOOKUPS)(
    'buscar $table por room_id no recorre la tabla entera',
    async ({ table, index }) => {
      const plan = await handle.db.transaction(async (tx) => {
        // Con pocas filas el planificador elige la recorrida secuencial aunque haya índice:
        // se la desaconseja para ver si el índice existe y sirve para esta consulta.
        await tx.execute(sql`SET LOCAL enable_seqscan = off`);
        const result = await tx.execute(
          sql.raw(
            `EXPLAIN SELECT id FROM ${table} WHERE room_id = '00000000-0000-7000-8000-000000000001' LIMIT 1`,
          ),
        );
        return rowsOf<{ 'QUERY PLAN': string }>(result)
          .map((line) => line['QUERY PLAN'])
          .join('\n');
      });
      expect(plan).toContain(index);
    },
  );

  it('la migración de los índices es posterior a todas las anteriores en el journal', () => {
    const journal = JSON.parse(
      readFileSync(path.join(DEFAULT_MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8'),
    ) as { entries: Array<{ tag: string; when: number }> };
    const position = journal.entries.findIndex((entry) => entry.tag === ROOM_ID_MIGRATION_TAG);
    expect(position, 'la migración está en el journal').toBeGreaterThan(0);
    // El migrador de drizzle salta toda migración cuyo `when` no supere el de la última aplicada.
    const previous = Math.max(...journal.entries.slice(0, position).map((entry) => entry.when));
    expect(journal.entries[position]!.when).toBeGreaterThan(previous);
  });
});
