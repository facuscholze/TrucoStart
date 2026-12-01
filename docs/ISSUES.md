# Problemas, Riesgos y Deuda Técnica (`ISSUES.md`)

---

## Restricciones de entorno y riesgos operativos actuales

### ISSUE-001: Ausencia de demonio Docker dentro del contenedor sandbox de desarrollo

- **Severidad:** Media (solo en el sandbox efímero actual; no afecta máquinas locales ni GitHub Actions CI).
- **Estado:** Mitigado y documentado.
- **Detalle:** El entorno de ejecución actual es un contenedor Linux sin binario ni demonio `docker` instalado y con salida de red restringida a registros de código/paquetes (`npmjs.org`, `github.com`, `pypi.org`). Por ello, `docker compose up` no puede iniciar contenedores dentro de este sandbox específico.
- **Mitigación:**
  1. Se provee `docker-compose.yml` completo en la raíz (referenciando `infra/docker-compose.yml`) con PostgreSQL 16 y Redis 7, healthchecks, volúmenes persistentes y variables alineadas con `.env.example`.
  2. Una suite automatizada en Vitest valida sintaxis YAML, servicios, puertos, healthchecks, volúmenes y paridad con `.env.example` y `.github/workflows/ci.yml`.
  3. En CI (GitHub Actions) se definen `services` reales de PostgreSQL 16 y Redis 7 para las pruebas de integración.
  4. En **M2 (`apps/game-server`)** se implementó la interfaz limpia `GameStore` (`apps/game-server/src/store/game-store.interface.ts`) con dos adaptadores de producción/testing: `InMemoryGameStore` (clonado profundo para tests locales sin Docker) y `RedisGameStore` (transacciones atómicas `MULTI/EXEC` y scripts Lua sobre `ioredis`). La suite compartida de contrato `apps/game-server/tests/game-store.contract.spec.ts` corre siempre contra `InMemoryGameStore` y se ejecuta automáticamente contra `RedisGameStore` real cada vez que `REDIS_URL` está definido en el entorno (como en `.github/workflows/ci.yml`).
  5. En **M3 (`apps/api`)** se implementó un conector adaptativo (`createAdaptiveTestDatabase` en `apps/api/src/db/database.provider.ts`) que ejecuta **exactamente las mismas migraciones SQL de Drizzle (`apps/api/drizzle/*.sql`)**:
     - En desarrollo local / sandbox sin Docker: sobre **PGlite (`@electric-sql/pglite`)**, motor PostgreSQL real compilado a WASM en memoria (con soporte completo de `uuid`, `jsonb`, `timestamptz`, claves foráneas `ON DELETE CASCADE` e índices únicos).
     - En CI / entornos con `DATABASE_URL` definido: sobre **PostgreSQL 16 real (`pg.Pool`)**, aislando cada suite en un esquema dedicado (`CREATE SCHEMA test_<id>` + `search_path`) para ejecución paralela determinista y verificando que `CI=true` jamás omita `DATABASE_URL`.

### ISSUE-002: Cumplimiento normativo Ley 25.326 (Protección de Datos Personales — Argentina)

- **Severidad:** Media (bloqueante antes de producción pública, no bloqueante en desarrollo MVP).
- **Estado:** Abierto (`STATE-09`).
- **Detalle:** La recopilación mínima de datos (email, IP en `audit_logs`, historial de sanciones y exportación/supresión de cuenta) requiere validación jurídica formal de textos legales, plazos de retención e inscripción/cumplimiento ante la AAIP.

### ISSUE-003: Presupuesto de bundle crítico (< 200 KB comprimido en `apps/web`)

- **Severidad:** Baja (riesgo preventivo para M5).
- **Estado:** En seguimiento.
- **Detalle:** Framer Motion, Socket.IO client y librerías de UI pueden superar los 200 KB gzip si no se aplica code-splitting por ruta (`LazyMotion`, carga diferida de pantallas secundarias como tutorial/replay). Se verificará en el build de M5 y M8.

### ISSUE-004: El control de edad mínima es declarativo, no verificable

