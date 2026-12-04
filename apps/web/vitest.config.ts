import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup/jsdom-web-storage.ts'],
    include: ['tests/**/*.spec.ts', 'tests/**/*.spec.tsx'],
  },
});
