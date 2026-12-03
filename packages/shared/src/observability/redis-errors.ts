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

interface RedisErrorEmitter {
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export interface RedisErrorReporter {
  attach(client: string, emitter: RedisErrorEmitter): void;
  setLogger(logger: RedisErrorLogger): void;
  /** Errores acumulados por cliente desde que arrancó el proceso. */
  counts(): Record<string, number>;
}

export function createRedisErrorReporter(options: {
  readonly logger: RedisErrorLogger;
  readonly now?: () => number;
}): RedisErrorReporter {
  const now = options.now ?? Date.now;
  let logger = options.logger;
  const counts = new Map<string, number>();
  const lastLogAt = new Map<string, number>();
  // BullMQ reenvía a la cola el mismo objeto que emitió la conexión.
  const seen = new WeakSet<Error>();

  return {
    attach(client, emitter) {
      emitter.on('error', (error) => {
        if (seen.has(error)) return;
        seen.add(error);
        counts.set(client, (counts.get(client) ?? 0) + 1);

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
    counts: () => Object.fromEntries(counts),
  };
}
