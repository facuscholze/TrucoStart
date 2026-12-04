import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts'],
    exclude: ['tests/**/*.slow.spec.ts'],
    // Vitest 4 también corta los tests sincrónicos al terminar (ISSUE-024).
    testTimeout: 60_000,
  },
});
