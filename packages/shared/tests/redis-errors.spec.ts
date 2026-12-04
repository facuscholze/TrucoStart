import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import {
  API_METRIC_DEFINITIONS,
  createRedisErrorReporter,
  MetricsRegistry,
  REDIS_ERROR_LOG_INTERVAL_MS,
} from '../src/index.js';

function setup() {
  const lines: { fields: Record<string, unknown>; message: string }[] = [];
  const clock = { now: 1_000_000 };
  const reporter = createRedisErrorReporter({
    now: () => clock.now,
    logger: { warn: (fields, message) => void lines.push({ fields, message }) },
  });
  const client = new EventEmitter();
  reporter.attach('rate-limit', client);
  return { lines, clock, reporter, client };
}

function redisError(): Error {
  return Object.assign(new Error('AUTH s3cr3t persona@example.com'), {
    code: 'ECONNREFUSED',
    command: { name: 'set', args: ['persona@example.com'] },
  });
}

describe('errores de Redis', () => {
  it('registra sólo cliente, nombre y código: ni mensaje ni argumentos', () => {
    const { lines, client } = setup();
    client.emit('error', redisError());

    expect(lines).toEqual([
      {
        fields: { client: 'rate-limit', errorName: 'Error', errorCode: 'ECONNREFUSED' },
        message: 'redis_client_error',
      },
    ]);
    expect(JSON.stringify(lines)).not.toMatch(/s3cr3t|persona@/);
  });

  it('loguea como mucho una vez cada 30 s por cliente y cuenta todos', () => {
    const { lines, clock, reporter, client } = setup();
    const other = new EventEmitter();
    reporter.attach('presence', other);

    client.emit('error', redisError());
    clock.now += REDIS_ERROR_LOG_INTERVAL_MS - 1;
    client.emit('error', redisError());
    other.emit('error', redisError());
    clock.now += 1;
    client.emit('error', redisError());

    expect(lines.map((line) => line.fields['client'])).toEqual([
      'rate-limit',
      'presence',
      'rate-limit',
    ]);
    expect(reporter.counts()).toEqual([
      { client: 'rate-limit', kind: 'connection', total: 3 },
      { client: 'presence', kind: 'connection', total: 1 },
    ]);
  });

  it('cuenta una sola vez el mismo error reenviado por la cola', () => {
    const { reporter, client } = setup();
    const queue = new EventEmitter();
    reporter.attach('rate-limit', queue);
    const error = redisError();

    client.emit('error', error);
    queue.emit('error', error);

    expect(reporter.counts()).toEqual([{ client: 'rate-limit', kind: 'connection', total: 1 }]);
  });

  it('separa los errores de conexión de los demás errores del cliente (ISSUE-027)', () => {
    const { reporter, client } = setup();
    client.emit('error', redisError());
    client.emit('error', Object.assign(new Error('Connection is closed.'), {}));
    client.emit('error', new Error('Missing lock for job 3. moveToFinished'));

    expect(reporter.counts()).toEqual([
      { client: 'rate-limit', kind: 'connection', total: 2 },
      { client: 'rate-limit', kind: 'other', total: 1 },
    ]);
  });
});

describe('MetricsRegistry', () => {
  it('publica un contador fijado con set (valores copiados de otro proceso)', () => {
    const registry = new MetricsRegistry(API_METRIC_DEFINITIONS);
    registry.set('truco_ws_errors_total', 7);
    registry.set('truco_redis_errors_total', 2, { client: 'game-store', kind: 'connection' });

    expect(registry.render()).toContain('truco_ws_errors_total 7');
    expect(registry.render()).toContain(
      'truco_redis_errors_total{client="game-store",kind="connection"} 2',
    );
  });
});
