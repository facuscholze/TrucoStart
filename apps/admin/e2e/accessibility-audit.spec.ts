import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Browser } from '@playwright/test';
import { generateTotpCode } from '../../api/src/modules/admin/security/totp.js';
import { launchIsolatedChromium } from '../../web/e2e/support/launch.js';

const ADMIN_BASE = 'http://localhost:5174';
const API_BASE = 'http://127.0.0.1:3001';
// Administrador propio: el otro spec usa `e2e-admin` y el servidor no acepta un TOTP repetido.
const ADMIN_EMAIL = 'e2e-admin-a11y@truco.ar';
const ADMIN_PASSWORD = 'E2eAdminPanel2026!';
const ADMIN_TOTP_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const REPORTER_EMAIL = 'e2e-reporter@truco.ar';
const PLAYER_PASSWORD = 'JugadorE2E2026!';
const TARGET_ID = '019a7e40-0000-7000-8000-0000000000e3';
const MATCH_ID = '019a7e40-0000-7000-8000-0000000000e1';
const TOURNAMENT_NAME = 'Copa auditoría a11y admin';
const LEAGUE_NAME = 'Liga auditoría a11y admin';
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const MOBILE = { label: 'mobile-360', width: 360, height: 800, isMobile: true } as const;
const TABLET = { label: 'tablet-768', width: 768, height: 1024, isMobile: false } as const;
const DESKTOP = { label: 'desktop-1200', width: 1200, height: 900, isMobile: false } as const;