- **Severidad:** Media (bloqueante si el abogado exige verificación real; no bloqueante si acepta declaración).
- **Estado:** Abierto — abierto durante M8d, con las decisiones de `docs/LEGAL_CHECKLIST.md`.
- **Detalle:** `LEGAL_MIN_AGE` bloquea el alta si la edad **declarada** no alcanza el mínimo, pero no hay verificación documental ni estimación. Una persona puede escribir la edad que quiera. El sistema tampoco tiene un flujo para el caso de una cuenta detectada como de menor de edad sin autorización, ni pide consentimiento del responsable parental si se baja el mínimo por debajo de 18.
- **Mitigación:** El mínimo por defecto es 18 (CCyC arts. 25 y 26), la opción más conservadora. Cualquier verificación real es desarrollo nuevo y debe decidirse con el abogado antes de publicar.

### ISSUE-005: No hay plazos de conservación ni borrado automático

- **Severidad:** Media (la Ley 25.326 exige no conservar más de lo necesario).
- **Estado:** Abierto.
- **Detalle:** `sessions`, `auth_tokens` y `audit_logs` tienen vencimiento lógico, pero `reports`, `sanctions`, `match_events` y `match_players` no tienen política de purga. Tampoco hay un trabajo programado que borre datos vencidos. El inventario completo está en `docs/LEGAL_CHECKLIST.md` §6.
- **Mitigación:** La tabla de retención está escrita y solo falta definir los plazos con el abogado e implementar el job de purga.

### ISSUE-006: El smoke test y los criterios de rendimiento no se corrieron contra el entorno real

- **Severidad:** Baja (el código está verificado; falta el entorno).
- **Estado:** Abierto — requiere infraestructura.
- **Detalle:** `scripts/smoke-staging.mjs` pasó 23/23 contra API, game-server y SPA **reales levantados localmente**, pero no contra el despliegue (necesita DNS y TLS). Del mismo modo, p95 < 150 ms y las 100 partidas simultáneas están medidos en loopback y en el sandbox, no con red real ni contra Postgres/Redis reales en staging. `docs/STATE.md` § «M8 — criterios de salida del MVP» marca exactamente qué falta.
- **Mitigación:** Una vez desplegado, el smoke test es un comando; los escenarios de carga ya están escritos en `perf.yml` y `infra/`.

### ISSUE-007: `ratings.service.spec.ts` tenía un test al filo del timeout global

- **Severidad:** Baja (inestabilidad de CI, no de producto).
- **Estado:** Mitigado; deuda de costo registrada.
- **Detalle:** El caso «falls back to PostgreSQL when leaderboard writes fail and when Redis rankOf
  throws or returns null» levantaba **tres** bases efímeras (una por escenario: escritura del
  leaderboard caída, `rankOf` nulo y `rankOf` con error) y cada una corre todas las migraciones.
  Medido en el sandbox: **5854 ms** contra el límite global de 5000 ms, y en una corrida de la
  suite completa falló con `Test timed out in 5000ms`. En las tres corridas siguientes pasó
  (9/9), o sea que era una falla por tiempo y no por producto: el riesgo era que un runner lento
  lo tumbara sin que nada estuviera roto.
- **Mitigación aplicada:** el caso declara `{ timeout: 20_000 }` con la justificación en el propio
  test, en vez de relajar el límite global del proyecto. Se midió después del cambio: 5662 ms, con
  margen de ~3,5×.
- **Deuda pendiente (si se quiere bajar el costo, no sólo el límite):** compartir una sola base
  entre los tres escenarios del test lo dejaría en ~2 s, pero cambia el aislamiento: los tres
  caminos de respaldo dejan filas en `rating_redis_outbox` y hoy no se pisan. Antes de hacerlo hay
  que verificar que el `onApplicationShutdown` de un escenario no afecte a los otros, o rearmar el
  caso en tres `it` separados con su propia base cada uno (mismo costo total, mejor diagnóstico).

### ISSUE-008: Torneos y ligas no están en el OpenAPI publicado

- **Severidad:** Media (contrato público incompleto, no hay falla de producto).
- **Estado:** **Resuelto** en `7e4d668` (M10b, entrega 2). Se deja el registro porque el problema y
  su causa siguen siendo la explicación de por qué existe `openapi-coverage.spec.ts`.
