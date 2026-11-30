#!/usr/bin/env node
/**
 * Captura las pantallas de ligas (M10b, entrega 2) a 360 y 1200 px con fixtures locales.
 *
 * Igual que la captura de torneos: intercepta `/v1/**` y sirve respuestas con la forma del
 * contrato, sin tocar servicios externos. La liga que se ve es una temporada de PLATA en juego,
 * con una jornada abierta, la tabla con desempates explícitos y un movimiento proyectado — el
 * estado que hay que poder explicar con una imagen.
 */
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const OUT_DIR = path.join(REPO_ROOT, 'docs/screenshots');
const WEB_URL = 'http://127.0.0.1:4174';
const VIEWPORTS = [
  { suffix: '360', width: 360, height: 900, isMobile: true, reducedMotion: 'reduce' },
  { suffix: '1200', width: 1200, height: 1000, isMobile: false, reducedMotion: 'no-preference' },
];
const USER_ID = '019a7e40-0000-7000-8000-0000000000b1';
const LEAGUE_ID = '019a7e40-0000-7000-8000-00000000a001';
const FINISHED_LEAGUE_ID = '019a7e40-0000-7000-8000-00000000a002';
const OPEN_LEAGUE_ID = '019a7e40-0000-7000-8000-00000000a003';
const children = [];

function launch() {
  const child = spawn(
    'corepack',
    [
      'pnpm',
      '--filter',
      '@truco/web',
      'exec',
      'vite',
      'preview',
      '--host',
      '0.0.0.0',
      '--port',
      '4174',
    ],
    {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '0' },
    },
  );
  child.stdout.on('data', (data) => console.log(`[web] ${data.toString().trim()}`));
  child.stderr.on('data', (data) => console.error(`[web] ${data.toString().trim()}`));
  children.push(child);
}

function stopChildren() {
  for (const child of children) if (!child.killed) child.kill('SIGTERM');
}

async function waitForHttp(url, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // Vite preview todavía está arrancando.
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`No inició Vite preview en ${url}`);
}

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    process.env.AWS_LAMBDA_JS_RUNTIME = process.env.AWS_LAMBDA_JS_RUNTIME ?? 'nodejs22.x';
    const sparticuz = (await import('@sparticuz/chromium')).default;
    const executablePath = await sparticuz.executablePath();
    const args = sparticuz.args.filter(
      (arg) => arg !== '--single-process' && arg !== '--no-zygote',
    );
    return await chromium.launch({ executablePath, args, headless: true, env: { ...process.env } });
  }
}

const me = {
  user: {
    id: USER_ID,
    email: null,
    emailVerified: false,
    nickname: 'TanaDelSur',
    isGuest: false,
    role: 'PLAYER',
    status: 'ACTIVE',
    createdAt: '2025-08-01T10:00:00.000Z',
  },
  profile: {
    avatarId: 'mate-classic',
    level: 4,
    xp: 735,
    bio: '',
    settings: {
      soundEnabled: true,
      animationsReduced: false,
      confirmCalls: false,
      historyVisibility: 'FRIENDS',
      statsVisibility: 'FRIENDS',
      presenceVisibility: 'FRIENDS',
    },
  },
};

const summary = {
  id: LEAGUE_ID,
  name: 'Liga del Club Atlético',
  mode: '1v1',
  division: 'PLATA',
  status: 'ACTIVE',
  official: false,
  seasonLabel: 'Temporada 2026',
  startsAt: '2026-11-20T21:00:00.000Z',
  endsAt: '2026-12-20T23:00:00.000Z',
  rulesetCode: 'ar-corto-15-flor-v1',
  targetScore: 15,
  florEnabled: true,
  turnTimeoutMs: 25_000,
  capacity: 16,
  participantCount: 6,
  currentRound: 2,
  registrationClosesAt: '2026-11-19T21:00:00.000Z',
  finishedAt: null,
  createdByNickname: 'MartaModera',
  isParticipant: true,
  isOrganizer: false,
  prizes: [
    { position: 1, coins: 400, cosmeticId: null, cosmeticName: 'Faja de campeón' },
    { position: 2, coins: 150, cosmeticId: null, cosmeticName: null },
    { position: 3, coins: 50, cosmeticId: null, cosmeticName: null },
  ],
};