test('audita el panel admin — WCAG 2.2 A/AA, teclado y responsive', async ({ playwright }) => {
  test.setTimeout(240_000);
  const reporter = await playwright.request.newContext();
  let browser: Browser | undefined;
  const findings: Array<{
    viewport: string;
    route: string;
    id: string;
    impact: string | null;
    description: string;
    count: number;
    examples: string[];
  }> = [];

  try {
    await loginPlayer(reporter, REPORTER_EMAIL);
    const reportResponse = await reporter.post(`${API_BASE}/v1/me/reports`, {
      data: {
        targetUserId: TARGET_ID,
        reasonCode: 'COLLUSION',
        details: `Auditoría WCAG admin ${Date.now()}`,
        matchId: MATCH_ID,
      },
    });
    expect(reportResponse.status(), await reportResponse.text()).toBe(201);

    await ensureLeagueRow(reporter);

    browser = await launchIsolatedChromium();
    const context = await browser.newContext({
      viewport: { width: MOBILE.width, height: MOBILE.height },
      isMobile: true,
      hasTouch: true,
      locale: 'es-AR',
    });
    const page = await context.newPage();
    let currentViewport = MOBILE;
    const scan = async (route: string) => {
      await page.waitForTimeout(150);
      const result = await new AxeBuilder({ page }).withTags([...WCAG_TAGS]).analyze();
      for (const violation of result.violations) {
        findings.push({
          viewport: currentViewport.label,
          route,
          id: violation.id,
          impact: violation.impact,
          description: violation.help,
          count: violation.nodes.length,
          examples: violation.nodes
            .slice(0, 3)
            .map((node) => [node.target.join(' '), node.failureSummary ?? ''].join(' — ')),
        });
      }
      if (currentViewport.isMobile) {
        const overflow = await page.evaluate(() => ({
          width: document.documentElement.scrollWidth,
          viewport: document.documentElement.clientWidth,
        }));
        if (overflow.width > overflow.viewport + 1) {
          findings.push({
            viewport: currentViewport.label,
            route,
            id: 'horizontal-overflow',
            impact: 'serious',
            description: `Document width ${overflow.width}px exceeds viewport ${overflow.viewport}px`,
            count: 1,
            examples: [],
          });
        }
      }
    };

    await page.goto(ADMIN_BASE, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Ingreso con 2FA' }).waitFor();
    await scan('login');

    const loginFocusableCount = await page.evaluate(
      () =>
        Array.from(
          document.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((element) => element.getClientRects().length > 0).length,
    );
    expect(loginFocusableCount).toBeGreaterThan(0);
    for (let step = 0; step < Math.min(8, loginFocusableCount); step++) {
      await page.keyboard.press('Tab');
      const focused = await page.evaluate(() => {
        const element = document.activeElement as HTMLElement | null;
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        return { tag: element.tagName, width: rect.width, height: rect.height };
      });
      expect(focused?.tag, `Tab ${step + 1} debe alcanzar un control admin`).not.toBe('BODY');
      expect(focused?.width).toBeGreaterThan(0);
      expect(focused?.height).toBeGreaterThan(0);
    }

    for (const viewport of [TABLET, DESKTOP] as const) {
      currentViewport = viewport;
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await scan('login');
    }

    await page.getByLabel('Email').fill(ADMIN_EMAIL);
    await page.getByLabel('Contraseña').fill(ADMIN_PASSWORD);
    await page
      .getByLabel('Código 2FA (TOTP)')
      .fill(generateTotpCode(ADMIN_TOTP_SECRET, Date.now()));
    const adminLoginResponse = page.waitForResponse((response) =>
      response.url().endsWith('/v1/admin/auth/login'),
    );
    await page.getByRole('button', { name: 'Ingresar al panel' }).click();
    const loginResponse = await adminLoginResponse;
    if (!loginResponse.ok()) {
      throw new Error(
        `Admin login rejected (${loginResponse.status()}): ${await loginResponse.text()}`,
      );
    }
    await page.getByRole('heading', { name: 'Pulso de la comunidad' }).waitFor({ timeout: 30_000 });

    const reportsNavigation = page.getByRole('button', { name: 'Reportes', exact: true });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    let reportsReachedByTab = false;
    for (let step = 0; step < 20; step++) {
      await page.keyboard.press('Tab');
      if (await reportsNavigation.evaluate((element) => element === document.activeElement)) {
        reportsReachedByTab = true;
        break;
      }
    }
    expect(reportsReachedByTab, 'La navegación admin debe ser alcanzable con Tab').toBe(true);
    await page.keyboard.press('Enter');
    await page.getByText('Cola de reportes', { exact: true }).waitFor();

    for (const viewport of [DESKTOP, TABLET, MOBILE] as const) {
      currentViewport = viewport;
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
      await page.getByRole('heading', { name: 'Pulso de la comunidad' }).waitFor();
      await scan('dashboard');

      await page.getByRole('button', { name: 'Reportes', exact: true }).click();
      await page.getByText('Cola de reportes', { exact: true }).waitFor();
      await scan('reportes');
      await page.getByRole('button', { name: 'Abrir caso' }).first().click();
      await page.getByLabel('Motivo del acceso').waitFor();
      await scan('detalle-de-reporte');
      await page.getByLabel('Motivo del acceso').fill('Auditoría WCAG del replay');
      await page.getByRole('button', { name: 'Abrir replay auditado' }).click();
      await page.getByRole('heading', { name: 'Replay de la partida' }).waitFor();
      await scan('replay-de-partida');

      await page.getByRole('button', { name: 'Usuarios', exact: true }).click();
      await page.getByText('Búsqueda por apodo o email.', { exact: false }).waitFor();
      await scan('usuarios');
      const userDetails = page.getByRole('button', { name: 'Ver ficha' }).first();
      if (await userDetails.isVisible().catch(() => false)) {
        await userDetails.click();
        await page.getByRole('button', { name: /Volver a usuarios/i }).waitFor();
        await scan('ficha-de-usuario');
      }

      // Se espera el contenido de cada vista: auditar el estado de carga no mide nada.
      for (const [label, section, content] of [
        ['fair-play', 'Fair play', page.getByText('partida 1', { exact: true })],
        [
          'gamificacion',
          'Gamificación',
          page.getByRole('heading', { name: /Progresión simbólica/ }),
        ],
        ['auditoria', 'Auditoría', page.getByText('ADMIN_REPLAY_ACCESSED').first()],
        ['torneos', 'Torneos', page.getByText(TOURNAMENT_NAME, { exact: true })],
        ['ligas', 'Ligas', page.getByText(LEAGUE_NAME, { exact: true })],
      ] as const) {
        await page.getByRole('button', { name: section, exact: true }).click();
        await content.waitFor();
        await scan(label);
      }

      // Seguimos en Ligas. La auditoría de la liga y el cuadro del torneo son tarjetas que
      // se abren desde la fila: sin abrirlas, axe no ve sus textos de contraste bajo.
      await page
        .getByRole('row')
        .filter({ hasText: LEAGUE_NAME })
        .getByRole('button', { name: 'Ver auditoría' })
        .click();
      await page.getByRole('heading', { name: 'Auditoría de la liga' }).waitFor();
      await page.getByText('Todavía sin cerrar', { exact: true }).waitFor();
      await scan('liga-auditoria');
      await page.getByRole('button', { name: 'Cerrar', exact: true }).click();

      await page.getByRole('button', { name: 'Torneos', exact: true }).click();
      await page
        .getByRole('listitem')
        .filter({ hasText: TOURNAMENT_NAME })
        .getByRole('button', { name: 'Abrir cuadro' })
        .click();
      await page.getByText(/ronda 1 · cruce 1/).waitFor();
      await scan('torneo-cuadro');
      await page.getByRole('button', { name: 'Cerrar detalle' }).click();
    }

    const responsiveWidths = [320, 360, 390, 768, 1024, 1200, 1440] as const;
    const responsiveSections = [
      ['Dashboard', /Pulso de la comunidad/],
      ['Reportes', /Cola de reportes/],
      ['Usuarios', /Usuarios/],
      ['Fair play', /Integridad competitiva/],
      ['Gamificación', /Progresión simbólica/],
      ['Auditoría', /Auditoría/],
    ] as const;
    let responsiveCombinationCount = 0;
    for (const width of responsiveWidths) {
      currentViewport = {
        label: `layout-${width}`,
        width,
        height: 900,
        isMobile: width < 768,
      };
      await page.setViewportSize({ width, height: 900 });
      for (const [buttonName, expectedHeading] of responsiveSections) {
        await page.getByRole('button', { name: buttonName, exact: true }).click();
        await page.getByRole('heading', { name: expectedHeading }).first().waitFor();
        const dimensions = await page.evaluate(() => ({
          pageWidth: document.documentElement.scrollWidth,
          viewportWidth: document.documentElement.clientWidth,
        }));
        expect(
          dimensions.pageWidth,
          `${buttonName} desborda a ${width}px (documento ${dimensions.pageWidth}px, viewport ${dimensions.viewportWidth}px)`,
        ).toBeLessThanOrEqual(dimensions.viewportWidth + 1);
        responsiveCombinationCount += 1;
      }
    }
    console.log(
      `Responsive admin layout audit: ${responsiveCombinationCount} section/viewport combinations, 0 overflow.`,
    );

    await context.close();
  } finally {
    await reporter.dispose();
    await browser?.close();
  }

  console.log(`\nWCAG admin findings (${findings.length} total):`);
  console.log(JSON.stringify(findings, null, 2));
  expect(
    findings,
    'El panel admin no debe tener infracciones WCAG A/AA ni overflow en 360 px.',
  ).toEqual([]);
});

/**
 * El torneo con cuadro lo siembra `e2e-stack.ts`; la liga se crea por la API pública.
 * Idempotente: una corrida repetida sobre el mismo stack reutiliza la que ya existe.
 */
async function ensureLeagueRow(ctx: APIRequestContext): Promise<void> {
  const leagues = await ctx.get(`${API_BASE}/v1/leagues`);
  expect(leagues.status(), await leagues.text()).toBe(200);
  const leagueList = (await leagues.json()) as { items: Array<{ name: string }> };
  if (!leagueList.items.some((item) => item.name === LEAGUE_NAME)) {
    const day = 24 * 60 * 60_000;
    const created = await ctx.post(`${API_BASE}/v1/leagues`, {
      data: {
        name: LEAGUE_NAME,
        mode: '1v1',
        division: 'PLATA',
        season: {
          label: 'Temporada a11y',
          startsAt: new Date(Date.now() + 7 * day).toISOString(),
          endsAt: new Date(Date.now() + 37 * day).toISOString(),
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
        registrationMinutes: 10_080,
        prizes: [{ position: 1, coins: 100, cosmeticId: null }],
        official: false,
      },
    });
    expect(created.status(), await created.text()).toBe(201);
  }
}

async function loginPlayer(ctx: APIRequestContext, email: string): Promise<void> {
  const response = await ctx.post(`${API_BASE}/v1/auth/login`, {
    data: { email, password: PLAYER_PASSWORD },
  });
  expect(response.status(), await response.text()).toBe(200);
}
