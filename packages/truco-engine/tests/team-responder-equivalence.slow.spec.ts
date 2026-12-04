import { describe, expect, it } from 'vitest';
import { AR_CORTO_15_V1, AR_STANDARD_V1 } from '../src/rulesets.js';
import { simulateBatch } from '../src/simulator.js';
import { rulesetWith } from './team-responder.fixtures.js';

// Dos lotes de 40 partidas por RuleSet: 3 s en local y casi 20 s en el runner con la suite en paralelo.
describe('teamResponderMode es inerte con dos equipos — lotes de 2v2', () => {
  it('40 partidas de 2v2 por lote dan las mismas estadísticas con los dos modos', () => {
    for (const base of [AR_STANDARD_V1, AR_CORTO_15_V1]) {
      const next = simulateBatch(
        40,
        { ruleset: rulesetWith('NEXT_IN_TURN', base), numSeats: 4, numTeams: 2 },
        500,
      );
      const highest = simulateBatch(
        40,
        { ruleset: rulesetWith('HIGHEST_SCORE', base), numSeats: 4, numTeams: 2 },
        500,
      );
      // El lote tiene que haber jugado partidas de verdad: si no, la igualdad sería vacía.
      expect(next.matchesPlayed).toBe(40);
      expect(next.totalHands).toBeGreaterThan(next.matchesPlayed);
      expect(highest).toEqual(next);
    }
  });
});
