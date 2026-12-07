import { type GameMode, seatsForTeam } from '@truco/shared';
import type { InitialSeatParticipant } from './lobby.repository.js';

export interface MatchmadePlayer {
  readonly userId: string;
  readonly nickname: string;
  /** Equipo que eligió el matchmaking competitivo para equilibrar la mesa. */
  readonly team?: number;
}

/**
 * Asientos de una mesa armada por el matchmaking.
 *
 * Si el matchmaking eligió equipos (el 2v2 competitivo prueba los tres repartos y se queda con
 * el más parejo), cada jugador va a un asiento de su equipo: el equipo de la mesa sale del
 * asiento (`teamForSeat`), así que sentar por orden de cola deshacía el reparto. Sin equipos,
 * se sienta por orden.
 */
export function assignMatchmadeSeats(
  mode: GameMode,
  players: readonly MatchmadePlayer[],
): InitialSeatParticipant[] {
  if (!players.every((player) => player.team !== undefined)) {
    return players.map((player, seat) => ({
      userId: player.userId,
      nickname: player.nickname,
      seat,
    }));
  }
  const takenByTeam = new Map<number, number>();
  return players.map((player) => {
    const team = player.team!;
    const taken = takenByTeam.get(team) ?? 0;
    const seat = seatsForTeam(mode, team)[taken];
    if (seat === undefined) {
      throw new Error(`El equipo ${team} tiene más jugadores que asientos en ${mode}.`);
    }
    takenByTeam.set(team, taken + 1);
    return { userId: player.userId, nickname: player.nickname, seat };
  });
}
