import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');

describe('los tests no heredan el .env de la terminal', () => {
  it('ninguna variable de .env.example que turbo no deja pasar llega a los tests', () => {
    const turbo = JSON.parse(fs.readFileSync(path.join(repoRoot, 'turbo.json'), 'utf8')) as {
      globalEnv?: string[];
      globalPassThroughEnv?: string[];
    };
    const allowed = new Set([...(turbo.globalEnv ?? []), ...(turbo.globalPassThroughEnv ?? [])]);
    const leaked = fs
      .readFileSync(path.join(repoRoot, '.env.example'), 'utf8')
      .split(/\r?\n/)
      .map((line) => /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1])
      .filter((key): key is string => key !== undefined && !allowed.has(key))
      .filter((key) => process.env[key] !== undefined);

    expect(leaked).toEqual([]);
  });
});