/** Tabla con dos desempates reales y un jugador que todavía no puede ascender. */
const standings = [
  {
    position: 1,
    userId: '019a7e40-0000-7000-8000-0000000000b2',
    nickname: 'MateAmargo',
    status: 'ACTIVE',
    played: 4,
    playedReal: 4,
    wins: 3,
    losses: 1,
    noShows: 0,
    points: 9,
    scoreFor: 58,
    scoreAgainst: 41,
    scoreDifference: 17,
    seed: 2,
    decidedBy: null,
    movement: 'PROMOTION',
    eligibleToMove: true,
  },
  {
    position: 2,
    userId: USER_ID,
    nickname: 'TanaDelSur',
    status: 'ACTIVE',
    played: 4,
    playedReal: 4,
    wins: 3,
    losses: 1,
    noShows: 0,
    points: 9,
    scoreFor: 56,
    scoreAgainst: 44,
    scoreDifference: 12,
    seed: 1,
    decidedBy: 'SCORE_DIFFERENCE',
    movement: 'PROMOTION',
    eligibleToMove: true,
  },
  {
    position: 3,
    userId: '019a7e40-0000-7000-8000-0000000000b3',
    nickname: 'LaViejaEscuela',
    status: 'ACTIVE',
    played: 4,
    playedReal: 4,
    wins: 2,
    losses: 2,
    noShows: 0,
    points: 6,
    scoreFor: 47,
    scoreAgainst: 45,
    scoreDifference: 2,
    seed: 3,
    decidedBy: null,
    movement: 'NONE',
    eligibleToMove: true,
  },
  {
    position: 4,
    userId: '019a7e40-0000-7000-8000-0000000000b4',
    nickname: 'CantoFirme',
    status: 'ACTIVE',
    played: 4,
    playedReal: 3,
    wins: 2,
    losses: 2,
    noShows: 1,
    points: 6,
    scoreFor: 44,
    scoreAgainst: 49,
    scoreDifference: -5,
    seed: 4,
    decidedBy: 'FEWER_NO_SHOWS',
    movement: 'RELEGATION',
    eligibleToMove: true,
  },
  {
    position: 5,
    userId: '019a7e40-0000-7000-8000-0000000000b5',
    nickname: 'FlorDePalo',
    status: 'ACTIVE',
    played: 4,
    playedReal: 4,
    wins: 1,
    losses: 3,
    noShows: 0,
    points: 3,
    scoreFor: 38,
    scoreAgainst: 55,
    scoreDifference: -17,
    seed: 5,
    decidedBy: null,
    movement: 'RELEGATION',
    eligibleToMove: true,
  },
  {
    position: 6,
    userId: '019a7e40-0000-7000-8000-0000000000b6',
    nickname: 'EnvidoFiel',
    status: 'ACTIVE',
    played: 2,
    playedReal: 0,
    wins: 0,
    losses: 0,
    noShows: 2,
    points: 0,
    scoreFor: 0,
    scoreAgainst: 0,
    scoreDifference: 0,
    seed: 6,
    decidedBy: null,
    movement: 'NONE',
    // Faltó a todo: la pantalla dice que no se mueve, en vez de dejarlo último y descendido.
    eligibleToMove: false,
  },
];

const rounds = [
  {
    id: '019a7e40-0000-7000-8000-00000000c001',
    number: 1,
    status: 'CLOSED',
    startsAt: '2026-11-20T21:00:00.000Z',
    deadlineAt: '2026-11-23T21:00:00.000Z',
    closedAt: '2026-11-23T21:05:00.000Z',
  },
  {
    id: '019a7e40-0000-7000-8000-00000000c002',
    number: 2,
    status: 'OPEN',
    startsAt: '2026-11-27T21:00:00.000Z',
    deadlineAt: '2026-11-30T21:00:00.000Z',
    closedAt: null,
  },
  {
    id: '019a7e40-0000-7000-8000-00000000c003',
    number: 3,
    status: 'SCHEDULED',
    startsAt: '2026-12-04T21:00:00.000Z',
    deadlineAt: '2026-12-07T21:00:00.000Z',
    closedAt: null,
  },
];

