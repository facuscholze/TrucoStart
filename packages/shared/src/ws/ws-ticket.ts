import { z } from 'zod';
import { SEATS_BY_MODE } from '../lobby/game-mode.js';
import {
  constantTimeEqualBytes,
  decodeBase64Url,
  encodeBase64Url,
  hmacSha256Bytes,
} from './hmac-sha256.js';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

const MAX_SEAT_INDEX = Math.max(...Object.values(SEATS_BY_MODE)) - 1;

/**
 * Permiso de asiento (ADR-042, adenda ISSUE-040): la sala y el asiento que la cuenta ocupa en
 * `table_seats`. El game-server sienta a la cuenta exactamente en `seat` y en ningún otro, así el
 * equipo de la mesa es el que armó la API y no el orden de llegada. Una sala `GRANT_REQUIRED`
 * sólo sienta a alguien nuevo con este permiso.
 */
export const PlayerRoomGrantSchema = z
  .object({
    roomId: z.string().min(3).max(64),
    seat: z.number().int().min(0).max(MAX_SEAT_INDEX),
  })
  .strict();

export type PlayerRoomGrant = z.infer<typeof PlayerRoomGrantSchema>;

/**
 * Ticket efímero de WebSocket.
 *
 * Un ticket de **espectador** (M10c) lleva además la sala y el motivo de acceso resuelto por la
 * API. Con eso el `game-server` no decide política —no conoce privacidad, bloqueos ni sanciones—
 * y el socket queda marcado como audiencia desde el handshake: no puede pedir un asiento con el
 * mismo ticket, porque la política se leyó al firmarlo y un ticket de espectador nunca es de juego.
 */
export const WsAuthTicketClaimsSchema = z.object({
  jti: z.string().min(8).max(64),
  userId: z.string().min(1).max(128),
  sessionId: z.string().min(8).max(128),
  nickname: z.string().trim().min(1).max(32),
  isGuest: z.boolean().optional(),
  exp: z.number().int().positive(),
  /** Presente sólo en tickets de espectador: sala a la que se entra a mirar. */
  spectatorRoomId: z.string().min(3).max(64).optional(),
  /** Motivo de acceso ya resuelto por la API (`SpectatorAccessReasonSchema`). */
  spectatorPolicy: z
    .enum(['PUBLIC_TABLE', 'TOURNAMENT', 'LEAGUE', 'OWNER_PERMISSION', 'SIGNED_LINK'])
    .optional(),
  /** Permiso de asiento firmado por `POST /v1/tables/:id/seat-ticket` (ADR-042). */
  playerRoomGrant: PlayerRoomGrantSchema.optional(),
});

export type WsAuthTicketClaims = z.infer<typeof WsAuthTicketClaimsSchema>;

function computeSignatureBytes(encodedPayload: string, secret: string): Uint8Array {
  return hmacSha256Bytes(textEncoder.encode(secret), textEncoder.encode(encodedPayload));
}

export function signWsAuthTicket(claims: WsAuthTicketClaims, secret: string): string {
  if (secret.length < 32) {
    throw new Error('El secreto de firma WS debe tener al menos 32 caracteres');
  }
  const validated = WsAuthTicketClaimsSchema.parse(claims);
  const payloadB64 = encodeBase64Url(textEncoder.encode(JSON.stringify(validated)));
  const sigB64 = encodeBase64Url(computeSignatureBytes(payloadB64, secret));
  return `${payloadB64}.${sigB64}`;
}

export function verifyWsAuthTicket(
  token: string,
  secret: string,
  nowMs = Date.now(),
): WsAuthTicketClaims | null {
  if (typeof token !== 'string' || secret.length < 32) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const actualSig = decodeBase64Url(sigB64);
  if (!actualSig) return null;

  const expectedSig = computeSignatureBytes(payloadB64, secret);
  if (!constantTimeEqualBytes(actualSig, expectedSig)) {
    return null;
  }

  try {
    const rawBytes = decodeBase64Url(payloadB64);
    if (!rawBytes) return null;
    const rawJson = textDecoder.decode(rawBytes);
    const parsed = WsAuthTicketClaimsSchema.safeParse(JSON.parse(rawJson));
    if (!parsed.success) return null;
    if (parsed.data.exp <= nowMs) return null;
    return parsed.data;
  } catch {
    return null;
  }
}
