// En el job rápido del CI turbo corre todas las suites del monorepo a la vez y estos tests tardan de 3 a 7
// veces lo que tardan solos. Vitest corta un test sincrónico pasado su timeout aunque termine bien
// (https://github.com/vitest-dev/vitest/issues/2920), así que cada uno lleva unas 4 veces su peor tiempo en CI.
export const HEAVY_TEST_TIMEOUT_MS = 30_000;
export const PROPERTY_TEST_TIMEOUT_MS = 120_000;
