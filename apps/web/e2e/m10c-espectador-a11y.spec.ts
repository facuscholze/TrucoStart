import AxeBuilder from '@axe-core/playwright';
import { expect, type BrowserContext, type Page, test } from '@playwright/test';
import { QUICK_CHAT_PHRASES } from '@truco/shared';
import { launchIsolatedChromium } from './support/launch.js';
import { TournamentWsPlayer } from './support/tournament-ws-client.js';

/**
 * M10c — accesibilidad y responsive de la vista de espectador (WCAG 2.2 A/AA, 360 y 1200).
 *
 * La vista de espectador no se puede auditar con un fixture: lo que hay que probar es que la
 * pantalla que recibe un socket de audiencia real, con una partida real corriendo atrás, no
 * tenga infracciones y no muestre nada que no deba. Así que el escenario se arma de verdad:
 *
 * 1. Dos invitados crean y se sientan en una mesa pública, se marcan listos y **juegan** un par
 *    de cartas por WebSocket (`TournamentWsPlayer`, el mismo cliente sin navegador de los E2E de
 *    torneo), para que el snapshot tenga cartas jugadas, cantos y marcador.
 * 2. Un tercer invitado abre `/mesa/:id/mirar` en el navegador y **no** ocupa asiento.
 * 3. Se audita la pantalla a 360 y a 1200 px, se comprueba que no hay desborde horizontal, y se
 *    verifican los tres invariantes de producto en el DOM:
 *    - el retraso se explica **con texto** (no sólo con un ícono),
 *    - la única carta nombrada es una carta **ya jugada**,
 *    - el chat ofrece sólo frases de la lista y **ningún campo de texto libre**.
 *
 * Corre en el job de auditorías de CI (tiene Chromium, PostgreSQL y Redis reales). En el sandbox
 * no se pudo ejecutar: falta `libnss3.so` para Chromium.
 */

const API = 'http://127.0.0.1:3001';
const WEB = 'http://localhost:4173';
const GAME = 'http://127.0.0.1:3002';
const GUEST = 'EspectA11y';
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const VIEWPORTS = [
  { label: 'mobile-360', width: 360, height: 800, isMobile: true },
  { label: 'desktop-1200', width: 1200, height: 900, isMobile: false },
] as const;

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type JsonObject = { [key: string]: JsonValue };

interface Session {
  readonly cookie: string;
  readonly nickname: string;
  readonly userId: string;
}

async function apiCall(
  cookie: string | null,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: JsonObject | null; cookie: string | null }> {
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
  return { status: response.status, json: json as JsonObject | null, cookie: access ?? cookie };
}

async function newGuest(index: number): Promise<Session> {
  const session = await apiCall(null, 'POST', '/v1/auth/guest', {
    deviceName: `${GUEST}${index}`,
  });
  expect(session.status, `alta de invitado ${index}`).toBe(201);
  const user = session.json!.user as JsonObject;
  return {
    cookie: session.cookie!,
    nickname: user.nickname as string,
    userId: user.id as string,
  };
}

interface Findings {
  viewport: string;
  route: string;
  id: string;
  impact: string | null;
  description: string;
  count: number;
  examples: string[];
}

async function audit(page: Page, findings: Findings[], viewport: string, route: string) {
  await page.waitForTimeout(200);
  const result = await new AxeBuilder({ page }).withTags([...WCAG_TAGS]).analyze();
  for (const violation of result.violations) {
    findings.push({
      viewport,
      route,
      id: violation.id,
      impact: violation.impact,
      description: violation.help,
      count: violation.nodes.length,
      examples: violation.nodes
        .slice(0, 3)
        .map((node) =>
          [
            node.target.join(' '),
            node.html,
            JSON.stringify(node.any.map((check) => check.data)),
            node.failureSummary ?? '',
          ].join(' — '),
        ),
    });
  }
}

/**
 * Cartas que el espectador tiene derecho a ver: las que los asientos ya **jugaron**.
 *
 * Se leen del transcript de los jugadores (eventos `game.cardPlayed`), no del snapshot: si se
 * leyera del snapshot, el test validaría la salida contra sí misma.
 */
type SpectateEvent = { readonly type: string; readonly payload: Record<string, unknown> };

function playedCardIds(transcripts: ReadonlyArray<ReadonlyArray<SpectateEvent>>): Set<string> {
  const played = new Set<string>();
  for (const transcript of transcripts) {
    for (const event of transcript) {
      if (event.type !== 'game.cardPlayed') continue;
      const card = event.payload['card'] as { id?: unknown } | undefined;
      if (typeof card?.id === 'string') played.add(card.id);
      const view = event.payload['view'] as
        { hand?: { currentRoundPlays?: Array<{ card: { id: string } }> } } | undefined;
      for (const play of view?.hand?.currentRoundPlays ?? []) played.add(play.card.id);
    }
  }
  return played;
}

