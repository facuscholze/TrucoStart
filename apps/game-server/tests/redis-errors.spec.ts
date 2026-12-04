import type { RedisErrorCount } from '@truco/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRedisClient, createRedisQueue, redisErrors } from '../src/redis-client.js';
import { createGameServer, type GameServerInstance } from '../src/server.js';

const SECRET = 'secreto-errores-redis-minimo-32-chars!!!!';
/** El puerto 1 no tiene a nadie escuchando: la conexión se rechaza de verdad. */
const CLOSED = 'redis://127.0.0.1:1';

function gameStoreErrors(counts: readonly RedisErrorCount[]): number {
  return (
    counts.find((count) => count.client === 'game-store' && count.kind === 'connection')?.total ?? 0
  );
}

describe('errores de Redis del game-server', () => {
  let server: GameServerInstance | null = null;
  const closers: (() => unknown)[] = [];

  afterEach(async () => {
    for (const close of closers.splice(0)) await close();
    await server?.close();
    server = null;
  });

  it('con el puerto cerrado loguea, cuenta y lo publica en /internal/metrics', async () => {
    const warn = vi.fn();
    redisErrors.setLogger({ warn });
    const client = createRedisClient('game-store', CLOSED, { maxRetriesPerRequest: 0 });
    closers.push(() => client.disconnect());

    await vi.waitFor(() => expect(gameStoreErrors(redisErrors.counts())).toBeGreaterThanOrEqual(2));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      { client: 'game-store', errorName: expect.any(String), errorCode: 'ECONNREFUSED' },
      'redis_client_error',
    );

    server = createGameServer({
      sessionSecret: SECRET,
      internalSecret: SECRET,
      seedEncryptionKey: SECRET,
      allowAdHocRooms: false,
      idleSweepIntervalMs: 0,
    });
    const port = await server.listen(0, '127.0.0.1');
    const response = await fetch(`http://127.0.0.1:${port}/internal/metrics`, {
      headers: { authorization: `Bearer ${SECRET}` },
    });
    const snapshot = (await response.json()) as { redisErrors: RedisErrorCount[] };
    expect(gameStoreErrors(snapshot.redisErrors)).toBeGreaterThanOrEqual(2);
  });

  it('la cola de publicación también tiene manejador de error', () => {
    const connection = createRedisClient('lifecycle-publisher', CLOSED, {
      maxRetriesPerRequest: null,
    });
    const queue = createRedisQueue('lifecycle-publisher', 'prueba', { connection });
    closers.push(
      () => queue.close(),
      () => connection.disconnect(),
    );

    expect(connection.listenerCount('error')).toBeGreaterThanOrEqual(1);
    expect(queue.listenerCount('error')).toBeGreaterThanOrEqual(1);
  });
});
