import { teamForSeat } from '@truco/shared';
import { describe, expect, it } from 'vitest';
import { assignMatchmadeSeats } from '../matchmade-seats.js';

const player = (userId: string, team?: number) => ({
  userId,
  nickname: userId.toUpperCase(),
  ...(team !== undefined ? { team } : {}),
});

describe('assignMatchmadeSeats', () => {
  it('2v2 competitivo: cada jugador queda en un asiento de su equipo, no en el orden de cola', () => {
    // Orden de cola a, b, c, d con el reparto {a, b} contra {c, d}: por orden de cola b caía en
    // el asiento 1, que es del equipo 1, y el game-server lo ponía con c y d.
    const seats = assignMatchmadeSeats('2v2', [
      player('a', 0),
      player('b', 0),
      player('c', 1),
      player('d', 1),
    ]);
    expect(seats.map((seat) => [seat.userId, seat.seat])).toEqual([
      ['a', 0],
      ['b', 2],
      ['c', 1],
      ['d', 3],
    ]);
  });

  it('el equipo de cada asiento es el que eligió el matchmaking', () => {
    const players = [player('a', 1), player('b', 0), player('c', 0), player('d', 1)];
    const seats = assignMatchmadeSeats('2v2', players);
    for (const [index, seat] of seats.entries()) {
      expect(teamForSeat('2v2', seat.seat)).toBe(players[index]!.team);
    }
    expect(new Set(seats.map((seat) => seat.seat)).size).toBe(4);
  });

  it('sin equipos sienta por orden de cola', () => {
    const seats = assignMatchmadeSeats('1v1', [player('a'), player('b')]);
    expect(seats.map((seat) => seat.seat)).toEqual([0, 1]);
  });

  it('un equipo con más jugadores que asientos es un error, no una mesa rota', () => {
    expect(() => assignMatchmadeSeats('1v1', [player('a', 0), player('b', 0)])).toThrow();
  });
});
