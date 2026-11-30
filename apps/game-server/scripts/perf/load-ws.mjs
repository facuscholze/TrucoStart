/**
 * Prueba de carga WS (Node.js + socket.io-client) para Mesa de Truco (M8b).
 *
 * Simula `ROOMS` partidas 1v1 con acciones reales (join → ready → play) y
 * reconexiones. Mide la latencia p95 de un broadcast de acción (table.ready),
 * el uso de memoria RSS y el número de conexiones concurrentes.
 *
 * Se apoya en los adaptadores en memoria del sandbox (InMemoryGameStore) si
 * REDIS_URL/API_URL no están definidos; en CI corre con Redis + PostgreSQL
 * reales (ver `.github/workflows/perf.yml`).
 *
 * M10c agrega el escenario de espectadores: `SPECTATORS_PER_ROOM` espectadores por sala mirando
 * con el retraso real del producto. Mide el costo de la audiencia sobre el **mismo** servidor y las
 * mismas acciones, para responder con un número y no con una estimación a «¿el game-server se
 * degrada con muchos espectadores?».
 *
 * Uso:
 *   ROOMS=50 ACTIONS=20 node scripts/perf/load-ws.js
 *   ROOMS=20 ACTIONS=10 SPECTATORS_PER_ROOM=10 node scripts/perf/load-ws.js
 */
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { io as createClient } from 'socket.io-client';
import { AR_STANDARD_V1 } from '@truco/engine';
import { signWsAuthTicket } from '@truco/shared';
import { createGameServer } from '../../src/server.js';

const SECRET = 'perf-load-ws-fixture-key-32-chars-min!!';
const ROOMS = Number(process.env['ROOMS'] ?? 50);
const ACTIONS = Number(process.env['ACTIONS'] ?? 30);
const SPECTATORS_PER_ROOM = Number(process.env['SPECTATORS_PER_ROOM'] ?? 0);
/** Retraso de la transmisión en el benchmark: 1 s, para poder medirlo sin esperar 60 s. */
const SPECTATOR_DELAY_SECONDS = Number(process.env['SPECTATOR_DELAY_SECONDS'] ?? 1);

let readyToggle = false;
/** Contador de snapshots de espectador recibidos (escenario M10c). */
let spectatorSnapshots = 0;
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? 0;
}
function round(n) {
  return Math.round(n * 100) / 100;
}

