import { type GameMode, seatsForTeam } from '@truco/shared';
import type { InitialSeatParticipant } from './lobby.repository.js';

export interface MatchmadePlayer {
  readonly userId: string;
  readonly nickname: string;
  readonly team?: number;
}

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
