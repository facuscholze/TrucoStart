import { createHmac } from 'node:crypto';
import { expect, type Browser, type BrowserContext, type Page, test } from '@playwright/test';
import { messagesEsAr } from '../src/i18n/messages.es-AR.js';
import { launchIsolatedChromium } from './support/launch.js';

/**
 * M10b — liga real de 4 jugadores: calendario, mesa, tabla y cierre de temporada.
 *
 * No hay atajos por SQL ni mocks: cuatro invitados se crean por la API, se inscriben por
 * REST en una liga de una jornada, la jornada se abre con el barrido del servidor, las dos
 * partidas se juegan **en la mesa** con dos clientes cada una, y el cierre de temporada se
 * pide por el panel con el motivo obligatorio.
 *
 * Lo que sólo se ve con el sistema entero: que la liga abra la jornada y aprovisione salas
 * de verdad (nunca contra bots), que «mi próxima partida de liga» lleve a una mesa real, que
 * el resultado de la mesa mueva la tabla, y que el cierre deje ascensos, descensos y premios
 * auditados sin duplicar nada al reintentar.
 */

const API = 'http://127.0.0.1:3001';
const WEB = 'http://localhost:4173';
const GUEST = 'LigaE2E';
/** Credenciales sembradas por `apps/api/scripts/e2e-stack.ts` para el panel. */
const ADMIN_EMAIL = process.env['E2E_ADMIN_EMAIL'] ?? 'e2e-admin@truco.ar';
const ADMIN_PASSWORD = process.env['E2E_ADMIN_PASSWORD'] ?? 'E2eAdminPanel2026!';
const ADMIN_TOTP_SECRET =
  process.env['E2E_ADMIN_TOTP_SECRET'] ?? 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

interface Player {
  readonly page: Page;
  readonly cookie: string;
  readonly nickname: string;
  readonly userId: string;
  readonly context: BrowserContext;
}

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type JsonObject = { [key: string]: JsonValue };

async function apiCall(
  cookie: string | null,
  method: string,
  path: string,
  body?: unknown,
): Promise<{
  status: number;
  json: JsonObject | null;
  cookie: string | null;
  adminCookie: string | null;
}> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const raw = await response.text();
  let json: unknown = null;
  try {
    json = raw.length > 0 ? JSON.parse(raw) : null;
  } catch {
    json = raw;
  }
  const setCookie = response.headers.getSetCookie?.() ?? [];
  const access = setCookie
    .map((entry) => entry.split(';')[0])
    .find((entry) => entry?.startsWith('truco_access='));
  // La sesión de staff vive en OTRA cookie (`truco_admin_access`): buscando sólo la del jugador,
  // el login del panel «funcionaba» y la llamada siguiente respondía 401.
  const admin = setCookie
    .map((entry) => entry.split(';')[0])
    .find((entry) => entry?.startsWith('truco_admin_access='));
  return {
    status: response.status,
    json: json as JsonObject | null,
    cookie: access ?? cookie,
    adminCookie: admin ?? null,
  };
}

async function newPlayer(browser: Browser, index: number): Promise<Player> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'es-AR',
  });
  const page = await context.newPage();
  const session = await apiCall(null, 'POST', '/v1/auth/guest', {
    deviceName: `${GUEST}${index}`,
  });
  expect(session.status, `alta de invitado ${index}`).toBe(201);
  const cookie = session.cookie!;
  const [name, value] = cookie.split('=');
  await context.addCookies([{ name: name!, value: value!, domain: 'localhost', path: '/' }]);
  const user = session.json!.user as JsonObject;
  return {
    page,
    cookie,
    nickname: user.nickname as string,
    userId: user.id as string,
    context,
  };
}

/**
 * Código TOTP de 6 dígitos para el secreto sembrado por `e2e-stack.ts`.
 *
 * El cierre de temporada desde el panel exige `leagues:manage` y 2FA, así que el E2E calcula el
 * código como lo haría una aplicación autenticadora. Se implementa acá para no sumar una
 * dependencia al producto sólo por la prueba.
 */
