import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const script = path.join(repoRoot, 'scripts/check-node-version.mjs');
const currentMajor = Number(process.versions.node.split('.')[0]);

function check(versionFile?: string) {
  return spawnSync(process.execPath, [script, ...(versionFile ? [versionFile] : [])], {
    encoding: 'utf8',
  });
}

describe('versión de Node del repositorio (ISSUE-026)', () => {
  it('.nvmrc, .node-version y engines piden la misma major', () => {
    const nvmrc = fs.readFileSync(path.join(repoRoot, '.nvmrc'), 'utf8').trim();
    const nodeVersion = fs.readFileSync(path.join(repoRoot, '.node-version'), 'utf8').trim();
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      engines: { node: string };
    };
    expect(nvmrc).toBe('26');
    expect(nodeVersion).toBe(nvmrc);
    expect(pkg.engines.node).toBe(`>=${nvmrc}.0.0 <${Number(nvmrc) + 1}`);
  });

  it('el chequeo acepta la major pedida', () => {
    expect(check().status).toBe(0);
  });

  it('el chequeo corta con un mensaje claro ante otra major', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'truco-node-'));
    const fake = path.join(dir, '.nvmrc');
    fs.writeFileSync(fake, `${currentMajor - 4}\n`);
    const result = check(fake);
    fs.rmSync(dir, { recursive: true, force: true });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`Este repositorio usa Node ${currentMajor - 4}`);
    expect(result.stderr).toContain(`estás corriendo Node ${process.versions.node}`);
  });

  it('la CI toma la versión de .nvmrc y las imágenes usan la misma major', () => {
    const workflows = path.join(repoRoot, '.github/workflows');
    for (const file of fs.readdirSync(workflows)) {
      const text = fs.readFileSync(path.join(workflows, file), 'utf8');
      expect(text, file).not.toMatch(/node-version:\s/);
    }
    const dockerDir = path.join(repoRoot, 'infra/docker');
    for (const file of fs.readdirSync(dockerDir).filter((name) => name.endsWith('.Dockerfile'))) {
      const text = fs.readFileSync(path.join(dockerDir, file), 'utf8');
      for (const [, major] of text.matchAll(/FROM node:(\d+)/g)) expect(major, file).toBe('26');
      expect(text, `${file}: Node 25+ no trae corepack`).not.toMatch(/^RUN .*corepack/m);
    }
  });
});
