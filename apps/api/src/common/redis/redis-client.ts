/**
 * Único lugar de la API que construye clientes de Redis, colas y workers: todos salen
 * con `on('error')` (ISSUE-023). Lo vigila `redis-client-factory.spec.ts` en `@truco/shared`.
 */
import {
  createRedisErrorReporter,
  probeRedisAtStartup,
  REDIS_STARTUP_PROBE_OPTIONS,
} from '@truco/shared';
import { Queue, Worker, type Processor, type QueueOptions, type WorkerOptions } from 'bullmq';
import { Redis, type RedisOptions } from 'ioredis';

export type ApiRedisClientName =
  | 'internal-nonce'
  | 'rate-limit'
  | 'matchmaking'
  | 'leaderboard'
  | 'presence'
  | 'lifecycle-worker'
  | 'lifecycle-dlq';

export const redisErrors = createRedisErrorReporter({
  // Hasta que `main.ts` conecte pino, la línea sale por stderr.
  logger: { warn: (fields, message) => console.warn(JSON.stringify({ ...fields, msg: message })) },
});

export function createRedisClient(
  name: ApiRedisClientName,
  url: string,
  options: RedisOptions,
): Redis {
  const client = new Redis(url, options);
  redisErrors.attach(name, client);
  return client;
}

export function createRedisQueue(
  name: ApiRedisClientName,
  queueName: string,
  options: QueueOptions,
): Queue {
  const queue = new Queue(queueName, options);
  redisErrors.attach(name, queue);
  return queue;
}

export function createRedisWorker(
  name: ApiRedisClientName,
  queueName: string,
  processor: Processor,
  options: WorkerOptions,
): Worker {
  const worker = new Worker(queueName, processor, options);
  redisErrors.attach(name, worker);
  return worker;
}

export function assertRedisReachable(url: string): Promise<void> {
  return probeRedisAtStartup(new Redis(url, REDIS_STARTUP_PROBE_OPTIONS));
}