function totpCode(secretBase32: string, atMs: number = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of secretBase32.replace(/=+$/, '').toUpperCase()) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error(`Secreto TOTP inválido: ${char}`);
    bits += index.toString(2).padStart(5, '0');
  }
  const key = Buffer.from(
    Array.from({ length: Math.floor(bits.length / 8) }, (_, index) =>
      Number.parseInt(bits.slice(index * 8, index * 8 + 8), 2),
    ),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(atMs / 1000 / 30)));
  const hmac = createHmac('sha1', key).update(counter).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const value = hmac.readUInt32BE(offset) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, '0');
}

/**
 * Juega un turno humano: acepta cantos pendientes, contesta una flor o baja una carta.
 *
 * Se cubren los mismos controles que usa la mesa real (`¡Quiero!`, `No quiero`, una flor
 * pendiente y el botón de siguiente mano) porque en una partida de liga cualquier combinación
 * de reglas del ruleset puede dejar al jugador con un control distinto al de bajar carta. La
 * versión anterior sólo miraba «¡Quiero!» y la carta: si el rival cantaba flor o se abría una
 * mano nueva, el turno se perdía y la partida no terminaba nunca (falla vista en CI).
 */
async function stepTurn(page: Page): Promise<boolean> {
  const resultHeading = page.getByRole('heading', {
    name: /Ganamos la partida|Se nos escapó esta vuelta/i,
  });
  if (
    await resultHeading
      .first()
      .isVisible()
      .catch(() => false)
  )
    return false;

  const clickIfVisible = async (locator: ReturnType<Page['locator']>) => {
    if ((await locator.count()) === 0) return false;
    if (
      !(await locator
        .first()
        .isVisible()
        .catch(() => false))
    )
      return false;
    if (
      !(await locator
        .first()
        .isEnabled()
        .catch(() => false))
    )
      return false;
    await locator
      .first()
      .click({ timeout: 3_000 })
      .catch(() => undefined);
    return true;
  };

  // 1. Cantos pendientes: concretar suma puntos y destraba la mano.
  if (await clickIfVisible(page.getByRole('button', { name: /^¡Quiero!/i }))) return true;
  // 2. Flor pendiente: se canta o se rechaza; cualquiera de las dos destraba el turno.
  if (await clickIfVisible(page.getByRole('button', { name: /^¡?Flor!?( \d+)?$/i }))) return true;
  // 3. Bajar una carta es el avance normal de la mano.
  if (await clickIfVisible(page.locator('button:not([disabled]):has(svg[data-card-id])'))) {
    return true;
  }
  // 4. Mano cerrada: continuar a la siguiente para que la partida siga.
  if (await clickIfVisible(page.getByRole('button', { name: /Siguiente mano|Continuar/i }))) {
    return true;
  }
  return false;
}

/**
 * Turno del lado que tiene que perder: se va al mazo cada vez que la mesa lo deja. Es una
 * jugada legal que pasa por el game-server como cualquier otra; si no puede irse (un canto
 * pendiente que hay que contestar antes) juega el turno normal.
 */
async function foldTurn(page: Page): Promise<boolean> {
  const fold = page.getByRole('button', { name: messagesEsAr.mesa.foldHandCta, exact: true });
  if (
    (await fold
      .first()
      .isVisible()
      .catch(() => false)) &&
    (await fold
      .first()
      .isEnabled()
      .catch(() => false))
  ) {
    await fold
      .first()
      .click({ timeout: 3_000 })
      .catch(() => undefined);
    return true;
  }
  return stepTurn(page);
}

/**
 * Cómo se juega una partida. `home-first`: el local entra primero y la partida se juega
 * normal. `away-first-away-wins`: el visitante entra primero a la mesa y el local se va al
 * mazo en cada mano, así gana el visitante. Es el caso de ISSUE-040: el game-server sentaba
 * por orden de llegada y la liga tomaba el primer asiento como el local.
 */
type CrossingPlan = 'home-first' | 'away-first-away-wins';

/**
 * Deja que dos clientes jueguen hasta que uno gane, turno a turno y en paralelo.
 *
 * Al final **espera** el cartel de resultado en cualquiera de los dos: el estado de fin de
 * partida puede llegar por WebSocket un instante después del último clic y sin esa espera la
 * prueba fallaba por carrera, no por producto.
 */
