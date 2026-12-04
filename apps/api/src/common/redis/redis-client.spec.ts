import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createRedisClient,
  createRedisQueue,
  createRedisWorker,
  redisErrors,
} from './redis-client.js';

/** El puerto 1 no tiene a nadie escuchando: la conexión se rechaza de verdad. */
const CLOSED = 'redis://127.0.0.1:1';

describe('fábrica de clientes de Redis de la API', () => {
  const closers: (() => unknown)[] = [];

  afterEach(async () => {
    for (const close of closers.splice(0)) await close();
  });

  it('con el puerto cerrado loguea y cuenta, sin errores sin manejar', async () => {
    const warn = vi.fn();
    redisErrors.setLogger({ warn });
    const client = createRedisClient('rate-limit', CLOSED, { maxRetriesPerRequest: 0 });
    closers.push(() => client.disconnect());

    await vi.waitFor(() =>
      expect(
        redisErrors.counts().find((count) => count.client === 'rate-limit')?.total,
      ).toBeGreaterThanOrEqual(2),
    );
    expect(redisErrors.counts()).toContainEqual(
      expect.objectContaining({ client: 'rate-limit', kind: 'connection' }),
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      { client: 'rate-limit', errorName: expect.any(String), errorCode: 'ECONNREFUSED' },
      'redis_client_error',
    );
  });

  it('las colas y los workers también tienen manejador de error', () => {
    const connection = createRedisClient('lifecycle-dlq', CLOSED, { maxRetriesPerRequest: null });
    const workerConnection = createRedisClient('lifecycle-worker', CLOSED, {
      maxRetriesPerRequest: null,
    });
    const queue = createRedisQueue('lifecycle-dlq', 'prueba', { connection });
    const worker = createRedisWorker('lifecycle-worker', 'prueba', async () => undefined, {
      connection: workerConnection,
      autorun: false,
    });
    closers.push(
      () => worker.close(true),
      () => queue.close(),
      () => connection.disconnect(),
      () => workerConnection.disconnect(),
    );

    for (const emitter of [connection, workerConnection, queue, worker]) {
      expect(emitter.listenerCount('error')).toBeGreaterThanOrEqual(1);
    }
  });
});
