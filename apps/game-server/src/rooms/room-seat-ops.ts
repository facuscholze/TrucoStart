import type { RuleSet } from '@truco/engine';
import {
  seatsForMode,
  teamForSeat,
  type ErrorCode,
  type GameMode,
  type PracticeConfig,
  type RoomAdmission,
  type RulesetCode,
  type TableStatus,
  type TableVisibility,
  type WsAuthTicketClaims,
} from '@truco/shared';
import type { PersistedRoomSnapshot, PersistedSeatBinding } from '../store/game-store.interface.js';
import { buildBotSeats } from './bot-seats.js';

/** Asiento vacío. `team` es `teamForSeat(modo, seat)`, el mismo que usa la API. */
export function createEmptySeatBinding(seat: number, team: number): PersistedSeatBinding {
  return {
    seat,
    team,
    userId: null,
    nickname: null,
    sessionId: null,
    ready: false,
    connected: false,
    disconnectedAt: null,
    graceDeadline: null,
    isBot: false,
  };
}

export function buildEmptyRoomSnapshot(params: {
  readonly roomId: string;
  readonly mode: GameMode;
  readonly visibility?: TableVisibility;
  readonly admission: RoomAdmission;
  readonly rulesetCode: RulesetCode;
  readonly ruleset?: RuleSet;
  readonly turnTimeoutMs: number;
  readonly nowMs: number;
  readonly practice?: PracticeConfig | undefined;
}): PersistedRoomSnapshot {
  const numSeats = seatsForMode(params.mode);
  const seats = params.practice
    ? buildBotSeats({ mode: params.mode, difficulty: params.practice.difficulty })
    : Array.from({ length: numSeats }, (_, idx) =>
        createEmptySeatBinding(idx, teamForSeat(params.mode, idx)),
      );
  return {
    roomId: params.roomId,
    status: 'WAITING',
    mode: params.mode,
    ...(params.visibility !== undefined ? { visibility: params.visibility } : {}),
    admission: params.admission,
    rulesetCode: params.rulesetCode,
    ...(params.ruleset !== undefined ? { ruleset: params.ruleset } : {}),
    turnTimeoutMs: params.turnTimeoutMs,
    seats,
    ...(params.practice !== undefined ? { practice: params.practice } : {}),
    matchId: null,
    matchStartedAtMs: null,
    seedCommitment: null,
    encryptedSeed: null,
    revealedSeed: null,
    gameState: null,
    seq: 0,
    turnDeadline: null,
    processedEventIds: [],
    updatedAt: params.nowMs,
  };
}

export function prepareRecoveredSnapshot(
  snapshot: PersistedRoomSnapshot,
  nowMs: number,
  graceMs: number,
): PersistedRoomSnapshot {
  const adjustedSeats = snapshot.seats.map((s) =>
    s.isBot
      ? { ...s, connected: true }
      : s.userId !== null && snapshot.status === 'IN_GAME'
        ? {
            ...s,
            connected: false,
            disconnectedAt: s.disconnectedAt ?? nowMs,
            graceDeadline: s.graceDeadline ?? nowMs + graceMs,
          }
        : { ...s, connected: false },
  );
  return { ...snapshot, seats: adjustedSeats };
}

export type JoinSeatOutcome =
  | { readonly ok: true; readonly seatIdx: number; readonly alreadySeated: boolean }
  | { readonly ok: false; readonly code: ErrorCode; readonly message: string };

export function roomNotFoundMessage(roomId: string): string {
  return `Sala inexistente: ${roomId}`;
}

export function canClaimSeat(input: {
  readonly seats: readonly PersistedSeatBinding[];
  readonly roomId: string;
  readonly admission: RoomAdmission;
  readonly claims: WsAuthTicketClaims;
}): boolean {
  const { seats, claims } = input;
  return (
    seats.some((s) => s.userId === claims.userId && !s.isBot) ||
    input.admission === 'OPEN' ||
    grantedSeat(claims, input.roomId) !== null
  );
}

/** Asiento que la API asignó a la cuenta en esta sala, o `null` si el ticket no trae permiso. */
function grantedSeat(claims: WsAuthTicketClaims, roomId: string): number | null {
  return claims.playerRoomGrant?.roomId === roomId ? claims.playerRoomGrant.seat : null;
}

/**
 * Decide en qué asiento entra una cuenta.
 *
 * - Quien ya está sentado reconecta en su asiento, con cualquier ticket de jugador.
 * - Con permiso de asiento (ISSUE-040), entra en el asiento de `table_seats` y en ningún otro:
 *   el equipo es el que armó la API, no el orden de llegada.
 * - Sin permiso (sólo en salas `OPEN`), toma `preferredSeat` si está libre o el primero libre.
 */
export function evaluateSeatJoin(
  seats: PersistedSeatBinding[],
  status: TableStatus,
  claims: WsAuthTicketClaims,
  roomId: string,
  preferredSeat?: number,
): JoinSeatOutcome {
  const existingSeat = seats.findIndex((s) => s.userId === claims.userId && !s.isBot);
  if (existingSeat !== -1) {
    seats[existingSeat] = { ...seats[existingSeat]!, connected: true };
    return { ok: true, seatIdx: existingSeat, alreadySeated: true };
  }

  if (status === 'IN_GAME') {
    return { ok: false, code: 'ROOM_FULL', message: 'La partida ya está en curso' };
  }

  const granted = grantedSeat(claims, roomId);
  if (granted !== null) {
    if (preferredSeat !== undefined && preferredSeat !== granted) {
      return {
        ok: false,
        code: 'FORBIDDEN',
        message: `Tu asiento en esta mesa es el ${granted + 1}`,
      };
    }
    if (seats[granted]?.userId !== null) {
      return { ok: false, code: 'CONFLICT', message: 'Tu asiento en esta mesa está ocupado' };
    }
  }

  const targetSeat =
    granted ??
    (preferredSeat !== undefined &&
    preferredSeat < seats.length &&
    seats[preferredSeat]?.userId === null
      ? preferredSeat
      : seats.findIndex((s) => s.userId === null));

  if (targetSeat === -1) {
    return { ok: false, code: 'ROOM_FULL', message: 'La sala está llena' };
  }

  seats[targetSeat] = {
    ...seats[targetSeat]!,
    userId: claims.userId,
    nickname: claims.nickname,
    sessionId: claims.sessionId,
    ready: false,
    connected: true,
    disconnectedAt: null,
    graceDeadline: null,
  };
  return { ok: true, seatIdx: targetSeat, alreadySeated: false };
}
