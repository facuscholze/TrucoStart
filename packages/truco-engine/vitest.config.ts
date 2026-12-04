import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts'],
    exclude: ['tests/**/*.slow.spec.ts'],
    // Vitest 4 también corta los tests sincrónicos al terminar, y las simulaciones con fast-check de
    // `view.spec.ts` pasan los 5 s en el runner con la suite en paralelo (49 s el archivo). Un test
    // sincrónico colgado no termina nunca, así que un tope más alto no esconde cuelgues (ISSUE-024).
    testTimeout: 60_000,
  },
});
