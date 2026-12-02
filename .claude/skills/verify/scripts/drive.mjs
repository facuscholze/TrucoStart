// Recorridos de usuario contra la instancia levantada con `stack.mjs up`.
// Uso: node .claude/skills/verify/scripts/drive.mjs <recorrido> [--mobile] [--headed]
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const { chromium, expect } = createRequire(path.join(ROOT, 'apps/web/package.json'))(
  '@playwright/test',
);
const BASE_URL = 'http://localhost:4173';
const PLAYABLE_CARD = 'button:not([disabled]):has(svg[data-card-id])';
const READY = /¡Estoy listo para jugar!/i;
const TABLE_REGION = /Mesa de truco en vivo/i;

const flags = new Set(process.argv.slice(3));
const viewport = flags.has('--mobile') ? { width: 360, height: 800 } : { width: 1280, height: 800 };
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.join(ROOT, '.verify-evidence', `${stamp}-${process.argv[2]}`);
const steps = [];
const consoleErrors = [];
const frames = {};

/** Un jugador = un contexto aislado (cookies propias) que registra consola y tramas WS. */
async function openPlayer(browser, name) {
  const context = await browser.newContext({
    viewport,
    locale: 'es-AR',
    isMobile: flags.has('--mobile'),
    hasTouch: flags.has('--mobile'),
  });
  const page = await context.newPage();
  frames[name] = [];
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(`${name}: ${m.text()}`));
  page.on('pageerror', (e) => consoleErrors.push(`${name}: ${e.message}`));
  page.on('websocket', (ws) => ws.on('framereceived', (f) => frames[name].push(String(f.payload))));
  return page;
}

async function shot(page, label) {
  const file = `${String(steps.length + 1).padStart(2, '0')}-${label}.png`;
  await page.screenshot({ path: path.join(outDir, file) });
  steps.push({ label, file, url: page.url() });
}

async function cardIds(page) {
  const ids = await page
    .locator('svg[data-card-id]')
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-card-id')));
  return ids.filter(Boolean).sort();
}

async function enterAsGuest(page) {
  await page.goto(`${BASE_URL}/acceso`);
  await page.getByRole('button', { name: /Entrar como invitado/i }).click();
  await expect(page).toHaveURL(/\/lobby$/);
}

