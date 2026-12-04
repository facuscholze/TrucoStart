import { AR_STANDARD_V1, createRuleSetVariant, type RuleSet } from '../src/rulesets.js';

/**
 * El modo no es un *override* anidado: vive en la raíz del `RuleSet` (el truco de 6 lo lee de
 * ahí), así que se compone con `createRuleSetVariant` para conservar el resto del conjunto y se
 * fija encima. Pasarlo dentro de los overrides no compila, y ése era el error de este archivo.
 */
export function rulesetWith(
  mode: 'NEXT_IN_TURN' | 'HIGHEST_SCORE',
  base: RuleSet = AR_STANDARD_V1,
) {
  return { ...createRuleSetVariant(base, {}), teamResponderMode: mode };
}