const match = (overrides) => ({
  roundNumber: 1,
  status: 'SCHEDULED',
  homeUserId: null,
  homeNickname: null,
  awayUserId: null,
  awayNickname: null,
  homeScore: null,
  awayScore: null,
  winnerUserId: null,
  forfeitReason: null,
  roomId: null,
  deadlineAt: null,
  reschedulesUsed: 0,
  maxReschedules: 2,
  canReschedule: false,
  isMine: false,
  ...overrides,
});

const myNextMatch = match({
  id: '019a7e40-0000-7000-8000-00000000d002',
  roundNumber: 2,
  status: 'READY',
  homeUserId: USER_ID,
  homeNickname: 'TanaDelSur',
  awayUserId: '019a7e40-0000-7000-8000-0000000000b3',
  awayNickname: 'LaViejaEscuela',
  roomId: '019a7e40-0000-7000-8000-00000000e002',
  deadlineAt: '2026-11-30T21:00:00.000Z',
  reschedulesUsed: 1,
  canReschedule: true,
  isMine: true,
});

const matches = [
  match({
    id: '019a7e40-0000-7000-8000-00000000d001',
    roundNumber: 1,
    status: 'COMPLETED',
    homeUserId: USER_ID,
    homeNickname: 'TanaDelSur',
    awayUserId: '019a7e40-0000-7000-8000-0000000000b5',
    awayNickname: 'FlorDePalo',
    homeScore: 15,
    awayScore: 9,
    winnerUserId: USER_ID,
    isMine: true,
  }),
  myNextMatch,
  match({
    id: '019a7e40-0000-7000-8000-00000000d003',
    roundNumber: 2,
    status: 'FORFEITED',
    homeUserId: '019a7e40-0000-7000-8000-0000000000b6',
    homeNickname: 'EnvidoFiel',
    awayUserId: '019a7e40-0000-7000-8000-0000000000b4',
    awayNickname: 'CantoFirme',
    forfeitReason: 'DOUBLE_NO_SHOW',
    deadlineAt: '2026-11-28T21:00:00.000Z',
  }),
];

const detail = {
  ...summary,
  promotion: { promotions: 2, relegations: 2, minMatchesToMove: 2 },
  schedule: {
    format: 'ROUNDS',
    rounds: 5,
    daysBetweenRounds: 7,
    roundWindowHours: 72,
    maxReschedulesPerMatch: 2,
    rescheduleMinHoursBeforeDeadline: 12,
    rescheduleExtensionHours: 48,
  },
  standings,
  rounds,
  matches,
  myNextMatch,
  nextRoundStartsAt: '2026-12-04T21:00:00.000Z',
  myProjectedMovement: 'PROMOTION',
};

const list = {
  nextCursor: null,
  items: [
    summary,
    {
      ...summary,
      id: FINISHED_LEAGUE_ID,
      name: 'Liga de Verano',
      seasonLabel: 'Temporada 2026 · 1.ª mitad',
      division: 'ORO',
      status: 'FINISHED',
      participantCount: 12,
      currentRound: null,
      finishedAt: '2026-11-15T23:00:00.000Z',
      isParticipant: false,
      prizes: [{ position: 1, coins: 600, cosmeticId: null, cosmeticName: null }],
    },
    {
      ...summary,
      id: OPEN_LEAGUE_ID,
      name: 'Liga del Barrio 2v2',
      mode: '2v2',
      division: 'BRONCE',
      status: 'REGISTRATION',
      participantCount: 4,
      currentRound: null,
      official: true,
      isParticipant: false,
      prizes: [{ position: 1, coins: 200, cosmeticId: null, cosmeticName: 'Chamanto azul' }],
    },
  ],
};

