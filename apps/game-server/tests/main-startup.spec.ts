import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const gameServerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = 'arranque-fallido-secreto-minimo-32-chars!';
const PASSWORD = 'clave-que-no-se-imprime';
const EXIT_DEADLINE_MS = 30_000;

async function closedPort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  server.close();
  await once(server, 'close');
  return port;
}

describe('arranque del game-server sin Redis (ISSUE-035)', () => {
  it('sale con error y lo dice por stderr en vez de atender sin store', async () => {
    const gameServer = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
      cwd: gameServerDir,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        GAME_SERVER_HOST: '127.0.0.1',
        GAME_SERVER_PORT: String(await closedPort()),
        CORS_ORIGINS: 'http://localhost:5173',
        DATABASE_URL: 'postgresql://truco:truco@127.0.0.1:5432/truco',
        REDIS_URL: `redis://:${PASSWORD}@127.0.0.1:${await closedPort()}`,
        SESSION_SECRET: SECRET,
        SEED_ENCRYPTION_KEY: SECRET,
        LOG_LEVEL: 'warn',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    gameServer.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    gameServer.stdout.resume();
    const closed = once(gameServer, 'close') as Promise<[number | null, NodeJS.Signals | null]>;
    const timer = setTimeout(() => gameServer.kill('SIGKILL'), EXIT_DEADLINE_MS);
    const [code, signal] = await closed;
    clearTimeout(timer);

    expect(signal).toBeNull();
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/Redis/);
    expect(stderr).toMatch(/ECONNREFUSED/);
    expect(stderr).not.toContain(PASSWORD);
    expect(stderr).not.toMatch(/rediss?:\/\//);
  }, 60_000);
});
