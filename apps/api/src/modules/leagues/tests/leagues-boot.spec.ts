import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../../../bootstrap.js';
import { MatchCompletionBridge } from '../../lobby/ports/match-completion-bridge.js';

/**
 * La API **arranca** con el módulo de ligas y sirve sus rutas.
 *
 * Este archivo existe por un defecto real: `LeaguesService` inyectaba cinco dependencias sin
 * `@Inject`, resueltas por la metadata `design:paramtypes` que emite `tsc` pero **no** `tsx` ni
 * esbuild. Con `tsx` —el stack E2E, `pnpm dev`— la API moría al construir el módulo con
 * «Nest can't resolve dependencies of the LeaguesService (?, …)», mientras las 45 pruebas del
 * servicio seguían en verde porque lo construyen a mano con `new LeaguesService(...)`.
 *
 * O sea: el módulo no estaba probado como módulo. Este test levanta la app completa, revisa que
 * las rutas de ligas existan y que respondan con el contrato esperado (401 sin sesión, no 404).
 */
describe('M10b ligas: el módulo se resuelve y la API sirve sus rutas', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createApiApp();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('arranca con el módulo de ligas registrado', () => {
    // Si la inyección de dependencias falla, `createApiApp` ya habría lanzado en `beforeAll`.
    expect(app).toBeDefined();
  });

  it('sirve las rutas de jugador de ligas (401 sin sesión, nunca 404)', async () => {
    for (const [method, url] of [
      ['GET', '/v1/leagues'],
      ['POST', '/v1/leagues'],
      ['GET', '/v1/leagues/019a7e40-0000-7000-8000-0000000000e1'],
      ['POST', '/v1/leagues/019a7e40-0000-7000-8000-0000000000e1/join'],
      ['POST', '/v1/leagues/019a7e40-0000-7000-8000-0000000000e1/leave'],
      ['POST', '/v1/leagues/019a7e40-0000-7000-8000-0000000000e1/start'],
      ['POST', '/v1/leagues/matches/019a7e40-0000-7000-8000-0000000000e1/reschedule'],
    ] as const) {
      const response = await app.inject({ method, url });
      expect(response.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  /**
   * El puente de resultados lo comparten torneos y ligas.
   *
   * Este test existe porque el puente guardaba **un solo** manejador: el módulo que se
   * registraba último dejaba al otro sin enterarse de nada, y una partida de liga jugada de
   * punta a punta no movía la tabla. El E2E de ligas en CI lo destapó; acá se fija el cableado
   * sin necesitar un navegador.
   */
  it('torneos y ligas escuchan los resultados de partida a la vez', () => {
    const bridge = app.get(MatchCompletionBridge);
    expect(bridge.listenerCount, 'dos módulos de competencia escuchando').toBeGreaterThanOrEqual(2);

    // Un segundo registro del mismo manejador no duplica el aviso.
    const before = bridge.listenerCount;
    const handler = async () => false;
    bridge.register(handler);
    bridge.register(handler);
    expect(bridge.listenerCount).toBe(before + 1);
    bridge.unregister(handler);
    expect(bridge.listenerCount).toBe(before);
  });

  it('avisa a todos los manejadores y sobrevive al que falla', async () => {
    const bridge = app.get(MatchCompletionBridge);
    const calls: string[] = [];
    const first = async () => {
      calls.push('primero');
      return true;
    };
    const failing = async () => {
      calls.push('falla');
      throw new Error('manejador roto');
    };
    const last = async () => {
      calls.push('ultimo');
      return false;
    };
    bridge.register(first);
    bridge.register(failing);
    bridge.register(last);
    try {
      const handled = await bridge.complete({
        roomId: '019a7e40-0000-7000-8000-0000000000e1',
        matchId: '019a7e40-0000-7000-8000-0000000000e2',
        winnerUserIds: ['019a7e40-0000-7000-8000-0000000000e3'],
        teamScoreByUserId: new Map([['019a7e40-0000-7000-8000-0000000000e3', 15]]),
        endedAt: new Date(),
      });
      expect(handled, 'alguno se hizo cargo de la sala').toBe(true);
      expect(calls, 'el que falla no corta al resto').toEqual(['primero', 'falla', 'ultimo']);
    } finally {
      bridge.unregister(first);
      bridge.unregister(failing);
      bridge.unregister(last);
    }
  });

  it('sirve las rutas del panel de ligas y exige sesión de staff', async () => {
    for (const [method, url] of [
      ['GET', '/v1/admin/leagues'],
      ['GET', '/v1/admin/leagues/019a7e40-0000-7000-8000-0000000000e1/audit'],
      ['POST', '/v1/admin/leagues/019a7e40-0000-7000-8000-0000000000e1/start'],
      ['POST', '/v1/admin/leagues/rounds/019a7e40-0000-7000-8000-0000000000e1/close'],
      ['POST', '/v1/admin/leagues/019a7e40-0000-7000-8000-0000000000e1/close'],
    ] as const) {
      const response = await app.inject({ method, url });
      // 401/403: la ruta existe y el guard la corta. Un 404 sería la ruta sin registrar.
      expect([401, 403], `${method} ${url}`).toContain(response.statusCode);
    }
  });
});
