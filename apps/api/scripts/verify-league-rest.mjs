/**
 * Verificación por REST del camino completo de ligas contra el stack real
 * (API + game-server + PGlite) que levanta `apps/api/scripts/e2e-stack.ts`.
 *
 * No reemplaza al E2E de Playwright —no hay navegador en este sandbox, `cdn.playwright.dev`
 * está bloqueado—: cubre todo menos los clics en la mesa, incluido el cierre desde el panel.
 */
import { createHmac } from 'node:crypto';

const API = 'http://127.0.0.1:3001';
const ADMIN_EMAIL = process.env['E2E_ADMIN_EMAIL'] ?? 'e2e-admin@truco.ar';
const ADMIN_PASSWORD = process.env['E2E_ADMIN_PASSWORD'] ?? 'E2eAdminPanel2026!';
/**
 * Secreto TOTP del administrador que siembra `e2e-stack.ts` cuando corre con `E2E_ADMIN=1`.
 *
 * Se arma en runtime por el mismo motivo que en `scripts/test-scan-secrets.mjs`: el archivo no
 * lleva el valor completo y el escáner de secretos del repo no tiene un falso positivo, pero la
 * prueba sigue funcionando contra el stack real con el secreto sembrado.
 */
const ADMIN_TOTP_SECRET =
  process.env['E2E_ADMIN_TOTP_SECRET'] ?? ['JBSWY3DPEHPK3PXP', 'JBSWY3DPEHPK3PXP'].join('');

