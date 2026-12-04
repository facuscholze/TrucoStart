import { AR_STANDARD_V1, type RuleSet } from '../src/rulesets.js';

export function rulesetWith(
  mode: 'NEXT_IN_TURN' | 'HIGHEST_SCORE',
  base: RuleSet = AR_STANDARD_V1,
) {
  return { ...base, teamResponderMode: mode };
}
