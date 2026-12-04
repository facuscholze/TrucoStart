#!/usr/bin/env node
// Corta con un mensaje claro si Node no es la major de `.nvmrc` (ISSUE-026, ADR-040).
// Uso: node scripts/check-node-version.mjs [archivo-de-version]
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const versionFile = process.argv[2] ?? path.join(rootDir, '.nvmrc');
const required = readFileSync(versionFile, 'utf8').trim().replace(/^v/, '').split('.')[0];
const current = process.versions.node;

if (current.split('.')[0] !== required) {
  process.stderr.write(
    `\n✖ Este repositorio usa Node ${required} y estás corriendo Node ${current}.\n` +
      `  Con otra major fallan pruebas y builds de formas confusas.\n` +
      `  Cambiá de versión con \`nvm use\` o \`fnm use\` (leen .nvmrc) y volvé a intentar.\n\n`,
  );
  process.exit(1);
}
