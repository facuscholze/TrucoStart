import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { signInternalRequestHeaders } from '@truco/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp, type CreateApiAppOptions } from '../../../bootstrap.js';
import {
  createAdaptiveTestDatabase,
  type DatabaseConnectionHandle,
} from '../../../db/database.provider.js';
import { signAccessSessionCookie } from '../../../modules/auth/security/token-crypto.js';
import { InMemoryRateLimitStore } from '../in-memory-rate-limit-store.js';
import type { RateLimitStore } from '../rate-limit-store.interface.js';

const SESSION_SECRET = 'secreto-de-sesion-para-el-limite-http-32!';
const INTERNAL_SECRET = 'secreto-interno-para-el-limite-http-32!!';
const WINDOW_MS = 60_000;
const IP_A = '203.0.113.10';
const IP_B = '203.0.113.20';
const ORIGIN = 'http://localhost:5173';

function sessionCookie(userId: string, secret = SESSION_SECRET): string {
  const token = signAccessSessionCookie(
    {
      userId,
      sessionId: randomUUID(),
      role: 'PLAYER',
      isGuest: false,
      exp: Date.now() + 3_600_000,
    },
    secret,
  );
  return `truco_access=${token}`;
}

describe('límite HTTP general (por IP y por cuenta)', () => {
  let dbHandle: DatabaseConnectionHandle;
  // Se cierran al final: cerrar una app cierra también la base compartida.
  const apps: NestFastifyApplication[] = [];
  let clockMs = Date.now();

  async function startApp(options: CreateApiAppOptions): Promise<NestFastifyApplication> {
    const created = await createApiApp({
      dbHandle,
      corsOrigins: [ORIGIN],
      authOptions: { runtimeConfig: { sessionSecret: SESSION_SECRET } },
      moderationOptions: { runtimeConfig: { internalSecret: INTERNAL_SECRET } },
      rateLimitOptions: { store: new InMemoryRateLimitStore(() => clockMs) },
      ...options,
    });
    await created.init();
    await created.getHttpAdapter().getInstance().ready();
    apps.push(created);
    return created;
  }

  function limits(maxPerAccount: number, maxPerIp: number): CreateApiAppOptions {
    return { httpRateLimit: { windowMs: WINDOW_MS, maxPerAccount, maxPerIp } };
  }

  async function get(
    target: NestFastifyApplication,
    url: string,
    opts: { ip?: string; headers?: Record<string, string> } = {},
  ) {
    return target.inject({
      method: 'GET',
      url,
      remoteAddress: opts.ip ?? IP_A,
      headers: opts.headers ?? {},
    });
  }

  async function statuses(
    target: NestFastifyApplication,
    count: number,
    url: string,
    opts: { ip?: string; headers?: Record<string, string> } = {},
  ): Promise<number[]> {
    const result: number[] = [];
    for (let i = 0; i < count; i += 1) {
      result.push((await get(target, url, opts)).statusCode);
    }
    return result;
  }

  beforeAll(async () => {
    dbHandle = await createAdaptiveTestDatabase();
  });

  afterAll(async () => {
    for (const target of apps) await target.close().catch(() => undefined);
    await dbHandle.close();
  });

  it('responde 429 con Retry-After al superar el tope de la IP', async () => {
    const target = await startApp(limits(100, 3));
    expect(await statuses(target, 3, '/v1/legal')).toEqual([200, 200, 200]);

    const blocked = await get(target, '/v1/legal');

    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(Number(blocked.headers['retry-after'])).toBeLessThanOrEqual(WINDOW_MS / 1000);
    expect(blocked.json()).toMatchObject({
      error: { code: 'RATE_LIMITED', details: { scope: 'ip' } },
    });
  });

  it('se reinicia al pasar la ventana', async () => {
    const target = await startApp(limits(100, 2));
    expect(await statuses(target, 3, '/v1/legal')).toEqual([200, 200, 429]);

    clockMs += WINDOW_MS + 1;

    expect((await get(target, '/v1/legal')).statusCode).toBe(200);
  });

  it('no afecta a otra IP', async () => {
    const target = await startApp(limits(100, 2));
    expect(await statuses(target, 3, '/v1/legal')).toEqual([200, 200, 429]);

    expect((await get(target, '/v1/legal', { ip: IP_B })).statusCode).toBe(200);
  });

  it('limita por cuenta aunque cambie de IP y no afecta a otra cuenta', async () => {
    const target = await startApp(limits(2, 100));
    const alice = { cookie: sessionCookie(randomUUID()) };
    const bob = { cookie: sessionCookie(randomUUID()) };
    expect(await statuses(target, 2, '/v1/legal', { headers: alice })).toEqual([200, 200]);

    const sameAccountOtherIp = await get(target, '/v1/legal', { ip: IP_B, headers: alice });
    expect(sameAccountOtherIp.statusCode).toBe(429);
    expect(sameAccountOtherIp.json()).toMatchObject({ error: { details: { scope: 'account' } } });

    expect((await get(target, '/v1/legal', { headers: bob })).statusCode).toBe(200);
  });

  it('una cookie falsificada no gasta la cuota de esa cuenta', async () => {
    const target = await startApp(limits(2, 100));
    const victimId = randomUUID();
    const forged = { cookie: sessionCookie(victimId, 'otro-secreto-cualquiera-de-32-chars!!') };
    await statuses(target, 5, '/v1/legal', { headers: forged });

    const victim = await get(target, '/v1/legal', {
      ip: IP_B,
      headers: { cookie: sessionCookie(victimId) },
    });

    expect(victim.statusCode).toBe(200);
  });

  it('exime /v1/health y /v1/ready', async () => {
    const target = await startApp(limits(1, 1));

    expect(await statuses(target, 4, '/v1/health')).toEqual([200, 200, 200, 200]);
    expect(await statuses(target, 4, '/v1/ready')).toEqual([200, 200, 200, 200]);
    // Y no gastaron cuota: el primer pedido normal todavía entra.
    expect((await get(target, '/v1/legal')).statusCode).toBe(200);
  });

  it('exime las RPC internas con firma válida, no las que no la tienen', async () => {
    const target = await startApp(limits(1, 1));
    const path = `/v1/internal/moderation/${randomUUID()}`;
    const signed = () =>
      signInternalRequestHeaders({
        method: 'GET',
        path,
        rawBody: '',
        secret: INTERNAL_SECRET,
      }) as unknown as Record<string, string>;

    // Si estas respondieran 429, el game-server dejaría jugar a un sancionado.
    for (let i = 0; i < 4; i += 1) {
      expect((await get(target, path, { headers: signed() })).statusCode).toBe(200);
    }
    expect(await statuses(target, 2, path)).toEqual([401, 429]);
  });

  it('cuenta también las rutas inexistentes', async () => {
    const target = await startApp(limits(100, 2));

    expect(await statuses(target, 3, '/v1/no-existe')).toEqual([404, 404, 429]);
  });

  it('ignora X-Forwarded-For salvo desde un proxy confiable (ADR-020)', async () => {
    const direct = await startApp(limits(100, 1));
    const spoof = (value: string) => ({ headers: { 'x-forwarded-for': value } });
    expect((await get(direct, '/v1/legal', spoof('198.51.100.1'))).statusCode).toBe(200);
    expect((await get(direct, '/v1/legal', spoof('198.51.100.2'))).statusCode).toBe(429);

    const proxied = await startApp({ ...limits(100, 1), trustProxyCidrs: [`${IP_A}/32`] });
    expect((await get(proxied, '/v1/legal', spoof('198.51.100.1'))).statusCode).toBe(200);
    expect((await get(proxied, '/v1/legal', spoof('198.51.100.2'))).statusCode).toBe(200);
    expect((await get(proxied, '/v1/legal', spoof('198.51.100.1'))).statusCode).toBe(429);
  });

  it('no cuenta los preflight y el 429 lleva cabeceras CORS', async () => {
    const target = await startApp(limits(100, 1));
    const preflight = () =>
      target.inject({
        method: 'OPTIONS',
        url: '/v1/legal',
        remoteAddress: IP_A,
        headers: { origin: ORIGIN, 'access-control-request-method': 'GET' },
      });
    expect((await preflight()).statusCode).toBe(204);
    expect((await preflight()).statusCode).toBe(204);
    expect((await get(target, '/v1/legal', { headers: { origin: ORIGIN } })).statusCode).toBe(200);

    const blocked = await get(target, '/v1/legal', { headers: { origin: ORIGIN } });

    expect(blocked.statusCode).toBe(429);
    // Sin esta cabecera el navegador ve un error de red en vez del 429.
    expect(blocked.headers['access-control-allow-origin']).toBe(ORIGIN);
  });

  it.each([
    ['falla', () => Promise.reject(new Error('redis caído'))],
    ['no responde', () => new Promise<never>(() => undefined)],
  ])('deja pasar el pedido si el store %s', async (_label, consumeWindow) => {
    const broken = new InMemoryRateLimitStore();
    broken.consumeWindow = consumeWindow as RateLimitStore['consumeWindow'];
    const target = await startApp({
      ...limits(1, 1),
      rateLimitOptions: { store: broken },
    });

    expect(await statuses(target, 2, '/v1/legal')).toEqual([200, 200]);
  });

  const redisUrl = process.env['REDIS_URL'];
  (redisUrl ? it : it.skip)(
    'comparte el contador entre dos instancias sobre Redis real y se reinicia',
    async () => {
      const keyPrefix = `truco:rl:test:http:${randomUUID().slice(0, 8)}:`;
      const options: CreateApiAppOptions = {
        httpRateLimit: { windowMs: 1_500, maxPerAccount: 100, maxPerIp: 2 },
        rateLimitOptions: { redisUrl: redisUrl!, keyPrefix },
      };
      const first = await startApp(options);
      const second = await startApp(options);
      expect((await get(first, '/v1/legal')).statusCode).toBe(200);
      expect((await get(second, '/v1/legal')).statusCode).toBe(200);
      expect((await get(first, '/v1/legal')).statusCode).toBe(429);
      expect((await get(second, '/v1/legal', { ip: IP_B })).statusCode).toBe(200);

      await new Promise((resolve) => setTimeout(resolve, 1_700));

      expect((await get(second, '/v1/legal')).statusCode).toBe(200);
    },
    20_000,
  );
});