async function connectClient(port, index, extraClaims = {}) {
  const userId =
    extraClaims.userId ?? `019a7e40-perf-7000-8000-${String(100_000 + index).padStart(12, '0')}`;
  const token = signWsAuthTicket(
    {
      jti: randomUUID(),
      userId,
      sessionId: `s-perf-${index}`,
      nickname: `P${index}`,
      exp: Date.now() + 600_000,
      ...(extraClaims.spectatorRoomId
        ? {
            spectatorRoomId: extraClaims.spectatorRoomId,
            spectatorPolicy: extraClaims.spectatorPolicy ?? 'PUBLIC_TABLE',
          }
        : {}),
    },
    SECRET,
  );
  const socket = createClient(`http://127.0.0.1:${port}`, {
    transports: ['websocket'],
    auth: { token },
    reconnection: false,
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('connect timeout')), 5_000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('connect_error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
  return { socket, userId };
}

function send(socket, type, payload) {
  const eventId = randomUUID();
  socket.emit('envelope', { eventId, ts: Date.now(), type, payload });
  return eventId;
}

/**
 * Conecta un espectador: ticket con `spectatorRoomId` y contador de snapshots recibidos.
 *
 * En el `game-server` un espectador es un socket más del mismo proceso, así que si el costo por
 * espectador fuera alto, la latencia de las acciones de los jugadores lo mostraría en el p95.
 */
async function connectSpectator(port, index, roomId) {
  const userId = `019a7e40-perf-7000-8000-${String(900_000 + index).padStart(12, '0')}`;
  const client = await connectClient(port, index, {
    userId,
    spectatorRoomId: roomId,
    spectatorPolicy: 'PUBLIC_TABLE',
  });
  client.socket.on('envelope', (raw) => {
    if (raw && raw.type === 'spectator.snapshot') spectatorSnapshots++;
  });
  return client;
}

async function measureReady(client, roomId) {
  const start = performance.now();
  readyToggle = !readyToggle;
  await new Promise((resolve, reject) => {
    // Este benchmark satura salas a propósito: el `game-server` responde con `error`
    // `RATE_LIMITED` cuando la ventana se llena. Contarlo como fallo de latencia sería medir el
    // rate limit, no el costo de la acción, así que se resuelve como no medido.
    const timer = setTimeout(() => reject(new Error('timeout')), 800);
    const onEnv = (env) => {
      if (env?.type === 'error' && String(env.payload?.code) === 'RATE_LIMITED') {
        clearTimeout(timer);
        client.off('envelope', onEnv);
        reject(new Error('RATE_LIMITED'));
        return;
      }
      if (env?.type !== 'table.state') return;
      clearTimeout(timer);
      client.off('envelope', onEnv);
      resolve();
    };
    client.on('envelope', onEnv);
    send(client, 'table.ready', { roomId, ready: readyToggle });
  });
  return performance.now() - start;
}

async function main() {
  const server = createGameServer({
    sessionSecret: SECRET,
    internalSecret: SECRET,
    seedEncryptionKey: SECRET,
    allowAdHocRooms: false,
    idleSweepIntervalMs: 0,
    maxConnectionsPerUser: 25,
    maxConnectionsPerIp: 10_000,
    rateLimiter: { windowMs: 60_000, actionMax: 10_000, chatMax: 1_000, tableMax: 1_000 },
  });
  const port = await server.listen(0, '127.0.0.1');
  const memBefore = process.memoryUsage();
  const latencies = [];
  const clients = [];
  const spectators = [];
  let failed = 0;

  try {
    const rssStart = process.memoryUsage().rss;

    // Provision rooms and connect clients
    for (let r = 0; r < ROOMS; r++) {
      const roomId = `019a7e40-perf-7000-8000-${String(200_000 + r).padStart(12, '0')}`;
      await server.provisionRoom({
        roomId,
        mode: '1v1',
        visibility: 'PRIVATE',
        rulesetCode: 'ar-standard-v1',
        ruleset: AR_STANDARD_V1,
        targetScore: 15,
        florEnabled: false,
        turnTimeoutMs: 30_000,
      });
      const a = await connectClient(port, r * 2);
      const b = await connectClient(port, r * 2 + 1);
      send(a.socket, 'table.join', { roomId });
      send(b.socket, 'table.join', { roomId });
      clients.push(a, b);

      if (SPECTATORS_PER_ROOM > 0) {
        // La API decide la política y abre la ventana; acá se hace lo mismo sin la API.
        await server.roomManager.setSpectatorAccess(
          roomId,
          'PUBLIC_TABLE',
          SPECTATOR_DELAY_SECONDS,
        );
        for (let s = 0; s < SPECTATORS_PER_ROOM; s++) {
          const spectator = await connectSpectator(port, r * 1_000 + s, roomId);
          spectators.push(spectator);
        }
      }
    }

    // Wait for joins to settle
    await new Promise((r) => setTimeout(r, 500));

    // Warmup
    for (const c of clients.slice(0, Math.min(clients.length, 20))) {
      try {
        await measureReady(c.socket, `warmup-${Math.random()}`);
      } catch {
        /* noop */
      }
    }

    // Measure
    const start = performance.now();
    for (const c of clients) {
      for (let a = 0; a < ACTIONS; a++) {
        // Pausa entre acciones para no medir el límite de tabla (10 eventos/10 s por socket).
        await new Promise((resolve) => setTimeout(resolve, 250));
        const rid = `019a7e40-perf-7000-8000-${String(200_000 + Math.floor(clients.indexOf(c) / 2)).padStart(12, '0')}`;
        try {
          latencies.push(await measureReady(c.socket, rid));
        } catch {
          failed++;
        }
      }
    }
    const elapsed = performance.now() - start;
    const memAfter = process.memoryUsage();
    const sorted = [...latencies].sort((a, b) => a - b);
    const active = server.roomManager.getActiveRoomCount();
    const conns = server.metrics?.snapshot(server.roomManager.getStatusCounts()).wsConnections ?? 0;

    const report = {
      measuredAt: new Date().toISOString(),
      scenario: 'load-ws-1v1-ready',
      store: 'InMemoryGameStore',
      roomsConfigured: ROOMS,
      sockets: clients.length,
      actionsPerRoom: ACTIONS,
      actions: {
        total: latencies.length + failed,
        ok: latencies.length,
        failed,
        elapsedMs: round(elapsed),
        rps: round((latencies.length / Math.max(elapsed, 1)) * 1000),
        p50Ms: round(percentile(sorted, 50)),
        p95Ms: round(percentile(sorted, 95)),
        p99Ms: round(percentile(sorted, 99)),
        maxMs: round(sorted[sorted.length - 1] ?? 0),
      },
      memory: {
        rssBeforeMB: round(memBefore.rss / 1024 / 1024),
        rssAfterMB: round(memAfter.rss / 1024 / 1024),
        rssDeltaMB: round((memAfter.rss - memBefore.rss) / 1024 / 1024),
        heapUsedMB: round(memAfter.heapUsed / 1024 / 1024),
        memPerSocketKB: round((memAfter.rss - rssStart) / 1024 / Math.max(clients.length, 1)),
      },
      rooms: { active, wsConnections: conns },
      ...(SPECTATORS_PER_ROOM > 0
        ? {
            spectators: {
              perRoom: SPECTATORS_PER_ROOM,
              total: spectators.length,
              delaySeconds: SPECTATOR_DELAY_SECONDS,
              snapshotsReceived: spectatorSnapshots,
              // Sin `memoryPerSpectatorKB`: el RSS del sandbox lo domina el GC y la diferencia
              // entre corridas del mismo escenario cambiaba de signo (ver docs/PERF.md). Lo que
              // sí es estable es `snapshotsReceived` y el p95 de las acciones.
            },
          }
        : {}),
    };
    console.log(JSON.stringify(report, null, 2));
  } finally {
    for (const c of clients) c.socket.close();
    for (const s of spectators) s.socket.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
