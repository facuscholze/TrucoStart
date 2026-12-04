import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = 'arranque-fallido-secreto-minimo-32-chars!';
const PASSWORD = 'clave-que-no-se-imprime';
const EXIT_DEADLINE_MS = 30_000;

const databaseUrl = process.env['DATABASE_URL'];
const redisUrl = process.env['REDIS_URL'];
const withServices = databaseUrl && redisUrl ? it : it.skip;

async function closedPort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  server.close();
  await once(server, 'close');
  return port;
}

function withCredentials(url: string, pathname?: string): string {
  const parsed = new URL(url);
  parsed.username = parsed.username || 'truco';
  parsed.password = PASSWORD;
  if (pathname) parsed.pathname = pathname;
  return parsed.toString();
}

async function startApi(env: Record<string, string>) {
  const api = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: apiDir,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      API_HOST: '127.0.0.1',
      API_PORT: String(await closedPort()),
      CORS_ORIGINS: 'http://localhost:5173',
      SESSION_SECRET: SECRET,
      SEED_ENCRYPTION_KEY: SECRET,
      LOG_LEVEL: 'warn',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  api.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  api.stdout.resume();
  const closed = once(api, 'close') as Promise<[number | null, NodeJS.Signals | null]>;
  const timer = setTimeout(() => api.kill('SIGKILL'), EXIT_DEADLINE_MS);
  const [code, signal] = await closed;
  clearTimeout(timer);
  return { code, signal, stderr };
}

describe('arranque de la API sin sus servicios (ISSUE-035)', () => {
  withServices(
    'sin PostgreSQL alcanzable sale con error y lo dice por stderr',
    async () => {
      const port = await closedPort();
      const result = await startApi({
        DATABASE_URL: `postgresql://truco:${PASSWORD}@127.0.0.1:${port}/truco`,
        REDIS_URL: redisUrl!,
      });

      expect(result.signal).toBeNull();
      expect(result.code).not.toBe(0);
      expect(result.stderr).toMatch(/PostgreSQL/);
      expect(result.stderr).toMatch(/ECONNREFUSED/);
      expect(result.stderr).not.toContain(PASSWORD);
      expect(result.stderr).not.toMatch(/postgres(ql)?:\/\//);
    },
    60_000,
  );

  withServices(
    'con una base que no existe sale con error y nombra la base',
    async () => {
      const result = await startApi({
        DATABASE_URL: withCredentials(databaseUrl!, '/truco_base_inexistente'),
        REDIS_URL: redisUrl!,
      });

      expect(result.signal).toBeNull();
      expect(result.code).not.toBe(0);
      expect(result.stderr).toMatch(/PostgreSQL/);
      expect(result.stderr).toContain('truco_base_inexistente');
      expect(result.stderr).not.toContain(PASSWORD);
      expect(result.stderr).not.toMatch(/postgres(ql)?:\/\//);
    },
    60_000,
  );

  withServices(
    'sin Redis alcanzable sale con error en vez de quedar colgada',
    async () => {
      const port = await closedPort();
      const result = await startApi({
        DATABASE_URL: databaseUrl!,
        REDIS_URL: `redis://:${PASSWORD}@127.0.0.1:${port}`,
      });

      expect(result.signal).toBeNull();
      expect(result.code).not.toBe(0);
      expect(result.stderr).toMatch(/Redis/);
      expect(result.stderr).toMatch(/ECONNREFUSED/);
      expect(result.stderr).not.toContain(PASSWORD);
      expect(result.stderr).not.toMatch(/rediss?:\/\//);
    },
    60_000,
  );
});
