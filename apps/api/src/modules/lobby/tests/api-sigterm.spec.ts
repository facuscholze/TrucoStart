import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOBBY_WS_NAMESPACE } from '@truco/shared';
import { io as createSocketClient } from 'socket.io-client';
import { describe, expect, it, vi } from 'vitest';
import { createPostgresDatabase, TEST_TEMPLATE_DB_ENV } from '../../../db/database.provider.js';
import { buildCookieHeader, extractAuthCookies } from '../../auth/tests/test-cookie-jar.js';

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const SECRET = 'apagado-sigterm-secreto-minimo-32-chars!!';
/** `docker stop` espera 10 s antes de matar el proceso; la API no fija otro margen. */
const STOP_GRACE_MS = 10_000;

const databaseUrl = process.env['DATABASE_URL'];
const redisUrl = process.env['REDIS_URL'];
// Windows no tiene señales: `kill('SIGTERM')` termina el proceso sin pasar por el apagado.
const sigtermIt = databaseUrl && redisUrl && process.platform !== 'win32' ? it : it.skip;

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  server.close();
  return port;
}

describe('SIGTERM a la API con un socket del lobby conectado (ISSUE-027)', () => {
  sigtermIt(
    'el proceso termina dentro del margen de docker stop',
    async () => {
      const databaseName = `truco_test_sigterm_${Date.now()}`;
      const template = process.env[TEST_TEMPLATE_DB_ENV];
      const database = await createPostgresDatabase({
        databaseUrl: databaseUrl!,
        isolatedDatabaseName: databaseName,
        runMigrations: !template,
        ...(template ? { templateDatabaseName: template } : {}),
      });
      const apiDatabaseUrl = new URL(databaseUrl!);
      apiDatabaseUrl.pathname = `/${databaseName}`;

      const port = await freePort();
      const api = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
        cwd: apiDir,
        env: {
          ...process.env,
          NODE_ENV: 'test',
          API_HOST: '127.0.0.1',
          API_PORT: String(port),
          CORS_ORIGINS: 'http://localhost:5173',
          DATABASE_URL: apiDatabaseUrl.toString(),
          REDIS_URL: redisUrl,
          SESSION_SECRET: SECRET,
          SEED_ENCRYPTION_KEY: SECRET,
          LOG_LEVEL: 'warn',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      const collect = (chunk: Buffer) => (output += chunk.toString());
      api.stdout.on('data', collect);
      api.stderr.on('data', collect);
      const exited = once(api, 'close') as Promise<[number | null, NodeJS.Signals | null]>;

      try {
        const base = `http://127.0.0.1:${port}`;
        const diedEarly = exited.then(([code]) => {
          throw new Error(`la API salió con ${code} antes de responder\n${output}`);
        });
        // La API también sale al final del test: ese rechazo no es un error.
        diedEarly.catch(() => undefined);
        await Promise.race([
          vi.waitFor(async () => expect((await fetch(`${base}/v1/health`)).ok).toBe(true), {
            timeout: 60_000,
            interval: 250,
          }),
          diedEarly,
        ]);
        const guest = await fetch(`${base}/v1/auth/guest`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ deviceName: 'SIGTERM' }),
        });
        expect(guest.status).toBe(201);
        const socket = createSocketClient(`${base}${LOBBY_WS_NAMESPACE}`, {
          transports: ['websocket'],
          reconnection: false,
          extraHeaders: {
            cookie: buildCookieHeader(extractAuthCookies(guest.headers.getSetCookie()).map),
          },
        });
        await new Promise((resolve) => socket.once('connect', () => resolve(undefined)));

        const startedAt = Date.now();
        api.kill('SIGTERM');
        const [code, signal] = await Promise.race([
          exited,
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error(`no terminó en ${STOP_GRACE_MS} ms\n${output}`)),
              STOP_GRACE_MS,
            ),
          ),
        ]);
        socket.disconnect();

        expect(Date.now() - startedAt).toBeLessThan(STOP_GRACE_MS);
        // Nest cierra la app y vuelve a lanzar la señal: sale por SIGTERM, o con 0.
        expect([0, 'SIGTERM']).toContain(code ?? signal);
      } finally {
        if (api.exitCode === null && api.signalCode === null) api.kill('SIGKILL');
        await database.close();
      }
    },
    90_000,
  );
});
