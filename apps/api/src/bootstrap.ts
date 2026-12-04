import 'reflect-metadata';
import fastifyCookie from '@fastify/cookie';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  API_V1_PREFIX,
  apiSecurityHeaders,
  buildRequestLogFields,
  CORRELATION_ID_HEADER,
  createCorrelationId,
  DEFAULT_INTERNAL_RPC_MAX_SKEW_MS,
  ACCESS_COOKIE_NAME,
  ipInCidr,
  MetricsRegistry,
  parseCidr,
  pickCorrelationId,
  verifyInternalRpcSignatureAndWindow,
} from '@truco/shared';
import type { FastifyRequest } from 'fastify';
import { AppModule, type CreateAppModuleOptions } from './app.module.js';
import { ApiExceptionFilter } from './common/api-exception.filter.js';
import {
  buildHttpRateLimitConfig,
  type HttpRateLimitConfig,
  registerHttpRateLimit,
} from './common/rate-limit/http-rate-limit.js';
import {
  RATE_LIMIT_STORE,
  type RateLimitStore,
} from './common/rate-limit/rate-limit-store.interface.js';
import { AUTH_RUNTIME_CONFIG, type AuthRuntimeConfig } from './modules/auth/auth.config.js';
import { verifyAccessSessionCookie } from './modules/auth/security/token-crypto.js';
import {
  MODERATION_RUNTIME_CONFIG,
  type ModerationRuntimeConfig,
} from './modules/moderation/moderation.service.js';
import type {
  ApiLoggerLike,
  ObservabilityModuleOptions,
} from './modules/observability/observability.module.js';

export interface CreateApiAppOptions extends CreateAppModuleOptions {
  /**
   * CIDRs de proxies confiables (ADR-020). Fastify sólo confiará en
   * x-forwarded-for cuando la conexión venga de una IP en esta lista. Si está
   * vacío no se confía en ninguna cabecera, incluso si la app está detrás de
   * un proxy.
   */
  readonly trustProxyCidrs?: readonly string[];
  readonly corsOrigins?: string[];
  /** Límite HTTP general; lo que falte sale del entorno (ADR-038). */
  readonly httpRateLimit?: Partial<HttpRateLimitConfig>;
  /** Logger estructurado (pino). Sin logger no se emiten líneas de request. */
  readonly logger?: ApiLoggerLike;
  /** Registro de métricas compartido con `/v1/metrics`. */
  readonly metricsRegistry?: MetricsRegistry;
  readonly observability?: Omit<ObservabilityModuleOptions, 'logger' | 'registry'>;
}

/**
 * Etiqueta de ruta con cardinalidad acotada: sin query string, sin prefijo `/v1` y con
 * ids reemplazados por `:id` para que un atacante no infle las series de Prometheus.
 */
function routeLabel(url: string | undefined): string {
  const path = (url ?? '/').split('?')[0] ?? '/';
  const withoutPrefix = path.startsWith(API_V1_PREFIX) ? path.slice(API_V1_PREFIX.length) : path;
  const normalized = (withoutPrefix || '/')
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:id')
    .replace(/\/\d{4,}/g, '/:n');
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

export async function createApiApp(
  options: CreateApiAppOptions = {},
): Promise<NestFastifyApplication> {
  // Un único registro compartido entre el módulo (`/v1/metrics`) y los hooks de Fastify.
  const registry = options.metricsRegistry ?? new MetricsRegistry();

  const trustedProxyCidrs = (options.trustProxyCidrs ?? [])
    .map((c) => parseCidr(c))
    .filter((c): c is NonNullable<ReturnType<typeof parseCidr>> => c !== null);
  // Función de confianza por CIDR: sólo se fía de x-forwarded-for cuando la
  // IP remota pertenece a un rango confiable (ADR-020).
  const trustProxyFn = (ip: string): boolean =>
    trustedProxyCidrs.length > 0 && trustedProxyCidrs.some((c) => ipInCidr(ip, c));

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register({
      ...options,
      observabilityOptions: {
        ...options.observability,
        ...(options.logger ? { logger: options.logger } : {}),
        registry,
      },
    }),
    new FastifyAdapter({
      logger: false,
      trustProxy: trustedProxyCidrs.length > 0 ? trustProxyFn : false,
    }),
    // Sin `abortOnError: false`, Nest sale con 1 sin pasar el error a `main.ts`, y sin logger
    // tampoco lo escribe (ISSUE-035).
    { logger: false, abortOnError: false },
  );

  // Fastify plugin registration para parseo/serialización de cookies HttpOnly
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await app.register(fastifyCookie as any);

  if (options.corsOrigins && options.corsOrigins.length > 0) {
    app.enableCors({
      origin: options.corsOrigins,
      credentials: true,
    });
  }

  app.useGlobalFilters(new ApiExceptionFilter());
  app.setGlobalPrefix(API_V1_PREFIX);
  app.enableShutdownHooks();

  registerObservabilityHooks(app, { ...options, metricsRegistry: registry });
  registerGeneralRateLimit(app, options);
  return app;
}

const RATE_LIMIT_EXEMPT_PATHS = new Set([`${API_V1_PREFIX}/health`, `${API_V1_PREFIX}/ready`]);
const INTERNAL_PREFIX = `${API_V1_PREFIX}/internal/`;

