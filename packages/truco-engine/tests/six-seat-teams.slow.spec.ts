import { describe, expect, it } from 'vitest';
import { AR_CORTO_15_V1, AR_STANDARD_V1 } from '../src/rulesets.js';
import { simulateBatch } from '../src/simulator.js';

describe('Truco de 6 — simulación masiva con tres equipos', () => {
  it('300 partidas 6 asientos / 3 equipos terminan sin bloqueos y con ganador válido', () => {
    for (const ruleset of [AR_CORTO_15_V1, AR_STANDARD_V1]) {
      const stats = simulateBatch(300, { ruleset, numSeats: 6, numTeams: 3 }, 1234);
      expect(stats.matchesPlayed).toBe(300);
      expect(stats.winsByTeam[0]! + stats.winsByTeam[1]! + stats.winsByTeam[2]!).toBe(300);
      for (const team of [0, 1, 2]) {
        expect(stats.winsByTeam[team]).toBeGreaterThan(40);
      }
    }
  }, 240_000);
});
