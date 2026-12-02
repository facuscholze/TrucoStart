import { createApiErrorResponse } from '@truco/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { RateLimitConsumeResult, RateLimitStore } from './rate-limit-store.interface.js';

export interface HttpRateLimitConfig {
  readonly windowMs: number;
  /** Tope por cuenta autenticada. */
  readonly maxPerAccount: number;
  /** Tope por IP. Más alto: varias personas pueden compartir una (CGNAT, un aula). */
  readonly maxPerIp: number;
}

export const HTTP_RATE_LIMIT_DEFAULTS: HttpRateLimitConfig = {
  windowMs: 60_000,
  maxPerAccount: 120,
  maxPerIp: 600,
};

/** Si el store no contesta en este plazo, el pedido pasa. */
const STORE_TIMEOUT_MS = 500;

export interface HttpRateLimitDependencies {
  readonly store: RateLimitStore;
  readonly config: HttpRateLimitConfig;
  /** `userId` de una sesión con firma válida; `null` si el pedido es anónimo. */
  readonly identifyAccount: (request: FastifyRequest) => string | null;
  readonly isExempt: (request: FastifyRequest) => boolean;
  readonly onStoreError: (error: Error) => void;
}

function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export function buildHttpRateLimitConfig(
  overrides: Partial<HttpRateLimitConfig> = {},
  env: NodeJS.ProcessEnv = process.env,
): HttpRateLimitConfig {
  return {
    windowMs:
      overrides.windowMs ??
      positiveInt(env['RATE_LIMIT_HTTP_WINDOW_MS'], HTTP_RATE_LIMIT_DEFAULTS.windowMs),
    maxPerAccount:
      overrides.maxPerAccount ??
      positiveInt(env['RATE_LIMIT_HTTP_MAX'], HTTP_RATE_LIMIT_DEFAULTS.maxPerAccount),
    maxPerIp:
      overrides.maxPerIp ??
      positiveInt(env['RATE_LIMIT_HTTP_IP_MAX'], HTTP_RATE_LIMIT_DEFAULTS.maxPerIp),
  };
}

async function consumeWithTimeout(
  deps: HttpRateLimitDependencies,
  key: string,
  limit: number,
): Promise<RateLimitConsumeResult | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      deps.store.consumeWindow(key, limit, deps.config.windowMs),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('El store de rate limit no respondió a tiempo')),
          STORE_TIMEOUT_MS,
        );
      }),
    ]);
  } catch (error) {
    // Se deja pasar: una caída de Redis no debe tirar la API. El login conserva sus límites.
    deps.onStoreError(error as Error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Límite general de la API (ADR-038). Corre en `preParsing`: después de las cookies y de CORS
 * (el 429 sale con sus cabeceras) y antes de leer el cuerpo o tocar la base.
 *
 * `request.ip` ya respeta los proxies confiables de ADR-020.
 */
export function registerHttpRateLimit(
  fastify: FastifyInstance,
  deps: HttpRateLimitDependencies,
): void {
  fastify.addHook('preParsing', async (request, reply) => {
    if (request.method === 'OPTIONS' || deps.isExempt(request)) return;

    const buckets = [{ scope: 'ip', key: `http:ip:${request.ip}`, limit: deps.config.maxPerIp }];
    const userId = deps.identifyAccount(request);
    if (userId) {
      buckets.push({
        scope: 'account',
        key: `http:acct:${userId}`,
        limit: deps.config.maxPerAccount,
      });
    }

    for (const bucket of buckets) {
      const result = await consumeWithTimeout(deps, bucket.key, bucket.limit);
      if (!result || result.allowed) continue;
      await reply
        .header('Retry-After', String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))))
        .status(429)
        .send(
          createApiErrorResponse(
            'RATE_LIMITED',
            'Demasiadas solicitudes. Intentá nuevamente en unos instantes.',
            { scope: bucket.scope, retryAfterMs: result.retryAfterMs },
          ),
        );
      return reply;
    }
  });
}
