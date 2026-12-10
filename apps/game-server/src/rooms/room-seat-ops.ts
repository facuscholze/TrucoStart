import type { RuleSet } from '@truco/engine';
import {
  seatsForMode,
  teamForSeat,
  type ErrorCode,
  type GameMode,
  type PlayerRoomGrant,
  type PracticeConfig,
  type RoomAdmission,
  type RulesetCode,
  type TableStatus,
  type TableVisibility,
  type WsAuthTicketClaims,
} from '@truco/shared';
import type { PersistedRoomSnapshot, PersistedSeatBinding } from '../store/game-store.interface.js';
import { buildBotSeats } from './bot-seats.js';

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
    grantFor(claims, input.roomId) !== null
  );
}

function grantFor(claims: WsAuthTicketClaims, roomId: string): PlayerRoomGrant | null {
  return claims.playerRoomGrant?.roomId === roomId ? claims.playerRoomGrant : null;
}

function newestJoinedAtMs(granted: number, held: number | undefined): number {
  return Math.max(granted, held ?? 0);
}

export function evaluateSeatJoin(
  seats: PersistedSeatBinding[],
  status: TableStatus,
  claims: WsAuthTicketClaims,
  roomId: string,
  preferredSeat?: number,
): JoinSeatOutcome {
  const grant = grantFor(claims, roomId);
  const existingSeat = seats.findIndex((s) => s.userId === claims.userId && !s.isBot);
  if (existingSeat !== -1) {
    const current = seats[existingSeat]!;
    seats[existingSeat] = {
      ...current,
      connected: true,
      ...(grant?.seat === existingSeat
        ? { apiJoinedAtMs: newestJoinedAtMs(grant.joinedAtMs, current.apiJoinedAtMs) }
        : {}),
    };
    return { ok: true, seatIdx: existingSeat, alreadySeated: true };
  }

  if (status === 'IN_GAME') {
    return { ok: false, code: 'ROOM_FULL', message: 'La partida ya está en curso' };
  }

  const granted = grant?.seat ?? null;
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
    ...(grant ? { apiJoinedAtMs: grant.joinedAtMs } : {}),
  };
  return { ok: true, seatIdx: targetSeat, alreadySeated: false };
}
