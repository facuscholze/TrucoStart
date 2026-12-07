import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it, type MockInstance, vi } from 'vitest';
import { createApiApp } from '../../../bootstrap.js';
import { TEST_LEGAL_ACCEPTANCE } from '../../../common/testing/legal-acceptance.fixture.js';
import {
  createAdaptiveTestDatabase,
  type DatabaseConnectionHandle,
} from '../../../db/database.provider.js';
import { buildCookieHeader, extractAuthCookies } from '../../auth/tests/test-cookie-jar.js';
import { LobbyRepository } from '../lobby.repository.js';

const SECRET = 'issue-041-seat-ticket-rate-limit-secret!!';
/** Cupo por cuenta del grupo `auth:ws-ticket` en este test. */
const TICKETS_PER_ACCOUNT = 3;

/** Espía cada método del repositorio del lobby: ninguno puede correr si el pedido ya excedió el cupo. */
function spyOnLobbyRepository(repository: LobbyRepository): Map<string, MockInstance> {
  const methods = repository as unknown as Record<string, (...args: unknown[]) => unknown>;
  const prototype = Object.getPrototypeOf(repository) as Record<string, unknown>;
  return new Map(
    Object.getOwnPropertyNames(prototype)
      .filter((name) => name !== 'constructor' && typeof prototype[name] === 'function')
      .map((name) => [name, vi.spyOn(methods, name)]),
  );
}

describe('ISSUE-041: seat-ticket cobra el límite de pedidos antes de leer la mesa', () => {
  let dbHandle: DatabaseConnectionHandle;
  let apiApp: NestFastifyApplication;

  beforeAll(async () => {
    dbHandle = await createAdaptiveTestDatabase();
    apiApp = await createApiApp({
      dbHandle,
      authOptions: {
        runtimeConfig: { sessionSecret: SECRET },
        rateLimitConfig: {
          windowMs: 60_000,
          maxPerIp: 1_000,
          maxPerAccount: TICKETS_PER_ACCOUNT,
        },
      },
      lobbyOptions: {
        runtimeConfig: { sessionSecret: SECRET, internalSecret: SECRET, cleanupIntervalMs: 0 },
      },
    });
    await apiApp.init();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await apiApp.close();
    await dbHandle.close();
  });

  async function register(label: string): Promise<string> {
    const suffix = randomUUID().slice(0, 6);
    const response = await apiApp.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: {
        email: `${label}.${suffix}@truco.ar`,
        password: 'ClaveLimite12345',
        nickname: `${label}${suffix}`.slice(0, 20),
        legal: TEST_LEGAL_ACCEPTANCE,
      },
    });
    expect(response.statusCode, response.body).toBe(201);
    return buildCookieHeader(extractAuthCookies(response.headers['set-cookie']).map);
  }

  function requestSeatTicket(cookie: string, tableId: string) {
    return apiApp.inject({
      method: 'POST',
      url: `/v1/tables/${tableId}/seat-ticket`,
      headers: { cookie },
    });
  }

  it('los 404 consumen cupo y el pedido que lo excede responde 429 sin consultar la base', async () => {
    const cookie = await register('limite');
    for (let attempt = 1; attempt <= TICKETS_PER_ACCOUNT; attempt++) {
      const denied = await requestSeatTicket(cookie, randomUUID());
      expect(denied.statusCode, `pedido ${attempt}`).toBe(404);
    }

    const spies = spyOnLobbyRepository(apiApp.get(LobbyRepository));
    try {
      const limited = await requestSeatTicket(cookie, randomUUID());
      expect(limited.statusCode, limited.body).toBe(429);
      expect(limited.json<{ error: { code: string } }>().error.code).toBe('RATE_LIMITED');
      const called = [...spies]
        .filter(([, spy]) => spy.mock.calls.length > 0)
        .map(([name]) => name);
      expect(spies.size).toBeGreaterThan(0);
      expect(called, 'métodos del repositorio llamados con el cupo agotado').toEqual([]);
    } finally {
      for (const spy of spies.values()) spy.mockRestore();
    }
  });

  it('un ticket con permiso cuesta un solo pedido del cupo', async () => {
    const cookie = await register('sentado');
    const created = await apiApp.inject({
      method: 'POST',
      url: '/v1/tables',
      headers: { cookie },
      payload: { mode: '1v1', visibility: 'PRIVATE' },
    });
    expect(created.statusCode, created.body).toBe(201);
    const tableId = created.json<{ roomId: string }>().roomId;

    for (let attempt = 1; attempt <= TICKETS_PER_ACCOUNT; attempt++) {
      const granted = await requestSeatTicket(cookie, tableId);
      expect(granted.statusCode, `pedido ${attempt}: ${granted.body}`).toBe(200);
    }
    const limited = await requestSeatTicket(cookie, tableId);
    expect(limited.statusCode).toBe(429);
  });
});
