/**
 * Regenera `docs/openapi.v1.json` desde el documento que sirve la API.
 *
 * El archivo versionado y `GET /v1/openapi.json` son el mismo objeto: `buildOpenApiV1Document()`
 * es la única fuente. Este script existe para que actualizar el documento no sea copiar y pegar a
 * mano (que es cómo torneos y ligas quedaron afuera durante dos entregas, ISSUE-008).
 *
 * Requiere el build de la API (`pnpm --filter @truco/api build`), porque importa el `dist`.
 *
 * Uso:
 *   pnpm --filter @truco/api build
 *   node apps/api/scripts/generate-openapi.mjs
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const { buildOpenApiV1Document } = await import(
  pathToFileURL(path.join(repoRoot, 'apps/api/dist/modules/openapi/openapi.document.js')).href
);

const document = buildOpenApiV1Document();
const target = path.join(repoRoot, 'docs/openapi.v1.json');
writeFileSync(target, `${JSON.stringify(document, null, 2)}\n`);

// El repo commitea el JSON con el formato de Prettier (`format:check` lo exige): se aplica acá para
// que regenerar el documento y formatearlo sea un solo paso.
execFileSync(
  process.execPath,
  [path.join(repoRoot, 'node_modules/prettier/bin/prettier.cjs'), '--write', target],
  { stdio: 'ignore' },
);

const operations = Object.values(document.paths).reduce(
  (count, pathItem) =>
    count +
    Object.keys(pathItem).filter((verb) => ['get', 'post', 'patch', 'put', 'delete'].includes(verb))
      .length,
  0,
);
console.log(
  `OpenAPI v${document.info.version}: ${Object.keys(document.paths).length} paths, ` +
    `${operations} operaciones, ${Object.keys(document.components.schemas).length} esquemas → ${path.relative(repoRoot, target)}`,
);
