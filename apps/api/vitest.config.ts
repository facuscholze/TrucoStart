import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

// Todos los hilos comparten un solo PostgreSQL: con 12 un test de 0,5 s llegaba a 5 s
// (ISSUE-014). El tope no sube los hilos en máquinas chicas como el runner de CI.
const MAX_WORKERS = Math.min(6, availableParallelism());

export default defineConfig({
  test: {
    environment: 'node',
    minWorkers: 1,
    maxWorkers: MAX_WORKERS,
    include: ['src/**/*.spec.ts'],
    globalSetup: ['./src/db/tests/template-global-setup.ts'],
    setupFiles: [
      '../../scripts/testing/isolate-test-env.mjs',
      '../../scripts/testing/require-real-services.mjs',
    ],
  },
});