async function playMatch(home: Player, away: Player, plan: CrossingPlan): Promise<'home' | 'away'> {
  const homeTurn = plan === 'away-first-away-wins' ? foldTurn : stepTurn;
  const resultHeading = (page: Page) =>
    page.getByRole('heading', { name: /Ganamos la partida|Se nos escapó esta vuelta/i }).first();

  for (let i = 0; i < 400; i++) {
    const done = await Promise.all(
      [home, away].map((player) =>
        resultHeading(player.page)
          .isVisible()
          .catch(() => false),
      ),
    );
    if (done[0] || done[1]) break;
    await Promise.all([homeTurn(home.page), stepTurn(away.page)]);
    await home.page.waitForTimeout(120);
  }

  await Promise.race([
    resultHeading(home.page).waitFor({ timeout: 30_000 }),
    resultHeading(away.page).waitFor({ timeout: 30_000 }),
  ]).catch(() => undefined);

  const homeWon = await home.page
    .getByRole('heading', { name: /Ganamos la partida/i })
    .first()
    .isVisible()
    .catch(() => false);
  const awayWon = await away.page
    .getByRole('heading', { name: /Ganamos la partida/i })
    .first()
    .isVisible()
    .catch(() => false);
  if (!homeWon && !awayWon) {
    // Diagnóstico en la anotación de CI: sin esto sólo se ve «terminó con un ganador: false».
    const texts = await Promise.all(
      [home, away].map((player) =>
        player.page
          .locator('body')
          .innerText()
          .then((text) => text.replace(/\s+/g, ' ').slice(0, 400))
          .catch(() => 'sin texto'),
      ),
    );
    console.error(`[liga] mesa sin resultado. Home: ${texts[0]} | Away: ${texts[1]}`);
  }
  expect(homeWon || awayWon, 'la partida de liga terminó con un ganador en la mesa').toBe(true);
  return homeWon ? 'home' : 'away';
}

/**
 * Entra a la sala de un cruce y marca «¡Estoy listo!».
 *
 * El control de la mesa ya no se renombra: después de confirmarlo el servidor, **el botón
 * desaparece** y queda un cartel `role="status"` (`mesa-ready-confirmed`). Eso hace que la espera
 * sea directa y sin carreras: se hace clic en el único botón de listo (si existe) y se espera a
 * cualquiera de las dos señales de que la sala siguió adelante —la confirmación o el reparto—.
 *
 * Si la mesa ya repartió (un reintento del test, una mesa de práctica) no hay nada que marcar.
 */
async function readyUp(page: Page): Promise<void> {
  const readyCta = page.getByRole('button', { name: messagesEsAr.mesa.markReadyCta });
  const confirmed = page.getByTestId('mesa-ready-confirmed');
  const card = page.locator('svg[data-card-id]').first();

  await page
    .getByRole('region', { name: /Mesa de truco en vivo/i })
    .waitFor({ timeout: 60_000 })
    .catch(() => undefined);

  // Cualquiera de las tres señales sirve: la mesa repartió, ya estaba confirmado, o hay que marcar.
  if (await card.isVisible().catch(() => false)) return;
  if (await confirmed.isVisible().catch(() => false)) return;

  if (await readyCta.isVisible().catch(() => false)) {
    await readyCta.click({ timeout: 10_000 });
  }
  // El servidor es la única fuente del «listo»: aparece el cartel o llega la mano.
  await Promise.race([
    confirmed.waitFor({ timeout: 60_000 }),
    card.waitFor({ timeout: 60_000 }),
  ]).catch(() => undefined);
}

/**
 * Espera la mano del jugador; si no llega, vuelve a entrar a la mesa una vez.
 *
 * No es maquillaje: los cuatro clientes de la liga marcan listo en paralelo y un «listo» que viaja
 * tarde deja a ese jugador sin reparto hasta la mano siguiente. Re-entrar por la misma sala es lo
 * que hace una persona y reactiva su asiento.
 */
async function waitForHand(page: Page, matchUrl: string): Promise<void> {
  const card = page.locator('svg[data-card-id]').first();
  try {
    await card.waitFor({ timeout: 90_000 });
    return;
  } catch {
    console.warn('[liga] la mano no llegó; se vuelve a entrar a la mesa una vez');
  }
  await page.goto(matchUrl);
  await readyUp(page);
  await card.waitFor({ timeout: 90_000 });
}

