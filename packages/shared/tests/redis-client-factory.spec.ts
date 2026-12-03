import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** El único archivo de cada app que puede construir clientes de Redis o de BullMQ. */
const FACTORIES = [
  'apps/api/src/common/redis/redis-client.ts',
  'apps/game-server/src/redis-client.ts',
];

/** Un import de valor (no `import type`) es lo que permite escribir `new Redis()` o `new Queue()`. */
const VALUE_IMPORT =
  /^\s*import\s+(?!type\b)[^;]*?from\s+['"](?:ioredis|bullmq)['"]|(?:require|import)\(\s*['"](?:ioredis|bullmq)['"]/m;

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'tests' ? [] : sourceFiles(full);
    return /\.ts$/.test(entry.name) && !/\.spec\.ts$/.test(entry.name) ? [full] : [];
  });
}

describe('clientes de Redis (ISSUE-023)', () => {
  it('sólo la fábrica de cada app construye clientes, colas o workers', () => {
    const offenders = ['apps/api/src', 'apps/game-server/src']
      .flatMap((dir) => sourceFiles(path.join(repoRoot, dir)))
      .filter((file) => VALUE_IMPORT.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(repoRoot, file).replaceAll('\\', '/'))
      .filter((file) => !FACTORIES.includes(file));

    expect(offenders, 'Crear el cliente con la fábrica de la app (registra on("error"))').toEqual(
      [],
    );
  });

  it('la regla reconoce las formas de importar que construyen clientes', () => {
    for (const line of [
      "import { Redis } from 'ioredis';",
      "import Redis from 'ioredis';",
      "import { Queue, Worker } from 'bullmq';",
      "const { Redis } = await import('ioredis');",
    ]) {
      expect(VALUE_IMPORT.test(line), line).toBe(true);
    }
    expect(VALUE_IMPORT.test("import type { Redis } from 'ioredis';")).toBe(false);
  });
});
