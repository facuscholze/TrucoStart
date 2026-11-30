import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  DEFAULT_INTERNAL_RPC_MAX_SKEW_MS,
  SpectatorAccessReasonSchema,
  verifyInternalRpcSignatureAndWindow,
} from '@truco/shared';
import type { RoomManager } from '../rooms/room-manager.js';
import type { GameStore } from '../store/game-store.interface.js';

/**
 * Ruta interna de espectadores: `POST /internal/rooms/:roomId/spectators`.
 *
 * La API resuelve **toda** la política (mesa pública, torneo, liga, permiso del dueño, enlace
 * firmado, bloqueos, sanciones y privacidad) y la manda acá ya decidida. El `game-server` sólo
 * aplica el resultado. Es la misma separación que el aprovisionamiento de salas: la autorización
 * vive donde está el estado de las cuentas, no donde está el estado de la partida.
 *
 * Firma HMAC + timestamp + nonce, igual que el resto de las RPC internas.
 */
const MAX_BODY_BYTES = 16 * 1024;

function writeJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readSingleHeader(req: IncomingMessage, name: string): string {
  const val = req.headers[name];
  return typeof val === 'string' ? val : '';
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export async function tryHandleInternalSpectatorRoute(params: {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly internalSecret: string;
  readonly roomManager: RoomManager;
  readonly store: GameStore;
  readonly nowFn?: () => number;
  readonly maxSkewMs?: number;
}): Promise<boolean> {
  const { req, res, internalSecret, roomManager, store } = params;
  const nowFn = params.nowFn ?? Date.now;
  const maxSkewMs = params.maxSkewMs ?? DEFAULT_INTERNAL_RPC_MAX_SKEW_MS;
  const url = (req.url ?? '').split('?')[0] ?? '';

  // `POST /internal/rooms/:roomId/spectators` (abrir/cerrar) y `.../spectators` en GET (estado).
  const match = /^\/internal\/rooms\/([^/]+)\/spectators$/.exec(url);
  if (!match) return false;
  const roomId = decodeURIComponent(match[1] ?? '');

  if (req.method === 'GET') {
    // Presencia sin firma no: quien pueda leerla puede contar espectadores de una mesa y usar el
    // número como canal lateral. Se exige el secreto interno en el `Authorization`.
    const provided = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim();
    const expected = Buffer.from(internalSecret);
    const candidate = Buffer.from(provided);
    const authorized = candidate.length === expected.length && timingSafeEqual(candidate, expected);
    if (!authorized) {
      writeJson(res, 401, { error: { code: 'UNAUTHORIZED', message: 'Firma interna inválida' } });
      return true;
    }
    const described = await roomManager.describeSpectators(roomId);
    writeJson(res, 200, described ?? { roomId, count: 0, spectators: [], policy: null });
    return true;
  }

  if (req.method !== 'POST') {
    writeJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Método no permitido' } });
    return true;
  }

  let rawBody: string;
  try {
    rawBody = await readRequestBody(req);
  } catch {
    writeJson(res, 413, {
      error: { code: 'VALIDATION_ERROR', message: 'Payload demasiado grande' },
    });
    return true;
  }

  const verified = verifyInternalRpcSignatureAndWindow({
    method: 'POST',
    path: url,
    timestampHeader: readSingleHeader(req, 'x-internal-timestamp'),
    nonceHeader: readSingleHeader(req, 'x-internal-nonce'),
    signatureHeader: readSingleHeader(req, 'x-internal-signature'),
    rawBody,
    secret: internalSecret,
    nowMs: nowFn(),
    maxSkewMs,
  });
  if (!verified.valid) {
    writeJson(res, 401, {
      error: { code: 'UNAUTHORIZED', message: 'Firma o cabeceras anti-replay internas inválidas' },
    });
    return true;
  }
  const freshNonce = await store.consumeInternalRpcNonce(verified.nonce, maxSkewMs * 2 + 5_000);
  if (!freshNonce) {
    writeJson(res, 401, {
      error: { code: 'UNAUTHORIZED', message: 'Replay detectado: nonce interno ya utilizado' },
    });
    return true;
  }

  let payload: { openToPublic?: unknown; delaySeconds?: unknown; policy?: unknown };
  try {
    payload = rawBody.length > 0 ? (JSON.parse(rawBody) as typeof payload) : {};
  } catch {
    writeJson(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'JSON malformado' } });
    return true;
  }

  const openToPublic = payload.openToPublic === true;
  // La ventana abierta por el dueño se registra como `OWNER_PERMISSION`; cualquier otro motivo
  // (torneo/liga) lo decide la API y no se puede abrir una mesa privada desde acá.
  const parsedPolicy = SpectatorAccessReasonSchema.safeParse(payload.policy);
  const policy = openToPublic
    ? parsedPolicy.success
      ? parsedPolicy.data
      : 'OWNER_PERMISSION'
    : null;
  const delayCandidate = Number(payload.delaySeconds);
  const delaySeconds =
    Number.isFinite(delayCandidate) && delayCandidate > 0 ? Math.trunc(delayCandidate) : 60;

  const applied = await roomManager.setSpectatorAccess(roomId, policy, delaySeconds);
  writeJson(res, 200, {
    roomId,
    applied,
    openToPublic: policy !== null,
    delaySeconds,
  });
  return true;
}