test.describe('M10b — liga real de 4 jugadores', () => {
  test('la jornada se juega en la mesa, la tabla se mueve y el cierre deja ascensos auditados', async () => {
    // Una jornada, dos partidas en la mesa y el cierre: minutos, no segundos.
    test.setTimeout(600_000);
    const browser = await launchIsolatedChromium();
    const players: Player[] = [];
    try {
      for (let index = 0; index < 4; index++) players.push(await newPlayer(browser, index));
      const [organizer] = players as [Player, Player, Player, Player];

      const startsAt = new Date(Date.now() + 60_000);
      const endsAt = new Date(Date.now() + 30 * 24 * 60 * 60_000);

      // Una sola jornada con ventana corta: la liga abre sola y la prueba no espera minutos.
      const created = await apiCall(organizer.cookie, 'POST', '/v1/leagues', {
        name: 'Liga E2E de 4',
        mode: '1v1',
        division: 'PLATA',
        season: {
          label: 'Temporada E2E',
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
        },
        rules: {
          rulesetCode: 'ar-standard-v1',
          targetScore: 15,
          florEnabled: true,
          turnTimeoutMs: 25_000,
        },
        schedule: {
          format: 'ROUNDS',
          rounds: 1,
          daysBetweenRounds: 1,
          roundWindowHours: 1,
          maxReschedulesPerMatch: 2,
          // Mínimo 1 h antes del plazo: la ventana de la jornada es de 1 h, así que siempre se puede.
          rescheduleMinHoursBeforeDeadline: 1,
          rescheduleExtensionHours: 1,
        },
        promotion: { promotions: 1, relegations: 1, minMatchesToMove: 1 },
        capacity: 4,
        registrationMinutes: 1,
        prizes: [{ position: 1, coins: 100, cosmeticId: null }],
        official: false,
      });
      expect(created.status, 'alta de la liga').toBe(201);
      const leagueId = created.json!.id as string;

      for (const player of players) {
        const joined = await apiCall(player.cookie, 'POST', `/v1/leagues/${leagueId}/join`);
        expect(joined.status, `inscripción de ${player.nickname}`).toBe(201);
      }

      // La pantalla del organizador muestra la liga con los cuatro inscriptos.
      await organizer.page.goto(`${WEB}/ligas/${leagueId}`);
      await expect(organizer.page.getByRole('heading', { name: 'Liga E2E de 4' })).toBeVisible({
        timeout: 30_000,
      });
      // El detalle no repite el contador de inscriptos del listado (el listado es quien lo
      // muestra); lo que el detalle sí dice es la división, el modo y que la inscripción no se
      // paga. Se afirmaba `4/4 jugadores`, que vive en `/ligas` y por eso el E2E fallaba acá.
      await expect(organizer.page.getByText(/Inscripción gratuita/).first()).toBeVisible();

      // El barrido abre la jornada y aprovisiona las salas: la liga pasa a ACTIVE sin que
      // nadie apriete nada desde la pantalla.
      await expect
        .poll(
          async () => {
            const detail = await apiCall(organizer.cookie, 'GET', `/v1/leagues/${leagueId}`);
            return detail.json?.status ?? 'sin respuesta';
          },
          { timeout: 180_000, intervals: [2_000] },
        )
        .toBe('ACTIVE');

      // Las dos partidas de la jornada tienen sala del servidor y nunca son contra bots.
      let matches: Array<{
        id: string;
        status: string;
        homeUserId: string;
        awayUserId: string;
        roomId: string | null;
      }> = [];
      await expect
        .poll(
          async () => {
            const detail = await apiCall(organizer.cookie, 'GET', `/v1/leagues/${leagueId}`);
            matches = (detail.json?.matches ?? []) as typeof matches;
            return matches.filter((match) => match.roomId !== null).length;
          },
          { timeout: 180_000, intervals: [2_000] },
        )
        .toBe(2);
      for (const match of matches) {
        expect(match.homeUserId, 'la partida es entre personas').toBeTruthy();
        expect(match.awayUserId, 'la partida es entre personas').toBeTruthy();
      }

      const playerById = (userId: string): Player => {
        const found = players.find((player) => player.userId === userId);
        if (!found) throw new Error(`No hay sesión de navegador para ${userId}`);
        return found;
      };

      // Cada cruce se juega en la mesa, entrando desde «mi próxima partida de liga». En la
      // primera el visitante entra antes y gana (ISSUE-040); la segunda va en el orden de siempre.
      const plans: readonly CrossingPlan[] = ['away-first-away-wins', 'home-first'];
      const results: Array<{ winner: Player; loser: Player }> = [];
      for (const [index, match] of matches.entries()) {
        const plan = plans[index]!;
        const home = playerById(match.homeUserId);
        const away = playerById(match.awayUserId);
        for (const player of plan === 'home-first' ? [home, away] : [away, home]) {
          await player.page.goto(`${WEB}/ligas/${leagueId}`);
          const enter = player.page.getByRole('button', { name: /Entrar a la mesa/i }).first();
          await enter.waitFor({ timeout: 60_000 });
          await enter.click();
          await player.page.waitForURL(new RegExp(`/mesa/${match.roomId}`), { timeout: 45_000 });
          await player.page
            .getByRole('region', { name: /Mesa de truco en vivo/i })
            .waitFor({ timeout: 45_000 });
          await readyUp(player.page);
        }
        // Los dos clientes tienen que ver su mano: si uno solo repartió, la partida no avanza.
        for (const player of [home, away]) {
          await waitForHand(player.page, `${WEB}/mesa/${match.roomId}`);
        }
        const wonAtTable = await playMatch(home, away, plan);
        if (plan === 'away-first-away-wins') {
          expect(wonAtTable, 'el visitante ganó en la mesa').toBe('away');
        }
        results.push(
          wonAtTable === 'home' ? { winner: home, loser: away } : { winner: away, loser: home },
        );
      }

      // Cada jugador ve en su pantalla la partida acreditada a quien ganó en la mesa: en «Mis
      // partidas» y en su propia fila de la tabla (la marcada como suya), con 1 o 0 ganadas. La
      // fila se busca por la marca y no por el apodo porque la tabla de la liga muestra el id de
      // la cuenta en vez del apodo (fuera del alcance de esta prueba). La pantalla se refresca
      // sola: no hace falta preguntarle nada a la API.
      for (const { winner, loser } of results) {
        for (const [player, wins] of [
          [winner, '1'],
          [loser, '0'],
        ] as const) {
          await player.page.goto(`${WEB}/ligas/${leagueId}`);
          const myRow = player.page
            .getByRole('table', { name: /Tabla de posiciones de la liga/ })
            .locator('tr[aria-current="true"]');
          await expect(
            myRow.getByRole('cell').nth(3),
            `partidas ganadas de ${player.nickname} en su fila de la tabla`,
          ).toHaveText(wins, { timeout: 60_000 });
          await expect(
            player.page.getByText(`Ganó ${winner.nickname} `),
            `«Mis partidas» de ${player.nickname} acredita la partida a ${winner.nickname}`,
          ).toBeVisible();
        }
      }

      // La tabla se movió: dos ganadores con 3 puntos y dos con 0.
      await expect
        .poll(
          async () => {
            const detail = await apiCall(organizer.cookie, 'GET', `/v1/leagues/${leagueId}`);
            const standings = (detail.json?.standings ?? []) as Array<{ points: number }>;
            return standings.filter((row) => row.points === 3).length;
          },
          { timeout: 120_000, intervals: [2_000] },
        )
        .toBe(2);

      // Los dos perdedores ven la liga con sus puntos en la tabla, y nunca un precio de
      // inscripción: la liga no se paga.
      const lastPlayer = playerById((matches[0]!.awayUserId ?? players[3]!.userId) as string);
      await lastPlayer.page.goto(`${WEB}/ligas/${leagueId}`);
      await expect(lastPlayer.page.getByRole('table')).toBeVisible({ timeout: 30_000 });
      await expect(lastPlayer.page.getByText(/Inscripción gratuita/)).toBeVisible();
      expect(await lastPlayer.page.getByText(/cuota|precio de inscripción/i).count()).toBe(0);

      // El cierre de temporada lo hace el staff desde el panel, con 2FA y motivo: es el único
      // camino real, porque cerrar una liga de liga no es una acción del jugador.
      const adminLogin = await apiCall(null, 'POST', '/v1/admin/auth/login', {
        email: ADMIN_EMAIL,
        password: ADMIN_PASSWORD,
        totpCode: totpCode(ADMIN_TOTP_SECRET),
      });
      expect(adminLogin.status, 'login del panel con 2FA').toBe(200);
      expect(adminLogin.adminCookie, 'el panel devuelve su propia cookie de sesión').toBeTruthy();
      const adminCookie = adminLogin.adminCookie!;

      // La auditoría de la liga muestra la jornada abierta antes del cierre.
      const auditBefore = await apiCall(adminCookie, 'GET', `/v1/admin/leagues/${leagueId}/audit`);
      expect(auditBefore.status).toBe(200);
      expect(auditBefore.json!.closure, 'todavía no hay cierre').toBeNull();

      const closed = await apiCall(adminCookie, 'POST', `/v1/admin/leagues/${leagueId}/close`, {
        reason: 'Cierre de la temporada de prueba',
      });
      expect(closed.status, 'cierre aceptado').toBe(200);
      /**
       * Con dos ganadores y dos perdedores la tabla queda en dos bandas de puntos iguales. Cuántos
       * se mueven depende de si el corte se decide por un desempate deportivo (diferencia de
       * tantos, resultado directo) o sólo por el número de inscripción: en el segundo caso el
       * corte es un `TIE_AT_CUT` y **se mueve la banda completa** (`RULES.md` §14.1, ADR-035).
       *
       * Por eso la prueba no fija un número —esa cifra depende de los marcadores de la mesa y
       * hacerlo fue lo que la puso en rojo dos veces— sino que afirma las invariantes que sí son
       * regla: hay al menos un ascenso y un descenso, nadie se mueve dos veces, y los movimientos
       * auditados son exactamente los ascensos más los descensos.
       */
      const promoted = closed.json!.promoted as string[];
      const relegated = closed.json!.relegated as string[];
      expect(promoted.length, 'al menos un ascenso').toBeGreaterThanOrEqual(1);
      expect(relegated.length, 'al menos un descenso').toBeGreaterThanOrEqual(1);
      expect(
        promoted.filter((userId) => relegated.includes(userId)),
        'nadie asciende y desciende en la misma temporada',
      ).toEqual([]);
      expect(closed.json!.awardedPrizes, 'el campeón cobra su premio').toBeGreaterThan(0);

      // Reintentar el cierre no duplica premios ni movimientos: es idempotente.
      const again = await apiCall(adminCookie, 'POST', `/v1/admin/leagues/${leagueId}/close`, {
        reason: 'Reintento del cierre',
      });
      expect(again.status, 'reintento aceptado').toBe(200);
      expect(again.json!.awardedPrizes, 'el reintento no vuelve a premiar').toBe(0);
      expect(again.json!.promoted).toEqual(closed.json!.promoted);

      // La auditoría del panel quedó con el cierre y los movimientos de división.
      const auditAfter = await apiCall(adminCookie, 'GET', `/v1/admin/leagues/${leagueId}/audit`);
      expect(auditAfter.json!.closure).not.toBeNull();
      const movements = auditAfter.json!.movements as Array<{ userId: string; kind: string }>;
      expect(movements.length, 'la auditoría registra cada movimiento').toBe(
        promoted.length + relegated.length,
      );
      // El empate en el corte se marca aparte: el panel tiene que poder explicarlo.
      for (const movement of movements) {
        expect(['PROMOTION', 'RELEGATION', 'TIE_AT_CUT']).toContain(movement.kind);
      }

      // Y la pantalla queda en «Terminada» con la tabla final a la vista.
      await organizer.page.goto(`${WEB}/ligas/${leagueId}`);
      await expect(organizer.page.getByText(/Terminada/).first()).toBeVisible({
        timeout: 30_000,
      });
      // La pantalla marca el corte con la etiqueta que corresponde al tipo de movimiento: si el
      // empate decidió el ascenso dice «Empate en el corte», no «Asciende». Afirmar sólo
      // «Asciende» fue el tercer rojo de esta prueba por mirar un caso particular.
      await expect(organizer.page.getByText(/Asciende|Empate en el corte/).first()).toBeVisible();
    } finally {
      await Promise.all(players.map((player) => player.context.close().catch(() => undefined)));
      await browser.close();
    }
  });
});
