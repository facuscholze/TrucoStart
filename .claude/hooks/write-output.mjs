#!/usr/bin/env node
// Hook `Stop` de Claude Code: copia el texto final del turno a `output.txt` (regla 17 de CLAUDE.md).
// Se registra en `.claude/settings.local.json`, que no se versiona.
// Usa `last_assistant_message`: la documentación avisa que el transcript puede llegar atrasado.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function currentBranch() {
  try {
    return execFileSync('git', ['branch', '--show-current'], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
  } catch {
    return '';
  }
}

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;

const message = JSON.parse(input).last_assistant_message;
// Sin texto no se pisa el reporte anterior.
if (typeof message === 'string' && message.trim() !== '') {
  const header = `# ${new Date().toLocaleString('sv-SE')} · rama ${currentBranch() || 'desconocida'}`;
  writeFileSync(path.join(root, 'output.txt'), `${header}\n\n${message.trimEnd()}\n`, 'utf8');
}