const journeys = {
  /** Dos invitados: crear mesa privada, unirse por código, repartir y jugar una carta. */
  async 'mesa-privada'(browser) {
    const host = await openPlayer(browser, 'host');
    const guest = await openPlayer(browser, 'guest');

    await enterAsGuest(host);
    await host.locator('#create-score').selectOption('15');
    await host.locator('#create-vis').selectOption('PRIVATE');
    await host.getByRole('button', { name: /Crear mesa y sentarme/i }).click();
    await expect(host).toHaveURL(/\/sala\//);
    const codeLocator = host.getByTestId('waiting-room-join-code');
    await expect(codeLocator).toHaveText(/^\s*[A-Z0-9]{6}\s*$/);
    const code = (await codeLocator.textContent()).trim();
    await shot(host, 'sala-creada');

    await enterAsGuest(guest);
    await guest.getByPlaceholder(/Código de 6 letras o enlace/i).fill(code);
    await guest.getByRole('button', { name: /^Unirse$/i }).click();
    await expect(guest).toHaveURL(/\/sala\//);
    await shot(guest, 'rival-unido');

    for (const page of [host, guest]) await page.getByRole('button', { name: READY }).click();
    for (const page of [host, guest]) {
      await expect(page.getByRole('region', { name: TABLE_REGION })).toBeVisible();
      await expect(page.locator('svg[data-card-id]')).toHaveCount(3);
    }
    const dealt = { host: await cardIds(host), guest: await cardIds(guest) };
    expect(new Set([...dealt.host, ...dealt.guest]).size).toBe(6);
    await shot(host, 'reparto-host');
    await shot(guest, 'reparto-guest');

    // Privacidad: ninguna trama recibida por un jugador nombra una carta en mano del otro.
    const leaks = [];
    for (const [viewer, other] of [
      ['host', 'guest'],
      ['guest', 'host'],
    ]) {
      const received = frames[viewer].join('\n');
      // Control positivo: si las cartas propias no aparecen así, la búsqueda no mide nada.
      for (const id of dealt[viewer]) expect(received).toContain(`"id":"${id}"`);
      for (const id of dealt[other]) {
        if (received.includes(`"${id}"`)) leaks.push(`${viewer} recibió ${id}`);
      }
    }
    expect(leaks).toEqual([]);

    const actor = (await host.locator(PLAYABLE_CARD).count()) > 0 ? host : guest;
    const rival = actor === host ? guest : host;
    const card = actor.locator(PLAYABLE_CARD).first();
    const played = await card.locator('svg[data-card-id]').getAttribute('data-card-id');
    await shot(actor, 'antes-de-jugar');
    await card.click();
    await expect(rival.locator(`svg[data-card-id="${played}"]`)).toBeVisible();
    await shot(rival, 'rival-ve-la-carta');
    return { code, dealt, played, leaks };
  },

  /** Práctica contra el bot: la mesa arranca sola y la pista de entrenamiento responde. */
  async practica(browser) {
    const page = await openPlayer(browser, 'player');
    await enterAsGuest(page);
    await page.goto(`${BASE_URL}/`);
    await page
      .getByRole('button', { name: /Jugar contra la máquina/i })
      .first()
      .click();
    await expect(page).toHaveURL(/\/mesa\/.*practice=1/, { timeout: 45_000 });
    await expect(page.locator('svg[data-card-id]').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/^Bot$/).first()).toBeVisible();
    await shot(page, 'mesa-practica');
    await page.getByTestId('practice-hint-button').click();
    const hint = page.getByTestId('practice-hint-text');
    await expect(hint).toBeVisible({ timeout: 20_000 });
    await shot(page, 'pista');
    return { hint: (await hint.textContent()).trim() };
  },

  /** Anotador sin conexión: sumar tantos, recargar sin red y conservar el puntaje. */
  async anotador(browser) {
    const page = await openPlayer(browser, 'player');
    await page.goto(`${BASE_URL}/anotador`);
    await expect(page.getByRole('heading', { name: /Anotador de fósforos/i })).toBeVisible();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await shot(page, 'anotador-vacio');
    await page.getByRole('button', { name: '+4' }).first().click();
    await page
      .getByRole('button', { name: /\+1 tanto/i })
      .first()
      .click();
    await expect(page.getByText('5 malas').first()).toBeVisible();
    await shot(page, 'cinco-tantos');
    await page.context().setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText('5 malas').first()).toBeVisible();
    await shot(page, 'recargado-sin-red');
    const stored = await page.evaluate(() => localStorage.getItem('truco_offline_scorer_v1'));
    return { stored: JSON.parse(stored) };
  },
};

const name = process.argv[2];
if (!journeys[name]) {
  console.error(`Recorridos: ${Object.keys(journeys).join(', ')} [--mobile] [--headed]`);
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ headless: !flags.has('--headed') });
const summary = { journey: name, viewport, startedAt: new Date().toISOString() };
try {
  summary.observed = await journeys[name](browser);
  summary.result = 'PASS';
} catch (error) {
  summary.result = 'FAIL';
  summary.error = error.message;
  const pages = browser.contexts().flatMap((c) => c.pages());
  for (const [i, page] of pages.entries()) {
    await shot(page, `fallo-${i}`).catch(() => undefined);
  }
  process.exitCode = 1;
} finally {
  await browser.close();
  for (const [player, received] of Object.entries(frames)) {
    if (received.length > 0) {
      writeFileSync(path.join(outDir, `ws-${player}.log`), received.join('\n'));
    }
  }
  Object.assign(summary, { steps, consoleErrors });
  writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(`${summary.result} ${name} → ${outDir}`);
  if (summary.error) console.log(summary.error.split('\n').slice(0, 8).join('\n'));
  if (consoleErrors.length > 0) console.log(`Errores de consola: ${consoleErrors.length}`);
}