async function fulfillJson(route, status, body) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installFixtures(page) {
  await page.routeWebSocket('**/lobby-socket.io/**', (socket) => {
    socket.close({ code: 1000, reason: 'Captura local sin tiempo real.' });
  });
  await page.route('**/v1/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/v1/legal') {
      return fulfillJson(route, 200, {
        minAge: 18,
        draft: true,
        banner: 'BORRADOR, PENDIENTE DE REVISIÓN LEGAL',
        documents: [],
      });
    }
    if (pathname === '/v1/me') return fulfillJson(route, 200, me);
    if (pathname === '/v1/me/progression') {
      return fulfillJson(route, 200, {
        level: 4,
        xpTotal: 735,
        xpInLevel: 35,
        xpForNextLevel: 250,
        levelProgress: 0.14,
        wallet: {
          balance: 26,
          currencyType: 'VIRTUAL_COIN',
          hasEconomicValue: false,
          playerTransfersEnabled: false,
          moneyPurchasesEnabled: false,
        },
        achievements: [],
        missions: [],
        notifications: [],
      });
    }
    if (pathname === '/v1/leagues') return fulfillJson(route, 200, list);
    if (pathname === `/v1/leagues/${LEAGUE_ID}`) return fulfillJson(route, 200, detail);
    if (pathname === '/v1/auth/ws-ticket') {
      return fulfillJson(route, 200, {
        ticket: 'm10b-screenshot-ticket'.padEnd(32, 'x'),
        expiresAt: Date.now() + 30_000,
      });
    }
    return fulfillJson(route, 404, {
      error: { code: 'NOT_FOUND', message: 'Fixture no encontrado' },
    });
  });
}

async function capture(page, viewport, routePath, fileSuffix, readyText) {
  await page.goto(`${WEB_URL}${routePath}`);
  await page.getByText(readyText, { exact: false }).first().waitFor({ timeout: 20_000 });
  if (viewport.isMobile) {
    // Igual que en las capturas de torneos: la barra inferior fija taparía una fila de la
    // tabla. Se la deja en flujo para que la imagen muestre el contenido real.
    await page.addStyleTag({
      content:
        'header { position: static !important; } div.fixed.bottom-0 { position: static !important; }',
    });
    await page.evaluate(() => {
      const bar = document.querySelector('div.fixed.bottom-0');
      if (bar && bar.parentElement) bar.parentElement.appendChild(bar);
    });
  }
  await page.waitForTimeout(350);
  // Un desborde horizontal del documento invalida la captura: se falla en vez de publicar una
  // imagen que muestra un layout roto.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  if (overflow > 1) {
    throw new Error(`Desborde de ${overflow}px en ${routePath} a ${viewport.width}px`);
  }
  const file = path.join(OUT_DIR, `m10b-ligas-${fileSuffix}-${viewport.suffix}.png`);
  await page.screenshot({ path: file, fullPage: true });
  console.log(`✓ ${path.relative(REPO_ROOT, file)} (${viewport.width}px)`);
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  launch();
  let browser;
  try {
    await waitForHttp(WEB_URL);
    browser = await launchBrowser();
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        isMobile: viewport.isMobile,
        hasTouch: viewport.isMobile,
        deviceScaleFactor: 2,
        locale: 'es-AR',
        reducedMotion: viewport.reducedMotion,
      });
      const page = await context.newPage();
      page.on('pageerror', (error) => console.error(`[pageerror] ${error.message}`));
      await installFixtures(page);

      await capture(page, viewport, '/ligas', 'lista', 'Liga del Club Atlético');
      await capture(page, viewport, `/ligas/${LEAGUE_ID}`, 'detalle', 'Mi próxima partida');
      await context.close();
    }
  } finally {
    await browser?.close();
    stopChildren();
  }
}

main().catch((error) => {
  console.error(error);
  stopChildren();
  process.exit(1);
});