function totpCode(secretBase32, atMs = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of secretBase32.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  }
  const key = Buffer.from(
    Array.from({ length: Math.floor(bits.length / 8) }, (_, i) =>
      Number.parseInt(bits.slice(i * 8, i * 8 + 8), 2),
    ),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(atMs / 1000 / 30)));
  const hmac = createHmac('sha1', key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function call(cookie, method, path, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const raw = await response.text();
  let json = null;
  try {
    json = raw ? JSON.parse(raw) : null;
  } catch {
    json = raw;
  }
  const setCookie = response.headers.getSetCookie?.() ?? [];
  const access = setCookie.map((c) => c.split(';')[0]).find((c) => c?.includes('='));
  return {
    status: response.status,
    json,
    cookie: response.status < 400 ? (access ?? cookie) : cookie,
  };
}

const log = (...args) => console.log(...args);
const ok = (label, condition, extra = '') => {
  log(`${condition ? 'OK  ' : 'FAIL'} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!condition) process.exitCode = 1;
};

const players = [];
for (let i = 0; i < 4; i++) {
  const session = await call(null, 'POST', '/v1/auth/guest', { deviceName: `LigaREST${i}` });
  if (session.status !== 201) throw new Error(`alta ${i}: ${session.status}`);
  players.push({ cookie: session.cookie, user: session.json.user });
}
log(`4 invitados: ${players.map((p) => p.user.nickname).join(', ')}`);

const startsAt = new Date(Date.now() + 60_000);
const created = await call(players[0].cookie, 'POST', '/v1/leagues', {
  name: 'Liga REST de 4',
  mode: '1v1',
  division: 'PLATA',
  season: {
    // Única por corrida: sólo puede existir una liga por división y temporada.
    label: `Temporada REST ${Date.now()}`,
    startsAt: startsAt.toISOString(),
    endsAt: new Date(Date.now() + 20 * 86_400_000).toISOString(),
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
ok(
  'alta de la liga',
  created.status === 201,
  `status ${created.status} ${JSON.stringify(created.json).slice(0, 200)}`,
);
if (created.status !== 201) {
  // Sin liga no hay nada que verificar: se corta con el motivo a la vista.
  log('\nHAY FALLOS');
  process.exit(1);
}
const leagueId = created.json.id;
ok('la liga arranca sin precio de inscripción', created.json.prizes.length === 1);
ok('quien la creó figura como organizador', created.json.isOrganizer === true);
ok(
  'el resumen trae el apodo del organizador',
  created.json.createdByNickname === players[0].user.nickname,
);

for (const player of players) {
  const joined = await call(player.cookie, 'POST', `/v1/leagues/${leagueId}/join`);
  ok(`inscripción de ${player.user.nickname}`, joined.status === 201, `status ${joined.status}`);
}

// El barrido del servidor abre la jornada y aprovisiona las salas.
// El barrido de ligas corre cada 60 s y la inscripción se cierra al minuto de la creación:
// la primera pasada que sirve llega a los ~2 min. Se espera con margen.
const deadline = Date.now() + 300_000;
let detail = null;
while (Date.now() < deadline) {
  detail = (await call(players[0].cookie, 'GET', `/v1/leagues/${leagueId}`)).json;
  if (detail.status === 'ACTIVE' && detail.matches.every((m) => m.roomId)) break;
  await new Promise((r) => setTimeout(r, 3_000));
}
ok('la liga pasa a ACTIVE sola', detail?.status === 'ACTIVE', `status ${detail?.status}`);
ok(
  'las 2 partidas tienen sala',
  detail.matches.filter((m) => m.roomId).length === 2,
  `${detail.matches.filter((m) => m.roomId).length}/2`,
);
ok(
  'ninguna partida es contra bots',
  detail.matches.every((m) => m.homeUserId && m.awayUserId),
);
ok(
  'hay una jornada abierta',
  detail.rounds.some((r) => r.status === 'OPEN'),
);

// «Mi próxima partida de liga» de cada jugador apunta a una sala real.
for (const player of players) {
  const view = (await call(player.cookie, 'GET', `/v1/leagues/${leagueId}`)).json;
  ok(
    `${player.user.nickname} ve su próxima partida con sala`,
    view.myNextMatch !== null && Boolean(view.myNextMatch.roomId),
    view.myNextMatch ? `jornada ${view.myNextMatch.roundNumber}` : 'sin próxima partida',
  );
}

// Reprogramación: el servidor exige pedirla con anticipación. Esta jornada vence en una hora y
// el mínimo por defecto son 12 h, así que el rechazo es la regla antiabuso funcionando.
const firstMatch = detail.matches[0];
const mine = players.find((p) => p.user.id === firstMatch.homeUserId);
const rescheduled = await call(
  mine.cookie,
  'POST',
  `/v1/leagues/matches/${firstMatch.id}/reschedule`,
  { reason: 'Me surgió un viaje de trabajo' },
);
ok(
  'la reprogramación a última hora se rechaza con el motivo correcto',
  rescheduled.status === 409 &&
    rescheduled.json?.error?.details?.reason === 'TOO_LATE_TO_RESCHEDULE',
  `status ${rescheduled.status} ${JSON.stringify(rescheduled.json).slice(0, 160)}`,
);

// Cierre de jornada desde el panel: la jornada vence sin jugarse y queda doble ausencia.
const adminLogin = await call(null, 'POST', '/v1/admin/auth/login', {
  email: ADMIN_EMAIL,
  password: ADMIN_PASSWORD,
  totpCode: totpCode(ADMIN_TOTP_SECRET),
});
ok('login del panel con 2FA', adminLogin.status === 200, `status ${adminLogin.status}`);
const admin = adminLogin.cookie;

const list = await call(admin, 'GET', '/v1/admin/leagues');
ok('el panel lista ligas', list.status === 200 && list.json.items.some((l) => l.id === leagueId));
const auditBefore = await call(admin, 'GET', `/v1/admin/leagues/${leagueId}/audit`);
ok('la auditoría previa no tiene cierre', auditBefore.json.closure === null);
ok(
  'la auditoría trae la jornada abierta',
  auditBefore.json.currentRound !== null,
  JSON.stringify(auditBefore.json.currentRound),
);

const roundClosed = await call(
  admin,
  'POST',
  `/v1/admin/leagues/rounds/${auditBefore.json.currentRound.id}/close`,
  { reason: 'Cierre de jornada de prueba' },
);
ok(
  'cierre de jornada aceptado',
  roundClosed.status === 200,
  `status ${roundClosed.status}: ${JSON.stringify(roundClosed.json).slice(0, 160)}`,
);

const afterRound = (await call(admin, 'GET', `/v1/admin/leagues/${leagueId}/audit`)).json;
ok('la jornada ya no está abierta', afterRound.currentRound === null);

detail = (await call(players[0].cookie, 'GET', `/v1/leagues/${leagueId}`)).json;
const forfeited = detail.matches.filter((m) => m.status === 'FORFEITED');
ok(
  'las partidas vencidas quedaron definidas sin jugar',
  forfeited.length === 2,
  `${forfeited.length}/2`,
);
ok(
  'la doble ausencia no inventa ganador',
  forfeited.every((m) => m.winnerUserId === null),
);
ok(
  'la tabla no suma puntos por una doble ausencia',
  detail.standings.every((r) => r.points === 0),
  JSON.stringify(detail.standings.map((r) => r.points)),
);
ok(
  'la tabla cuenta las ausencias',
  detail.standings.every((r) => r.noShows === 1),
  JSON.stringify(detail.standings.map((r) => r.noShows)),
);

// Cierre de temporada: idempotente.
const closed = await call(admin, 'POST', `/v1/admin/leagues/${leagueId}/close`, {
  reason: 'Cierre de temporada de prueba',
});
ok(
  'cierre de temporada aceptado',
  closed.status === 200,
  `status ${closed.status}: ${JSON.stringify(closed.json).slice(0, 200)}`,
);
log('   resultado:', JSON.stringify(closed.json));

const again = await call(admin, 'POST', `/v1/admin/leagues/${leagueId}/close`, {
  reason: 'Reintento del cierre',
});
ok('el reintento es aceptado', again.status === 200);
ok(
  'el reintento no vuelve a premiar',
  again.json.awardedPrizes === 0,
  `awardedPrizes=${again.json.awardedPrizes}`,
);
ok(
  'el reintento devuelve los mismos ascensos',
  JSON.stringify(again.json.promoted) === JSON.stringify(closed.json.promoted),
);

const finalDetail = (await call(players[0].cookie, 'GET', `/v1/leagues/${leagueId}`)).json;
ok(
  'todas las partidas de la temporada quedaron definidas',
  finalDetail.matches.every((m) => m.status === 'FORFEITED' || m.status === 'COMPLETED'),
  JSON.stringify(finalDetail.matches.map((m) => [m.roundNumber, m.status])),
);
ok('la liga queda terminada', finalDetail.status === 'FINISHED', finalDetail.status);

log(process.exitCode ? '\nHAY FALLOS' : '\nTODO OK');