test('audita WCAG 2.2 A/AA y desborde horizontal en la vista de espectador', async () => {
  test.setTimeout(420_000);
  const browser = await launchIsolatedChromium();
  const findings: Findings[] = [];
  const contexts: BrowserContext[] = [];
  const players: TournamentWsPlayer[] = [];
  try {
    // 1. Mesa pública de dos invitados, con la configuración más corta posible.
    const [owner, rival, viewer] = [await newGuest(0), await newGuest(1), await newGuest(2)];
    const created = await apiCall(owner!.cookie, 'POST', '/v1/tables', {
      mode: '1v1',
      visibility: 'PUBLIC',
      targetScore: 15,
      flor: false,
      turnTimeoutMs: 45_000,
    });
    expect(created.status, JSON.stringify(created.json)).toBe(201);
    const tableId = created.json!.id as string;
    const joinCode = created.json!.joinCode as string;
    const joined = await apiCall(rival!.cookie, 'POST', '/v1/tables/join-by-code', {
      code: joinCode,
    });
    expect(joined.status, JSON.stringify(joined.json)).toBe(200);

    // 2. Los dos asientos entran por WebSocket y se marcan listos.
    for (const player of [owner!, rival!]) {
      const ticket = await apiCall(player.cookie, 'POST', '/v1/auth/ws-ticket');
      expect(ticket.status, `ticket de ${player.nickname}`).toBe(200);
      const client = new TournamentWsPlayer({
        userId: player.userId,
        nickname: player.nickname,
      });
      await client.connect(GAME, ticket.json!.ticket as string);
      client.send('table.join', { roomId: tableId });
      players.push(client);
    }
    for (const client of players) client.send('table.ready', { roomId: tableId, ready: true });
    await expect
      .poll(() => players.filter((client) => client.latestView !== null).length, {
        timeout: 90_000,
        intervals: [100],
      })
      .toBe(2);

    // 3. Se juegan varias cartas para que el snapshot tenga jugadas y marcador.
    await playSomeCards(players, tableId);

    // 4. El tercer invitado abre la vista de espectador (sin asiento, sin partida).
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        isMobile: viewport.isMobile,
        hasTouch: viewport.isMobile,
        locale: 'es-AR',
      });
      contexts.push(context);
      const [name, value] = viewer!.cookie.split('=');
      await context.addCookies([{ name: name!, value: value!, domain: 'localhost', path: '/' }]);
      const page = await context.newPage();

      await page.goto(`${WEB}/mesa/${tableId}/mirar`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('espectador-vista')).toBeVisible({ timeout: 60_000 });

      // El retraso se explica con texto: es lo que evita que alguien crea que mira en vivo.
      const delayNotice = page.getByTestId('espectador-retraso');
      await expect(delayNotice).toBeVisible();
      await expect(delayNotice).toContainText(/segundos/);
      await expect(delayNotice).toContainText(/cartas de la mano/i);

      // El chat de la tribuna: sólo frases predefinidas, ningún campo de texto libre.
      const chat = page.getByTestId('espectador-chat').locator('..');
      await expect(chat.getByRole('textbox')).toHaveCount(0);
      const chatButtons = await chat.getByRole('button').allTextContents();
      const allowedPhrases = QUICK_CHAT_PHRASES.map((phrase) => phrase.text);
      for (const label of chatButtons) {
        expect(allowedPhrases, `frase de chat no permitida: ${label}`).toContain(label.trim());
      }

      await audit(page, findings, viewport.label, '/mesa/:id/mirar');

      // Ninguna carta que no se haya jugado: se compara contra el transcript de los jugadores.
      const played = playedCardIds(players.map((client) => client.transcript()));
      const body = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
      for (const match of body.matchAll(/(\d{1,2}) de (espadas|bastos|oros|copas)/g)) {
        const id = `${match[1]}-${match[2]}`;
        expect(played.has(id), `carta ${id} en pantalla sin haber sido jugada`).toBe(true);
      }

      if (viewport.isMobile) {
        const overflow = await page.evaluate(() => {
          const viewportWidth = document.documentElement.clientWidth;
          const pageWidth = document.documentElement.scrollWidth;
          const offenders = Array.from(document.querySelectorAll<HTMLElement>('body *'))
            .filter((element) => {
              const rect = element.getBoundingClientRect();
              return rect.left < -1 || rect.right > viewportWidth + 1;
            })
            .slice(0, 3)
            .map((element) => `${element.tagName.toLowerCase()}.${element.className.toString()}`);
          return { viewportWidth, pageWidth, offenders };
        });
        if (overflow.pageWidth > overflow.viewportWidth + 1) {
          findings.push({
            viewport: viewport.label,
            route: '/mesa/:id/mirar',
            id: 'horizontal-overflow',
            impact: 'serious',
            description: `Document width ${overflow.pageWidth}px exceeds viewport ${overflow.viewportWidth}px`,
            count: 1,
            examples: overflow.offenders,
          });
        }
      }

      await context.close();
    }

    // La audiencia no consume asientos ni cambia la mesa: siguen dos asientos ocupados.
    const detail = await apiCall(owner!.cookie, 'GET', `/v1/tables/${tableId}`);
    expect(detail.status).toBe(200);
    expect(detail.json!.occupiedSeats, 'el espectador no ocupa asiento').toBe(2);

    console.log(`\nWCAG axe findings en la vista de espectador (${findings.length}):`);
    console.log(JSON.stringify(findings, null, 2));
    expect(
      findings,
      'La vista de espectador no debe tener infracciones WCAG A/AA ni desborde a 360 px.',
    ).toEqual([]);
  } finally {
    for (const client of players) client.disconnect();
    await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    await browser.close();
  }
});

/** Juega hasta 6 acciones (o 8 s), lo suficiente para que haya cartas jugadas y marcador. */
async function playSomeCards(players: TournamentWsPlayer[], roomId: string): Promise<void> {
  const deadline = Date.now() + 8_000;
  let actions = 0;
  while (Date.now() < deadline && actions < 6) {
    const actor = players.find(
      (client) =>
        client.latestView !== null &&
        client.latestView.hand.activeSeat === client.latestView.mySeat &&
        client.latestView.legalActions.length > 0,
    );
    if (!actor) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      continue;
    }
    await actor.playOneAction(roomId);
    actions++;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  expect(
    actions,
    'la partida no arrancó: sin cartas jugadas no hay nada que auditar',
  ).toBeGreaterThan(0);
}
