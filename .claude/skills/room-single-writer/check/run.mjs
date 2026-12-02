// Compila los paquetes que el game-server importa por `dist/` y corre el explorador.
// Uso: node .claude/skills/room-single-writer/check/run.mjs [escenario]
import { execSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../../..');

execSync('pnpm --filter @truco/engine --filter @truco/shared run build', {
  cwd: root,
  stdio: ['ignore', 'ignore', 'inherit'],
});
const result = spawnSync(
  process.execPath,
  ['--import', 'tsx', path.join(here, 'explore.mts'), ...process.argv.slice(2)],
  { cwd: path.join(root, 'apps/game-server'), stdio: 'inherit' },
);
process.exit(result.status ?? 2);
