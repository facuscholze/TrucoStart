import { beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../../../bootstrap.js';
import { createAdaptiveTestDatabase } from '../../../db/database.provider.js';
import { buildOpenApiV1Document } from '../openapi.document.js';

/**
 * Cobertura del OpenAPI respecto del **router real**.
 *
 * `docs/openapi.v1.json` se mantiene en paridad exacta con `GET /v1/openapi.json` (lo verifica
 * `users-authz-and-privacy.spec.ts`), pero esa paridad sólo garantiza que el documento no mienta:
 * un documento al que le falta un módulo entero sigue siendo "exacto" consigo mismo. Así vivieron
 * torneos y ligas fuera del contrato publicado (ISSUE-008): 30 rutas funcionando y ausentes del
 * OpenAPI.
 *
 * Este test cierra esa brecha por el otro lado: enumera las rutas que el router de Nest tiene
 * registradas y exige que cada una esté declarada en el documento, o en una lista explícita de
 * excepciones **con su motivo**. Si mañana se agrega un controlador sin documentarlo, esto falla;
 * si se agrega una excepción sin motivo, también.
 */

/** Rutas que el documento no publica, cada una con el motivo por el que no está. */
const UNDOCUMENTED: Readonly<Record<string, string>> = {
  '/v1/legal': 'Público sin versión en el contrato: la web lo consume antes de tener cuenta.',
  '/v1/me/tutorial':
    'Progreso del tutorial (M6); el contrato está en docs/API.md §Tutorial y lo cubren sus tests.',
  '/v1/metrics':
    'Scrape de Prometheus protegido por bearer token; no es un recurso de la API de producto.',
  '/v1/openapi.json':
    'Es el propio documento publicado: documentarlo dentro de sí mismo no aporta nada.',
  '/v1/internal/moderation/:userId':
    'RPC interna firmada entre servicios; no es parte de la API pública /v1.',
  '/v1/admin/auth/login': 'Autenticación del panel (§ Admin), documentada en docs/API.md.',
  '/v1/admin/auth/logout': 'Autenticación del panel, documentada en docs/API.md.',
  '/v1/admin/auth/me': 'Autenticación del panel, documentada en docs/API.md.',
  '/v1/admin/session/permissions': 'Autenticación del panel, documentada en docs/API.md.',
  '/v1/admin/dashboard': 'Panel de operación (M7), documentado en docs/API.md §Admin.',
  '/v1/admin/users': 'Panel de operación (M7), documentado en docs/API.md §Admin.',
  '/v1/admin/users/:userId': 'Panel de operación (M7), documentado en docs/API.md §Admin.',
  '/v1/admin/users/:userId/sanctions':
    'Panel de operación (M7), documentado en docs/API.md §Admin.',
  '/v1/admin/users/:userId/nickname-reset':
    'Panel de operación (M7), documentado en docs/API.md §Admin.',
  '/v1/admin/reports/:reportId': 'Panel de operación (M7), documentado en docs/API.md §Admin.',
  '/v1/admin/reports/:reportId/claim':
    'Panel de operación (M7), documentado en docs/API.md §Admin.',
  '/v1/admin/reports/:reportId/resolve':
    'Panel de operación (M7), documentado en docs/API.md §Admin.',
  '/v1/admin/matches/:matchId/replay':
    'Panel de operación (M7), documentado en docs/API.md §Admin.',
  '/v1/admin/audit': 'Panel de operación (M7), documentado en docs/API.md §Admin.',
  '/v1/admin/progression/wallet-transactions/:transactionId/reverse':
    'Acción económica simbólica del panel (M9c), documentada en docs/API.md §Progresión.',
};

interface RouteEntry {
  readonly method: string;
  readonly path: string;
}

/**
 * Rutas que el router de la API tiene registradas.
 *
 * No se parsea `printRoutes()`: su salida es un árbol con formato de dibujo y cada versión de
 * Fastify lo cambia. Nest llama a `onRoute` del adaptador por cada controlador registrado, así que
 * se intercepta ese hook en una instancia nueva: es el registro que de verdad atiende pedidos.
 */
async function routerEntries(): Promise<RouteEntry[]> {
  const localDb = await createAdaptiveTestDatabase();
  const entries: RouteEntry[] = [];
  const probe = await createApiApp({
    dbHandle: localDb,
    authOptions: {
      runtimeConfig: { sessionSecret: 'openapi-coverage-secret-minimum-32-characters!!' },
    },
  });
  try {
    const fastify = probe.getHttpAdapter().getInstance() as unknown as {
      addHook: (name: string, fn: (route: { method: unknown; url: string }) => void) => void;
    };
    // El hook se agrega antes de `init()`: Nest registra las rutas al inicializar.
    fastify.addHook('onRoute', (route) => {
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      for (const method of methods) {
        entries.push({ method: String(method).toLowerCase(), path: route.url });
      }
    });
    await probe.init();
  } finally {
    await probe.close();
    await localDb.close();
  }
  return entries;
}

/** Normaliza `:param` de Nest y `{param}` de OpenAPI a la misma forma comparable. */
function normalizePath(rawPath: string): string {
  const withoutVersion = rawPath.replace(/^\/v1(?=\/|$)/, '') || '/';
  return (
    withoutVersion
      .replace(/:[A-Za-z0-9_]+/g, '{}')
      .replace(/\{[A-Za-z0-9_]+\}/g, '{}')
      .replace(/\/+$/, '') || '/'
  );
}

describe('OpenAPI: el documento cubre el router de la API', () => {
  let registeredRoutes: RouteEntry[] = [];

  beforeAll(async () => {
    registeredRoutes = await routerEntries();
  }, 120_000);

  it('declara un path de OpenAPI por cada ruta registrada, y no inventa rutas', () => {
    const document = buildOpenApiV1Document();
    const documented = new Set(
      Object.entries(document.paths as Record<string, Record<string, unknown>>).flatMap(
        ([path, operations]) =>
          Object.keys(operations)
            .filter((verb) => ['get', 'post', 'patch', 'put', 'delete'].includes(verb))
            .map((verb) => `${verb} ${normalizePath(path)}`),
      ),
    );

    // El router se lee de la app real; se excluyen los `HEAD` automáticos de Fastify y `OPTIONS`.
    const registered = new Set(
      registeredRoutes
        .filter((route) => !['head', 'options'].includes(route.method))
        .map((route) => `${route.method} ${normalizePath(route.path)}`),
    );

    const missing = [...registered]
      .filter((key) => !documented.has(key))
      .filter((key) => {
        const [, path] = key.split(' ') as [string, string];
        // Se busca la excepción por forma normalizada (`{}`), que es la que comparten ambos lados.
        return !Object.keys(UNDOCUMENTED).some((exception) => normalizePath(exception) === path);
      })
      .sort();

    expect({ rutasSinDocumentar: missing }).toEqual({ rutasSinDocumentar: [] });

    const invented = [...documented].filter((key) => !registered.has(key)).sort();
    expect({ rutasInexistentesEnElServidor: invented }).toEqual({
      rutasInexistentesEnElServidor: [],
    });
  });

  it('publica torneos y ligas con sus cuerpos derivados de los contratos compartidos', () => {
    const { paths, components } = buildOpenApiV1Document();
    const schemas = components.schemas as Record<string, unknown>;
    const pathKeys = Object.keys(paths);

    // ISSUE-008: los dos módulos de competencia tienen que estar.
    for (const prefix of ['/tournaments', '/leagues', '/admin/tournaments', '/admin/leagues']) {
      expect(pathKeys.filter((path) => path.startsWith(prefix)).length).toBeGreaterThan(0);
    }
    for (const name of [
      'CreateTournamentRequest',
      'TournamentDetailResponse',
      'CreateLeagueRequest',
      'LeagueDetail',
      'LeagueCloseResult',
      'AdminLeagueAudit',
    ]) {
      expect(schemas).toHaveProperty(name);
    }

    // Derivados, no copiados: el cuerpo de creación declara los límites del contrato Zod.
    const createTournament = schemas['CreateTournamentRequest'] as {
      properties: Record<string, { minimum?: number; maximum?: number }>;
    };
    expect(createTournament.properties['capacity']).toMatchObject({ minimum: 2, maximum: 64 });
    // Y declara la regla 13 explícitamente: no hay campo de precio en una liga.
    const createLeague = schemas['CreateLeagueRequest'] as { properties: Record<string, unknown> };
    expect(Object.keys(createLeague.properties)).not.toContain('price');
    expect(Object.keys(createLeague.properties)).not.toContain('entryFee');
  });

  it('las excepciones declaradas existen de verdad en el router (no son letra muerta)', () => {
    const registered = new Set(
      registeredRoutes
        .filter((route) => !['head', 'options'].includes(route.method))
        .map((route) => normalizePath(route.path)),
    );
    for (const exception of Object.keys(UNDOCUMENTED)) {
      expect(registered.has(normalizePath(exception))).toBe(true);
    }
  });
});