- **Resolución:** el documento pasó de **66 a 91 paths** (75 → 103 operaciones) de una sola pasada,
  con los cuerpos derivados del **mismo esquema Zod que valida el servidor**
  (`openapi-json-schema.ts`) y sólo los envoltorios del controlador escritos a mano
  (`openapi-m10a.fragment.ts`, `openapi-m10b.fragment.ts`). La paridad ya no se pide "que el
  documento no mienta" sino **cobertura real del router**: `openapi-coverage.spec.ts` enumera las
  rutas registradas en Fastify y exige que cada una esté declarada, que cada declarada exista y que
  cada excepción tenga motivo escrito y siga existiendo. Con M10c el documento va en **97 paths /
  110 operaciones / 159 esquemas** (versión `0.9.0`).
- **Detalle:** `docs/openapi.v1.json` se mantiene en paridad **exacta** con lo que sirve
  `GET /v1/openapi.json` —hay un test que compara path por path y esquema por esquema
  (`users-authz-and-privacy.spec.ts`)—, pero el documento describe el producto hasta M9c. Los
  caminos de torneos (M10a) y de ligas (M10b) existen, funcionan y están documentados en
  `docs/API.md` §10 y §11, pero no figuran en el OpenAPI: hoy son **66 paths** y ninguno de los dos
  módulos aparece.
- **Por qué no se arregla de una**: sumarlos no es agregar rutas al JSON. Los dos módulos tienen
  contratos derivados de zod repartidos entre `@truco/shared` y la API (cuerpos de creación, estados
  de cuadro y de jornada, resultados de cierre, errores con `details.reason`), y el test de paridad
  exige que el documento y el servidor coincidan **en la misma corrida**. Hacerlo bien implica elegir
  cómo se genera (`zod-to-json-schema` sobre los contratos compartidos, o mantenerlo a mano con el
  test como red) antes de escribir las 30 rutas faltantes.
- **Mitigación actual:** `docs/API.md` documenta los dos módulos con ejemplos, estados y errores, y
  el test de paridad sigue protegiendo que el documento no **mienta** sobre lo que sí declara. La
  deuda es de cobertura, no de exactitud.
- **Qué falta:** decidir el mecanismo de generación y sumar torneos y ligas en una sola pasada; el
  test de paridad marca el final del trabajo.

### ISSUE-009: Un fallo de tests en CI no deja evidencia legible

- **Severidad:** Media (no afecta al producto; ciega el diagnóstico cuando el CI se pone en rojo).
- **Estado:** Mitigado; la causa de la primera ocurrencia quedó sin determinar.
- **Detalle:** la corrida `46518318173` (commit `4643ca1`, que **sólo cambiaba documentación**) falló
  el job «Lint, Typecheck, Fast Tests & Build» en el paso «Run automated tests». Intentar bajar el
  log del job devuelve `EOF` de forma consistente (`gh api .../actions/jobs/<id>/logs`,
  `gh run view --log-failed`, tres reintentos), y la anotación del check-run sólo dice
  «Process completed with exit code 1». La misma suite, con el mismo árbol, corrió en el sandbox con
  **48 archivos / 287 passed / 8 skipped**, y la corrida siguiente del mismo código quedó en verde.
- **Por qué importa:** un test al filo del timeout (ver `ISSUE-007`) o un runner lento se ven igual
  que un producto roto, y sin el nombre del test no hay forma de distinguirlos. Se descartó que el
  cambio de documentación pudiera afectar la suite: ningún `.spec.ts` de la API lee `docs/` en
  tiempo de ejecución salvo `openapi-coverage.spec.ts` (que compara contra el documento generado en
  memoria, no contra el archivo), y ese test pasó en las corridas anterior y posterior.
- **Mitigación aplicada:** el paso `Run automated tests` guarda la salida con `tee` y un paso nuevo
  `Publish test failure details` publica las últimas 60 líneas con `FAIL`/`AssertionError` como
  `::error` del check-run. Es el mismo patrón que ya usaban las auditorías de accesibilidad y de
  responsive.
- **Qué falta:** subir `/tmp/tests.log` como artefacto del job para poder reconstruir el caso
  completo (no sólo el resumen), y decidir si la suite de la API necesita más margen por archivo en
  el runner de CI (hoy el límite global de Vitest es 5 s por test, con `ISSUE-007` ya exceptuado).

### ISSUE-010: Dos avisos de seguridad nuevos tumbaron el gate de `pnpm audit`

