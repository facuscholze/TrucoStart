// Setup de Vitest: saca del entorno las variables de `.env.example` que turbo no deja pasar
// (`turbo.json`). Así `pnpm --filter <app> test` se comporta igual que `pnpm test` aunque la
// terminal haya cargado `.env`, por ejemplo VS Code con `python.terminal.useEnvFile`.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const turbo = JSON.parse(readFileSync(path.join(rootDir, 'turbo.json'), 'utf8'));
const allowed = new Set([...(turbo.globalEnv ?? []), ...(turbo.globalPassThroughEnv ?? [])]);

for (const line of readFileSync(path.join(rootDir, '.env.example'), 'utf8').split(/\r?\n/)) {
  const key = /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1];
  if (key && !allowed.has(key)) delete process.env[key];
}