/**
 * RPC interna con firma y reloj válidos. No consume el nonce: eso lo sigue haciendo el
 * controlador, que es quien rechaza un replay.
 */
function isSignedInternalRequest(
  request: FastifyRequest,
  path: string,
  config: ModerationRuntimeConfig,
): boolean {
  if (!path.startsWith(INTERNAL_PREFIX)) return false;
  const header = (name: string): string => {
    const value = request.headers[name];
    return typeof value === 'string' ? value : '';
  };
  return verifyInternalRpcSignatureAndWindow({
    method: request.method,
    path,
    timestampHeader: header('x-internal-timestamp'),
    nonceHeader: header('x-internal-nonce'),
    signatureHeader: header('x-internal-signature'),
    rawBody: '',
    secret: config.internalSecret,
    nowMs: config.nowFn(),
    maxSkewMs: DEFAULT_INTERNAL_RPC_MAX_SKEW_MS,
  }).valid;
}

function registerGeneralRateLimit(app: NestFastifyApplication, options: CreateApiAppOptions): void {
  const auth = app.get<AuthRuntimeConfig>(AUTH_RUNTIME_CONFIG, { strict: false });
  const moderation = app.get<ModerationRuntimeConfig>(MODERATION_RUNTIME_CONFIG, {
    strict: false,
  });

  registerHttpRateLimit(app.getHttpAdapter().getInstance(), {
    store: app.get<RateLimitStore>(RATE_LIMIT_STORE, { strict: false }),
    config: buildHttpRateLimitConfig(options.httpRateLimit),
    identifyAccount: (request) =>
      verifyAccessSessionCookie(
        request.cookies?.[ACCESS_COOKIE_NAME],
        auth.sessionSecret,
        auth.nowFn(),
      )?.userId ?? null,
    isExempt: (request) => {
      const path = (request.url ?? '').split('?')[0] ?? '';
      return (
        RATE_LIMIT_EXEMPT_PATHS.has(path) || isSignedInternalRequest(request, path, moderation)
      );
    },
    onStoreError: (error) =>
      options.logger?.error(
        { service: 'api', errorName: error.name },
        'rate_limit_store_unavailable',
      ),
  });
}

function registerObservabilityHooks(
  app: NestFastifyApplication,
  options: CreateApiAppOptions,
): void {
  const registry = options.metricsRegistry ?? new MetricsRegistry();
  const logger = options.logger;
  const securityHeaders = apiSecurityHeaders({
    production: process.env['NODE_ENV'] === 'production',
  });

  const fastify = app.getHttpAdapter().getInstance();
  const startedAt = new WeakMap<object, number>();

  fastify.addHook('onRequest', async (request, reply) => {
    const correlationId = pickCorrelationId(request.headers[CORRELATION_ID_HEADER], () =>
      createCorrelationId(),
    );
    (request as unknown as { correlationId: string }).correlationId = correlationId;
    startedAt.set(request as unknown as object, Date.now());
    void reply.header(CORRELATION_ID_HEADER, correlationId);
  });

  fastify.addHook('onSend', async (_request, reply, payload) => {
    for (const [name, value] of Object.entries(securityHeaders)) {
      void reply.header(name, value);
    }
    return payload;
  });

  fastify.addHook('onResponse', async (request, reply) => {
    const requestCast = request as unknown as {
      correlationId?: string;
      routeOptions?: { url?: string };
    };
    const route = routeLabel(requestCast.routeOptions?.url ?? request.url);
    const status = String(reply.statusCode);
    const durationMs = Date.now() - (startedAt.get(request as unknown as object) ?? Date.now());

    registry.increment('truco_http_requests_total', {
      method: request.method,
      route,
      status,
    });
    registry.observe('truco_http_request_duration_seconds', Math.max(durationMs, 0) / 1000, {
      method: request.method,
      route,
    });

    logger?.info(
      buildRequestLogFields({
        service: 'api',
        correlationId: requestCast.correlationId ?? 'sin-correlacion',
        method: request.method,
        // Sólo el patrón de ruta: evita ids reales y query strings en las métricas.
        path: route,
        status: reply.statusCode,
        durationMs,
      }),
      'http_request',
    );
  });

  fastify.addHook('onError', async (request, reply, error) => {
    const requestCast = request as unknown as {
      correlationId?: string;
      routeOptions?: { url?: string };
    };
    const route = routeLabel(requestCast.routeOptions?.url ?? request.url);
    const status = String(reply.statusCode >= 400 ? reply.statusCode : 500);
    registry.increment('truco_http_errors_total', { error_code: error.code ?? 'UNKNOWN' });
    registry.increment('truco_http_requests_total', {
      method: request.method,
      route,
      status,
    });
    logger?.error(
      {
        service: 'api',
        correlationId: requestCast.correlationId ?? 'sin-correlacion',
        method: request.method,
        path: route,
        status: reply.statusCode,
        errorCode: error.code ?? 'UNKNOWN',
        // Sólo el nombre del error: el mensaje puede arrastrar datos del request.
        errorName: error.name,
      },
      'http_error',
    );
  });
}