- **Severidad:** Alta en engine.io (es el transporte de todos los WebSocket del juego), baja en
  cross-spawn (sólo dev, y el vector es Windows).
- **Estado:** **Resuelto** en la misma rama, fijando los parches con `pnpm.overrides`.
- **Detalle:** el PR #10 abrió con el gate `pnpm audit --prod --audit-level=high` en rojo por dos
  avisos publicados **después** de la última corrida verde, sin relación con el diff:
  - `cross-spawn` 7.0.6 → [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)
    (crítico, inyección de comandos en Windows), vulnerable `>=7.0.0 <7.1.0`, parche `>=7.1.0`.
  - `engine.io` 6.6.11 → [GHSA-v775-f652-7rv6](https://github.com/advisories/GHSA-v775-f652-7rv6)
    (alto, DoS por error de upgrade no manejado), parche `>=6.6.12`.
- **Por qué no alcanzaba con actualizar el padre:** `engine.io` lo trae `socket.io@4.8.4`, que ya es
  la última versión y sigue pidiendo `6.6.11`; `cross-spawn` lo traen `eslint`, `lint-staged` y
  `typescript-eslint`. Ninguno de los dos padres tiene hoy una versión que fije el parche.
- **Resolución:** `pnpm.overrides` en el `package.json` de la raíz —
  `cross-spawn: 7.1.2` y `engine.io: 6.6.13` (el parche mínimo no vulnerable de cada línea). Se
  fijó la versión en vez de silenciar el aviso con `auditConfig.ignoreGhsas`: el escáner de
  seguridad del proyecto no se debilita (regla del proyecto desde M8c).
- **Verificación:** `pnpm audit --prod --audit-level=high` → «No known vulnerabilities found».
  Con las dependencias parcheadas: `game-server` **51 passed / 3 skipped** (los tests de WebSocket,
  que son los que ejercitan engine.io), API **287 passed / 8 skipped**, web **107 passed**, y
  `pnpm build` de los 7 paquetes.
- **Qué falta / a vigilar:** `cross-spawn` 7.1.x sigue siendo la línea 7; cuando los padres migren a
  la 8 (o a `execa` 9) el override se puede retirar. Conviene revisar el aviso en cada corrida: un
  gate de auditoría que falla por un aviso del día anterior es información, no ruido.

### ISSUE-011: `pnpm dev:all` no arrancaba en Windows y fallaba con el shebang en CRLF

- **Detalle:** tres fallos distintos del arranque local, todos en Windows y todos reproducidos en
  esta rama:
  1. **`spawnSync pnpm ENOENT`.** `scripts/dev-all.mjs` invocaba `spawnSync('pnpm', ...)`. En
     Windows `pnpm` es el shim `pnpm.cmd`, y Node **no** resuelve `.cmd` sin `shell: true`, aunque
     `pnpm --version` funcione en la terminal. El mensaje (`WARN Local package.json exists, but
node_modules missing`) apuntaba a la causa equivocada: la instalación estaba bien.
  2. **`SyntaxError: Invalid or unexpected token` en `scripts/dev-all.mjs`.** El archivo llegaba
     con fin de línea CRLF (típico de una descarga ZIP o de `core.autocrlf`), que empuja el shebang
     `#!/usr/bin/env node` a la línea 2 y deja de ser válido para ESM. No había `.gitattributes`.
  3. **`node_modules` faltante se detectaba tarde.** Sin instalar dependencias, el script bajaba
     imágenes Docker y recién moría en el build de los paquetes compartidos, sin decir qué hacer.
- **Resolución:** (a) el orquestador resuelve pnpm por `npm_execpath` → CLI de corepack → `pnpm`
  pelado, ejecutándolo con el Node actual y usando `shell: true` sólo si el candidato es un `.cmd`;
  (b) `.gitattributes` con `* text=auto eol=lf` (y CRLF explícito para `.bat`/`.cmd`); (c) chequeo
  temprano de dependencias y mensajes accionables para los puertos cerrados, en lugar de un stack
  trace.
- **Verificación:** el camino completo se corrió con pnpm **fuera del PATH** y `npm_execpath`
  vacío (simulando el Windows real): el build de `@truco/engine`/`shared`/`ui` se ejecutó y el
  script avanzó hasta las migraciones. Sin `node_modules` corta con código 1 y el mensaje correcto.
  Con Docker Compose caído y `--skip-docker`, informa los puertos en vez de lanzar una excepción.
  Regresión: lint 12/12, typecheck 12/12, tests 12/12 (API 287, web 107, game-server 51) y
  build 7/7.
- **Qué falta / a vigilar:** el arreglo se validó en Linux simulando los dos escenarios de Windows;
  la confirmación final es la corrida del usuario en su PC. El retraso del espectador y el
  `--dry-run` no se corrieron con un PostgreSQL real en el sandbox (no hay Docker), sólo con
  sockets TCP falsos: la migración se detuvo ahí a propósito y el resto quedó cubierto por los
  tests de integración de la API en CI.

### ISSUE-012: la CSP de desarrollo dejaba la PWA y el panel en blanco

- **Detalle:** con `pnpm dev:all`, `http://localhost:5173` mostraba una página en blanco y la
  consola sólo emitía «Refused to execute inline script because it violates the following Content
  Security Policy directive: "script-src 'self'"». Causa: `vite.config.ts` de `apps/web` y de
  `apps/admin` aplicaban a **todos** los entornos —incluido `server`— las cabeceras de producción,
  y en modo dev Vite inyecta el preamble de React Refresh como `<script type="module">` **inline**.
  Al bloqueárselo, `main.tsx` nunca se ejecutaba y `#root` quedaba vacío.
- **Por qué no lo detectaba nadie:** la suite E2E corre contra `vite preview`, que sirve el build
  real sin scripts inline, así que la CSP estricta ahí es correcta y pasa. El modo dev no tenía
  ninguna prueba que lo cubriera.
- **Resolución:** `webSecurityHeaders` y `adminSecurityHeaders` aceptan `allowInlineDevScripts`, que
  añade `'unsafe-inline'` **sólo** a `script-src`. Cada config separa `serverSecurityHeaders` (dev,
  con la excepción) de `previewSecurityHeaders` (estricta). El nginx de producción no se tocó y
  sigue con `script-src 'self'`.
- **Verificación:** dev sirve `script-src 'self' 'unsafe-inline'` en `:5173` y en el panel, mientras
  `vite preview` sigue sirviendo `script-src 'self'` sin scripts inline y `infra/docker/nginx-web.conf`
  conserva la política estricta. Regresión en `packages/shared/tests/`: la CSP estricta por defecto,
  la excepción habilitada explícitamente y un test que exige que cada `vite.config.ts` separe
  `server` de `preview`.
- **Qué falta / a vigilar:** `'unsafe-inline'` en `script-src` desactiva buena parte de la protección
  de la CSP contra XSS. Nunca debe activarse en `preview`, en `nginx` ni con `production: true`.

### ISSUE-013: el CI falló por `docs/openapi.v1.json` desactualizado, no por el código

- **Detalle:** el commit `5f54b0e` (pantallas web de M11a) hizo fallar el job «Lint, Typecheck, Fast
  Tests & Build» en un solo test: `serves GET /v1/openapi.json in exact parity with docs/openapi.v1.json`
  (`users-authz-and-privacy.spec.ts`). El documento servido tenía las rutas nuevas de comunidades y el
  archivo versionado era anterior. Los otros **331** tests pasaban.
- **Por qué no lo detectó el spec de OpenAPI:** `openapi-coverage.spec.ts` verifica que el documento
  generado coincida con el **router real**; la paridad con el **archivo versionado** la verifica otro
  spec, en otro módulo. Agregar rutas y correr sólo la suite de OpenAPI deja el hueco abierto.
- **Por qué el mensaje no ayudaba:** el diff de la aserción imprime el documento entero; GitHub lo
  truncó y la anotación del check-run llegó cortada. Lo que sirvió fue mirar las anotaciones del
  check-run (`check-runs/<id>/annotations`), no los logs del job: la descarga de logs por API devolvió
  `EOF` del blob de Azure.
- **Resolución:** se regeneró con `npx tsx scripts/generate-openapi.mjs` dentro de `apps/api`
  **después** de compilar (el script importa `dist/modules/openapi/openapi.document.js`; con `dist/`
  ausente falla con `ERR_MODULE_NOT_FOUND`). Documento resultante: 0.9.0, 130 paths, 149 operaciones,
  206 esquemas. Commiteado con la moderación de comunidades (`beba26c`).
- **Qué falta / a vigilar:** no hay chequeo local que avise «cambiaste rutas y no regeneraste el
  documento». Candidato: paso de `pnpm test` en el spec de cobertura que compare contra el archivo
  versionado, para que el fallo aparezca en el `pnpm openapi` de siempre y no en un job de CI.

### ISSUE-014: los tests de la API no typechequean, así que `admin.adminId` pasó la suite y rompió el build

- **Detalle:** la moderación de comunidades registraba el actor del staff con `admin.adminId` en el
  `detail` de la bitácora. `AdminPrincipal` **no tiene** ese campo: tiene `userId`, `sessionId`,
  `nickname`, `email`, `role` y `permissions`. Los **9** tests de `communities-admin.spec.ts` pasaban
  (Vitest transpila con esbuild, sin chequear tipos) y quien falló fue `tsc -p tsconfig.build.json`
  dentro de `pnpm build`: **4 errores `TS2339`** y el job «Build workspace packages and apps» en
  **cinco** jobs de CI a la vez, incluidos los E2E que no tienen nada que ver.
- **Por qué es peligroso:** el dato quedaba como `undefined` en el JSON de la bitácora, no como error.
  Un test que sólo mira el `action` no lo detecta nunca; un build sí, pero tarde y en el job
  equivocado.
- **Resolución:** el actor se registra como `adminUserId: admin.userId` (además del `actorId` de
  `audit_logs`, que ya usaba `userId` porque tiene clave foránea a `users`). Verificado con
  `pnpm typecheck` (**12/12**), `pnpm build` (**7/7**) y la suite completa de la API
  (**333 passed, 8 skipped, 0 failed**).
- **Qué falta / a vigilar:** correr `pnpm typecheck` **antes** de commitear no es opcional en este
  repo, y `vitest run` no lo reemplaza. Candidato: que el script `test` de `apps/api` encadene
  `tsc --noEmit` (o que el pre-commit hook lo haga) para que la brecha no dependa de la disciplina.

### ISSUE-015: un aviso de `ws` publicado en el día tumbó el gate de `pnpm audit` (tercero de la serie)

- **Severidad:** Alta (es el transporte WebSocket debajo de `socket.io`).
- **Estado:** **Resuelto** en la misma rama, con `pnpm.overrides`.
- **Detalle:** el job «Lint, Typecheck, Fast Tests & Build» del commit `29f7333` pasó todos los tests
  y falló en el primer paso, `pnpm audit --prod --audit-level=high`:
  - `ws` 8.21.3 → [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)
    («Memory exhaustion DoS via unbounded automatic pong responses»), vulnerable `>=8.0.0 <8.23.0`,
    parche `>=8.23.0`.
  - Llega por tres caminos, todos con el mismo padre: `socket.io@4.8.4 → socket.io-adapter@2.5.8 → ws`
    en la API y en el `game-server`, y `socket.io-client@4.8.4 → engine.io-client@6.6.8 → ws` en la web.
- **Por qué no alcanza con actualizar el padre:** `socket.io` 4.8.4 es la última de su línea y sigue
  pidiendo `ws` 8.21.3 por `socket.io-adapter`.
- **Resolución:** `pnpm.overrides` → `ws: 8.23.1` (última de la línea 8). Se fija la versión, no se
  silencia el aviso con `auditConfig.ignoreGhsas`, igual que en ISSUE-010.
- **Verificación:** `pnpm audit --prod --audit-level=high` → **«No known vulnerabilities found»**. Con
  el `ws` parcheado: `game-server` **51 passed / 3 skipped** (los tests de WebSocket, que son los que
  ejercitan el transporte), API **333 passed / 8 skipped**, web **107 passed**, y `pnpm typecheck`
  **12/12**. El lockfile fija `ws@8.23.1`.
- **Qué falta / a vigilar:** es el **tercer** aviso que aparece «solo» entre dos commits sin tocar
  dependencias (ISSUE-010 tenía dos). El gate hace bien en fallar, pero el mensaje de la anotación no
  incluye la tabla del audit, así que desde el check-run no se ve qué paquete es: conviene hacer que el
  paso publique la salida de `pnpm audit` como anotación, igual que hace el de tests.
