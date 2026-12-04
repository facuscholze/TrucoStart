const URL_WITH_SCHEME = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;
const MAX_CAUSES = 5;

function ownMessage(error: Error): string {
  // `AggregateError` de un `connect` con varias direcciones viene sin mensaje propio.
  if (!error.message && error instanceof AggregateError) {
    const first: unknown = error.errors[0];
    if (first instanceof Error) return first.message;
  }
  return error.message || error.name;
}

/** Causa de un arranque fallido, con su cadena de `cause` y sin URLs: llevan usuario y clave. */
export function describeStartupError(error: unknown): string {
  const messages: string[] = [];
  let current: unknown = error;
  while (current instanceof Error && messages.length < MAX_CAUSES) {
    messages.push(ownMessage(current));
    current = current.cause;
  }
  if (messages.length === 0) messages.push(String(error));
  return messages
    .join(': ')
    .replace(URL_WITH_SCHEME, '<url>')
    .replace(/\s*\n\s*/g, ' ');
}

/** Escribe la causa por stderr y sale con 1 cuando terminó de escribirla. */
export function exitOnStartupFailure(service: string, error: unknown): void {
  process.stderr.write(`${service}: no pudo arrancar: ${describeStartupError(error)}\n`, () =>
    process.exit(1),
  );
}

/**
 * Opciones de ioredis para probar Redis una sola vez al arrancar: un cliente común reintenta para
 * siempre, y el proceso quedaba colgado o atendía sin su store.
 */
export const REDIS_STARTUP_PROBE_OPTIONS = {
  lazyConnect: true,
  connectTimeout: 5_000,
  maxRetriesPerRequest: 0,
  retryStrategy: (): null => null,
} as const;

interface RedisProbeClient {
  connect(): Promise<unknown>;
  ping(): Promise<unknown>;
  disconnect(): void;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export async function probeRedisAtStartup(client: RedisProbeClient): Promise<void> {
  // `connect()` rechaza con un genérico "Connection is closed."; la causa llega por `error`.
  let lastError: Error | undefined;
  client.on('error', (error) => (lastError = error));
  try {
    await client.connect();
    await client.ping();
  } catch (error) {
    throw new Error('Redis no responde', { cause: lastError ?? error });
  } finally {
    client.disconnect();
  }
}
