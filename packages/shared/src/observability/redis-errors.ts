/**
 * Manejo común de los errores de conexión de Redis (ioredis y BullMQ).
 *
 * El log lleva sólo cliente, nombre y código: el mensaje y los argumentos del comando
 * pueden traer datos personales o credenciales.
 */

/** Como mucho una línea por cliente en esta ventana; el contador suma todos los errores. */
export const REDIS_ERROR_LOG_INTERVAL_MS = 30_000;

export interface RedisErrorLogger {
  warn(fields: Record<string, unknown>, message: string): void;
}

/**
 * `connection`: la red o el servidor de Redis. `other`: el resto, como los bloqueos de jobs que
 * pierde un worker de BullMQ, que se reintentan sin que Redis esté caído (ISSUE-027).
 */
export type RedisErrorKind = 'connection' | 'other';

export interface RedisErrorCount {
  readonly client: string;
  readonly kind: RedisErrorKind;
  readonly total: number;
}

const CONNECTION_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

function redisErrorKind(error: Error): RedisErrorKind {
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && CONNECTION_ERROR_CODES.has(code)) return 'connection';
  // Los dos errores propios de ioredis cuando no hay conexión.
  if (error.name === 'MaxRetriesPerRequestError' || error.message === 'Connection is closed.') {
    return 'connection';
  }
  return 'other';
}

interface RedisErrorEmitter {
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export interface RedisErrorReporter {
  attach(client: string, emitter: RedisErrorEmitter): void;
  setLogger(logger: RedisErrorLogger): void;
  /** Errores acumulados por cliente y tipo desde que arrancó el proceso. */
  counts(): RedisErrorCount[];
}

export function createRedisErrorReporter(options: {
  readonly logger: RedisErrorLogger;
  readonly now?: () => number;
}): RedisErrorReporter {
  const now = options.now ?? Date.now;
  let logger = options.logger;
  const counts = new Map<string, RedisErrorCount>();
  const lastLogAt = new Map<string, number>();
  // BullMQ reenvía a la cola el mismo objeto que emitió la conexión.
  const seen = new WeakSet<Error>();

  return {
    attach(client, emitter) {
      emitter.on('error', (error) => {
        if (seen.has(error)) return;
        seen.add(error);
        const kind = redisErrorKind(error);
        const key = `${client}:${kind}`;
        counts.set(key, { client, kind, total: (counts.get(key)?.total ?? 0) + 1 });

        const at = now();
        const previous = lastLogAt.get(client);
        if (previous !== undefined && at - previous < REDIS_ERROR_LOG_INTERVAL_MS) return;
        lastLogAt.set(client, at);
        logger.warn(
          { client, errorName: error.name, errorCode: (error as { code?: string }).code ?? null },
          'redis_client_error',
        );
      });
    },
    setLogger(next) {
      logger = next;
      lastLogAt.clear();
    },
    counts: () => [...counts.values()],
  };
}
