const CREDENTIAL_BEARING_URL = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;
const MAX_CAUSES = 5;

function ownMessage(error: Error): string {
  // `AggregateError` de un `connect` con varias direcciones viene sin mensaje propio.
  if (!error.message && error instanceof AggregateError) {
    const first: unknown = error.errors[0];
    if (first instanceof Error) return first.message;
  }
  return error.message || error.name;
}

export function describeStartupErrorWithoutUrls(error: unknown): string {
  const messages: string[] = [];
  let current: unknown = error;
  while (current instanceof Error && messages.length < MAX_CAUSES) {
    messages.push(ownMessage(current));
    current = current.cause;
  }
  if (messages.length === 0) messages.push(String(error));
  return messages
    .join(': ')
    .replace(CREDENTIAL_BEARING_URL, '<url>')
    .replace(/\s*\n\s*/g, ' ');
}

export function exitOnStartupFailure(service: string, error: unknown): void {
  // process.exit no espera escrituras pendientes en stderr: https://nodejs.org/api/process.html#processexitcode
  process.stderr.write(
    `${service}: no pudo arrancar: ${describeStartupErrorWithoutUrls(error)}\n`,
    () => process.exit(1),
  );
}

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
