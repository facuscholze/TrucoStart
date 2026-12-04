/**
 * Único lugar del game-server que construye clientes de Redis y colas: todos salen
 * con `on('error')` (ISSUE-023). Lo vigila `redis-client-factory.spec.ts` en `@truco/shared`.
 */
import { createRedisErrorReporter } from '@truco/shared';
import { Queue, type QueueOptions } from 'bullmq';
import { Redis, type RedisOptions } from 'ioredis';

export type GameRedisClientName = 'game-store' | 'lifecycle-publisher';

export const redisErrors = createRedisErrorReporter({
  // Hasta que `main.ts` conecte pino, la línea sale por stderr.
  logger: { warn: (fields, message) => console.warn(JSON.stringify({ ...fields, msg: message })) },
});

export function createRedisClient(
  name: GameRedisClientName,
  url: string,
  options: RedisOptions,
): Redis {
  const client = new Redis(url, options);
  redisErrors.attach(name, client);
  return client;
}

export function createRedisQueue(
  name: GameRedisClientName,
  queueName: string,
  options: QueueOptions,
): Queue {
  const queue = new Queue(queueName, options);
  redisErrors.attach(name, queue);
  return queue;
}
