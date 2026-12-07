import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { generateUuidV7 } from '@truco/shared';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createAdaptiveTestDatabase,
  createPostgresDatabase,
  type DatabaseConnectionHandle,
  DEFAULT_MIGRATIONS_FOLDER,
} from '../database.provider.js';

/** Migración que agrega `tables.admission` (ISSUE-041). */
const ADMISSION_MIGRATION_TAG = '0016_issue041_table_admission';

/** Drizzle envuelve el error del driver: se junta el mensaje de toda la cadena de `cause`. */
async function rejectionMessage(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return '';
  } catch (err) {
    const messages: string[] = [];
    let current: unknown = err;
    while (current instanceof Error) {
      messages.push(current.message);
      current = (current as Error & { cause?: unknown }).cause;
    }
    return messages.join(' | ');
  }
}

function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

async function insertOwner(handle: DatabaseConnectionHandle): Promise<string> {
  const id = generateUuidV7();
  const nickname = `adm${id.slice(-8)}`;
  await handle.db.execute(sql`
    INSERT INTO users (id, nickname, nickname_lower, is_guest)
    VALUES (${id}, ${nickname}, ${nickname}, false)
  `);
  return id;
}

async function anyRulesetId(handle: DatabaseConnectionHandle): Promise<string> {
  const [row] = rowsOf<{ id: string }>(
    await handle.db.execute(sql`SELECT id FROM rulesets LIMIT 1`),
  );
  if (!row) throw new Error('Falta un ruleset sembrado.');
  return row.id;
}

describe('ISSUE-041: una mesa privada no puede tener admisión OPEN', () => {
  let handle: DatabaseConnectionHandle;
  let ownerId: string;
  let rulesetId: string;

  beforeAll(async () => {
    handle = await createAdaptiveTestDatabase();
    ownerId = await insertOwner(handle);
    rulesetId = await anyRulesetId(handle);
  });

  afterAll(async () => {
    await handle.close();
  });

  function insertTable(visibility: string, admission: string): Promise<unknown> {
    return handle.db.execute(sql`
      INSERT INTO tables (id, owner_id, mode, ruleset_id, visibility, admission)
      VALUES (${generateUuidV7()}, ${ownerId}, '1v1', ${rulesetId}, ${visibility}, ${admission})
    `);
  }

  it('rechaza una mesa privada con admisión OPEN', async () => {
    expect(await rejectionMessage(insertTable('PRIVATE', 'OPEN'))).toContain(
      'tables_private_admission_chk',
    );
  });

  it('rechaza pasar a OPEN una mesa privada y pasar a privada una mesa OPEN', async () => {
    const privateId = generateUuidV7();
    const publicId = generateUuidV7();
    await handle.db.execute(sql`
      INSERT INTO tables (id, owner_id, mode, ruleset_id, visibility, admission)
      VALUES (${privateId}, ${ownerId}, '1v1', ${rulesetId}, 'PRIVATE', 'GRANT_REQUIRED'),
             (${publicId}, ${ownerId}, '1v1', ${rulesetId}, 'PUBLIC', 'OPEN')
    `);
    expect(
      await rejectionMessage(
        handle.db.execute(sql`UPDATE tables SET admission = 'OPEN' WHERE id = ${privateId}`),
      ),
    ).toContain('tables_private_admission_chk');
    expect(
      await rejectionMessage(
        handle.db.execute(sql`UPDATE tables SET visibility = 'PRIVATE' WHERE id = ${publicId}`),
      ),
    ).toContain('tables_private_admission_chk');
  });

  it('exige una admisión conocida y no le pone valor por omisión', async () => {
    expect(await rejectionMessage(insertTable('PUBLIC', 'ANYONE'))).toContain(
      'tables_admission_chk',
    );
    expect(
      await rejectionMessage(
        handle.db.execute(sql`
          INSERT INTO tables (id, owner_id, mode, ruleset_id, visibility)
          VALUES (${generateUuidV7()}, ${ownerId}, '1v1', ${rulesetId}, 'PUBLIC')
        `),
      ),
    ).toMatch(/admission/);
  });

  it('acepta pública OPEN, privada GRANT_REQUIRED y pública GRANT_REQUIRED', async () => {
    await insertTable('PUBLIC', 'OPEN');
    await insertTable('PRIVATE', 'GRANT_REQUIRED');
    await insertTable('PUBLIC', 'GRANT_REQUIRED');
  });
});

/**
 * La migración completa las filas que ya existían con el valor con el que la API las aprovisionó.
 * Necesita PostgreSQL real para migrar una base en dos pasos, como `api-sigterm.spec.ts`.
 */
describe.runIf(Boolean(process.env['DATABASE_URL']?.trim()))(
  'ISSUE-041: la migración de tables.admission sobre una base con mesas',
  () => {
    let handle: DatabaseConnectionHandle;
    let migrationsBefore: string;

    beforeAll(async () => {
      // Copia de las migraciones con el journal cortado justo antes de la de `admission`.
      migrationsBefore = mkdtempSync(path.join(tmpdir(), 'truco-admission-'));
      cpSync(DEFAULT_MIGRATIONS_FOLDER, migrationsBefore, { recursive: true });
      const journalPath = path.join(migrationsBefore, 'meta', '_journal.json');
      const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
        entries: Array<{ tag: string }>;
      };
      const cut = journal.entries.findIndex((entry) => entry.tag === ADMISSION_MIGRATION_TAG);
      expect(cut, 'la migración de admission está en el journal').toBeGreaterThan(0);
      writeFileSync(
        journalPath,
        JSON.stringify({ ...journal, entries: journal.entries.slice(0, cut) }),
      );

      handle = await createPostgresDatabase({
        databaseUrl: process.env['DATABASE_URL']!,
        isolatedDatabaseName: `truco_test_admission_${Date.now()}`,
        migrationsFolder: migrationsBefore,
      });
    });

    afterAll(async () => {
      await handle?.close();
      rmSync(migrationsBefore, { recursive: true, force: true });
    });

    it('las mesas privadas quedan GRANT_REQUIRED y las públicas OPEN', async () => {
      const ownerId = await insertOwner(handle);
      const rulesetId = await anyRulesetId(handle);
      const privateId = generateUuidV7();
      const publicId = generateUuidV7();
      await handle.db.execute(sql`
        INSERT INTO tables (id, owner_id, mode, ruleset_id, visibility)
        VALUES (${privateId}, ${ownerId}, '1v1', ${rulesetId}, 'PRIVATE'),
               (${publicId}, ${ownerId}, '1v1', ${rulesetId}, 'PUBLIC')
      `);

      await migrate(handle.db as unknown as NodePgDatabase, {
        migrationsFolder: DEFAULT_MIGRATIONS_FOLDER,
      });

      const rows = rowsOf<{ id: string; admission: string }>(
        await handle.db.execute(sql`SELECT id, admission FROM tables ORDER BY id`),
      );
      expect(new Map(rows.map((row) => [row.id, row.admission]))).toEqual(
        new Map([
          [privateId, 'GRANT_REQUIRED'],
          [publicId, 'OPEN'],
        ]),
      );
    });
  },
);
