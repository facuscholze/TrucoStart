import pg from 'pg';
import { createPostgresDatabase, TEST_TEMPLATE_DB_ENV } from '../database.provider.js';

/**
 * Migra una sola vez una base plantilla para toda la corrida. Cada test copia la suya: migrar
 * desde cero costaba cerca de 1 s por test y, con todos los hilos, pasaba los 5 s (ISSUE-014).
 * Sin `DATABASE_URL` (PGlite) no hace nada.
 */
export default async function setup(): Promise<(() => Promise<void>) | void> {
  const databaseUrl = process.env['DATABASE_URL']?.trim();
  if (!databaseUrl) return;

  const name = `truco_tpl_${Date.now()}_${process.pid}`;
  // `createPostgresDatabase` borra la base al cerrar; acá sólo hay que soltar las conexiones,
  // porque Postgres no copia una plantilla con sesiones abiertas.
  const admin = new pg.Client({ connectionString: databaseUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();

  const templateUrl = new URL(databaseUrl);
  templateUrl.pathname = `/${name}`;
  const handle = await createPostgresDatabase({ databaseUrl: templateUrl.toString() });
  await handle.close();
  process.env[TEST_TEMPLATE_DB_ENV] = name;

  return async () => {
    const cleanup = new pg.Client({ connectionString: databaseUrl });
    await cleanup.connect();
    try {
      await cleanup.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } finally {
      await cleanup.end();
    }
  };
}
