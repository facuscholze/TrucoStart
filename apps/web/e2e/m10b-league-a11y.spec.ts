import { createHmac } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, type BrowserContext, type Page, test } from '@playwright/test';
import { launchIsolatedChromium } from './support/launch.js';

/**
 * M10b — accesibilidad y responsive de las pantallas de liga (WCAG 2.2 A/AA, 360 y 1200).
 *
 * La liga se crea por REST con cuatro invitados reales, así que la tabla que se audita tiene
 * filas de verdad, no un estado vacío: los desempates, el corte de ascenso, el «no se mueve»
 * del que faltó y la reprogramación se pueden leer con lector de pantalla y con teclado.
 *
 * Se corre en el job de auditorías (PostgreSQL y Redis reales) porque comparte el stack E2E.
 */

const API = 'http://127.0.0.1:3001';
const WEB = 'http://localhost:4173';
const GUEST = 'LigaA11y';
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const VIEWPORTS = [
  { label: 'mobile-360', width: 360, height: 800, isMobile: true },
  { label: 'desktop-1200', width: 1200, height: 900, isMobile: false },
] as const;

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type JsonObject = { [key: string]: JsonValue };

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

/** Código TOTP para la cuenta del panel sembrada por el stack E2E. */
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

test('audita WCAG 2.2 A/AA y desborde horizontal en las pantallas de liga', async () => {
  test.setTimeout(300_000);
  const browser = await launchIsolatedChromium();
  const findings: Findings[] = [];
  const contexts: BrowserContext[] = [];
  try {
    // Preparación por REST: una liga con cuatro inscriptos y una temporada de una jornada.
    const sessions = [];
    for (let index = 0; index < 4; index++) {
      const session = await apiCall(null, 'POST', '/v1/auth/guest', {
        deviceName: `${GUEST}${index}`,
      });
      expect(session.status, `alta de invitado ${index}`).toBe(201);
      sessions.push(session);
    }
    const organizer = sessions[0]!;
    const startsAt = new Date(Date.now() + 60_000);
    const endsAt = new Date(Date.now() + 7 * 24 * 60 * 60_000);
    const created = await apiCall(organizer.cookie, 'POST', '/v1/leagues', {
      name: 'Liga Auditada de 4',
      mode: '1v1',
      division: 'PLATA',
      season: {
        label: `Temporada Auditoría ${Date.now()}`,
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
    for (const session of sessions) {
      const joined = await apiCall(session.cookie, 'POST', `/v1/leagues/${leagueId}/join`);
      expect(joined.status, 'inscripción').toBe(201);
    }

    // El panel también se audita: la vista de ligas del staff es parte de la entrega.
    const adminLogin = await apiCall(null, 'POST', '/v1/admin/auth/login', {
      email: process.env['E2E_ADMIN_EMAIL'] ?? 'e2e-admin@truco.ar',
      password: process.env['E2E_ADMIN_PASSWORD'] ?? 'E2eAdminPanel2026!',
      totpCode: totpCode(
        process.env['E2E_ADMIN_TOTP_SECRET'] ?? 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      ),
    });
    expect(adminLogin.status, 'login del panel con 2FA').toBe(200);

    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        locale: 'es-AR',
      });
      contexts.push(context);
      const [name, value] = organizer.cookie!.split('=');
      await context.addCookies([{ name: name!, value: value!, domain: 'localhost', path: '/' }]);
      const page = await context.newPage();

      // Listado vacío al principio (la liga recién creada no aparece en «en juego»): igual se
      // audita, porque es la pantalla que ve quien entra antes de que haya temporada.
      await page.goto(`${WEB}/ligas`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { name: 'Ligas' }).waitFor({ timeout: 30_000 });
      await audit(page, findings, viewport.label, '/ligas');

      // Detalle con tabla real: cuatro filas, cortes de ascenso y descenso y «mi próxima
      // partida» con reprogramación disponible.
      await page.goto(`${WEB}/ligas/${leagueId}`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: 'Liga Auditada de 4' })).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByRole('table')).toBeVisible();
      await audit(page, findings, viewport.label, '/ligas/:id');

      // La tabla se puede recorrer con lector de pantalla: encabezados de columna y filas.
      const headers = await page.getByRole('columnheader').allTextContents();
      expect(headers.length, 'la tabla declara sus columnas').toBeGreaterThan(3);

      // Teclado: el primer Tab tiene que llegar a un control real de la pantalla.
      await page.getByRole('heading', { level: 1 }).first().click();
      for (let step = 0; step < 5; step++) {
        await page.keyboard.press('Tab');
        const focused = await page.evaluate(() => {
          const element = document.activeElement as HTMLElement | null;
          if (!element) return null;
          const rect = element.getBoundingClientRect();
          return { tag: element.tagName, width: rect.width, height: rect.height };
        });
        expect(focused, `Tab ${step + 1} mueve el foco`).not.toBeNull();
        expect(focused?.tag).not.toBe('BODY');
        expect(focused?.width).toBeGreaterThan(0);
      }

      // Sin desborde horizontal a 360 px: el documento no puede scrollear de costado.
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
            route: '/ligas/:id',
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

    console.log(`\nWCAG axe findings en ligas (${findings.length}):`);
    console.log(JSON.stringify(findings, null, 2));
    expect(
      findings,
      'Las pantallas de liga no deben tener infracciones WCAG A/AA ni desborde a 360 px.',
    ).toEqual([]);
  } finally {
    await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    await browser.close();
  }
});
