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
     - En CI / entornos con `DATABASE_URL` definido: sobre **PostgreSQL 16 real (`pg.Pool`)**, aislando cada test en una base efímera propia (`CREATE DATABASE truco_test_<id>`, copiada de una plantilla migrada; ver ISSUE-014) para ejecución paralela determinista y verificando que `CI=true` jamás omita `DATABASE_URL`.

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
- **Actualización (2026-12-02):** el costo de crear bases bajó con ISSUE-014. El `timeout` de 20 s del
  caso se mantiene.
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
- **Detalle (situación anterior al arreglo):** `docs/openapi.v1.json` se mantiene en paridad **exacta** con lo que sirve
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

---

### ISSUE-013: Una sanción durante el arranque de la partida dejaba al sancionado adentro

- **Severidad:** Media (ventana corta).
- **Estado:** Resuelto (2026-12-02). Se registró primero en la rama `chore/verification-skills`.
- **Detalle (game-server):** `RoomActor.evictUser` no pasaba por `enqueue`, así que rompía el «un
  solo escritor por sala». Si llegaba mientras `startMatchIfAllReady` esperaba al store, el
  `SYSTEM_ABANDON` se perdía y la partida arrancaba con el sancionado sentado. La misma carrera
  existía mientras un `table.join` esperaba la consulta de moderación.
- **Detalle (API):** una suspensión o expulsión no sacaba al usuario de la cola de emparejamiento, y
  quien llegaba después quedaba emparejado con él.
- **Arreglo:** `evictUser` se encola en la sala (las salas se recorren en paralelo, para que una
  trabada no demore a las demás). La sanción borra la entrada de la cola, y el alta
  relee el estado de la cuenta después de encolar.
- **Regresión:** `apps/game-server/tests/moderation-eviction.spec.ts` y los dos casos `ISSUE-013` de
  `apps/api/src/modules/admin/tests/admin.spec.ts`.
- **Queda:** el estado de la cuenta se relee sólo cuando el pedido queda encolado. Si la sanción cae
  mientras otro pedido (o el del propio sancionado) está formando el cruce, la mesa se crea con él
  adentro. El game-server le impide sentarse, y los demás esperan en una mesa que no arranca hasta
  que vence. La ventana es de milisegundos y ya existía antes. Arreglo probable: releer el estado de
  todos antes de crear la mesa y devolver a la cola a los demás. Ver también ISSUE-020.

---

### ISSUE-014: Tests de la API que pasaban los 5 s en una máquina de muchos núcleos

- **Severidad:** Baja (sólo tests), pero dejaba la suite completa en rojo al azar.
- **Estado:** Resuelto (2026-12-02).
- **Detalle:** en una PC de 12 hilos, tests de `ratings.service.spec.ts` que solos tardan menos de
  0,6 s superaban el límite global de 5 s, y no siempre los mismos. Dos causas: cada test migraba una
  base desde cero (unos 900 ms) y todos los hilos compartían un solo PostgreSQL.
- **Arreglo:** `globalSetup` migra una base plantilla por corrida y cada test la copia (mediana de
  105 ms con la suite completa), y Vitest usa como máximo 6 hilos. Con eso la suite de la API quedó
  estable sola, pero con todo el monorepo en paralelo un caso de ratings llegó a 5,02 s (1 de 6
  corridas). Por eso ese bloque declara 20 s. El límite global sigue en 5 s.

---

### ISSUE-015: La sala de espera pedía el detalle de la mesa en un bucle

- **Severidad:** Alta (bloqueaba el despliegue).
- **Estado:** Resuelto (2026-12-02).
- **Detalle:** `table.state` incluye los asientos vacíos, y la pantalla recargaba mientras la cantidad
  de asientos difiriera de los ocupados. Pasaba en **toda** sala con un asiento libre (medido: 1506
  `GET /v1/tables/:id` en 10 s con un jugador esperando) y también al salir de una práctica. Además,
  «Salir» en práctica no liberaba el asiento.
- **Arreglo:** la recarga depende de quién está sentado, y «Salir» en práctica libera el asiento.
- **Regresión:** `apps/web/tests/table-leave-and-reload.spec.tsx`.
- **Otras pantallas:** el detalle de torneo (cada 5 s) y de liga (cada 15 s) refrescan a ritmo fijo y
  se detienen al salir; las listas y la vista de espectador no repiten pedidos.

### ISSUE-016: La API no tenía límite HTTP general

- **Severidad:** Alta (bloqueaba el despliegue).
- **Estado:** Resuelto (2026-12-02, ADR-038).
- **Detalle:** `RATE_LIMIT_HTTP_MAX` estaba en el esquema de entorno y nadie lo leía.
- **Regresión:** `apps/api/src/common/rate-limit/tests/http-rate-limit.spec.ts`.

### ISSUE-017: `check:bundle` del panel fallaba en Windows

- **Severidad:** Baja.
- **Estado:** Resuelto (2026-12-02).
- **Detalle:** `execFileSync('corepack', …)` daba `ENOENT` porque en Windows es un `.cmd`. Ahora se
  ejecuta el binario de Vite con el mismo Node.

### ISSUE-018: Una recarga fallida reemplaza la sala de espera por un error

- **Severidad:** Baja.
- **Estado:** Abierto (2026-12-02).
- **Detalle:** `WaitingRoomScreen` usa la misma carga para la primera vez y para las recargas. Si una
  recarga falla (red, `429`), toda la sala se cambia por la pantalla de error aunque ya hubiera datos.
- **Arreglo probable:** conservar el último detalle y avisar sin reemplazar la pantalla.

### ISSUE-019: Los tests de la API comparten la cola de emparejamiento de Redis

- **Severidad:** Baja (sólo tests).
- **Estado:** Abierto (2026-12-02).
- **Detalle:** sin un store inyectado, todas las suites usan el prefijo `truco:mm:`. Una entrada que
  queda encolada puede emparejarse en otra suite o en la corrida siguiente (en CI Redis nace vacío).
  `admin.spec.ts` ya usa su propia cola.
- **Arreglo probable:** prefijo aleatorio bajo Vitest, como hace `createAdaptiveRateLimitStore`.

### ISSUE-020: Una sanción no libera el asiento de lobby que el jugador todavía no ocupó

- **Severidad:** Baja.
- **Estado:** Abierto (2026-12-02). Ya existía antes de `fix/post-verification`.
- **Detalle:** la expulsión actúa sobre los asientos del game-server. Quien está sentado en una mesa
  `WAITING` y todavía no entró por WebSocket conserva el asiento en la base hasta que la mesa vence.
  No puede jugar: el game-server rechaza su `table.join`.
- **Arreglo probable:** al suspender o expulsar, liberar desde la API sus asientos en mesas `WAITING`.

### ISSUE-021: Los E2E del panel administrativo fallan

- **Severidad:** Media (accesibilidad real y una prueba que no está en CI, así que nadie lo veía).
- **Estado:** **Resuelto** (2026-12-03).
- **Detalle:**
  1. `accessibility-audit.spec.ts`: contraste 3.85 (se exige 4.5) en texto de 10 px, color `#78837a`
     sobre `#122a22`.
  2. `admin-panel.spec.ts`: `getByRole('status')` encuentra dos elementos tras tomar un caso.
  3. Al correr las dos pruebas seguidas, la segunda puede reutilizar el código TOTP de la misma
     ventana de 30 s y recibe «Código 2FA inválido o ya utilizado».
- **Por qué el CI no los detecta:** no los corre. `ci.yml` ejecuta Playwright sólo sobre
  `@truco/web`; del panel corre el build, los tests de Vitest y `check:bundle`.
- **El contraste no depende de la máquina (2026-12-03):** el color sale de `text-ivory/45` en
  `apps/admin/src/components/primitives.tsx` (`IdChip`, 10 px). El panel declara `color-scheme: dark`
  y su CSS compilado no tiene `prefers-color-scheme`; medido en Chromium con tema claro y oscuro da
  lo mismo (`#78837a` sobre `#122a22`, 3,86). En otra máquina fallaría igual si se corriera.
- **Resolución:** `text-ivory/60` en el chip (con `/45`, axe da 9 infracciones: detalle de reporte,
  replay y fair play a 360, 768 y 1200 px; con `/60`, ninguna). Un solo aviso en pantalla, un
  administrador de prueba por spec y job `admin-e2e` en el CI. El stack E2E siembra un caso de fair
  play para que esa vista no se audite vacía.
- **Sin medir:** las tablas de torneos y ligas con datos (`text-ivory/50` y `/55`). En el stack E2E
  del panel esas vistas están vacías.

---

### ISSUE-022: `ws` vulnerable tumbó el gate de `pnpm audit`

- **Severidad:** Alta (denegación de servicio por memoria en el transporte de los WebSocket).
- **Estado:** **Resuelto** (2026-12-03) con `pnpm.overrides`.
- **Detalle:** [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr), vulnerable
  `>=8.0.0 <8.23.0`. La 8.21.3 llegaba por `socket.io-adapter` y `engine.io-client`. El CI cortaba en
  la auditoría y no corría formato, lint, typecheck, tests ni build.
- **Resolución:** `ws: 8.23.1` en `pnpm.overrides`, como en ISSUE-010. Queda una sola copia de `ws`.
- **Verificación:** `pnpm audit --prod --audit-level=high` sin avisos. Suite completa 768/768 con
  PostgreSQL y Redis reales, build, y 6 pruebas E2E de partidas por WebSocket.
- **A vigilar:** retirar el override cuando los padres pidan `ws >=8.23.0`.
- **Fuera del gate:** `pnpm audit` sin `--prod` todavía lista avisos en herramientas de desarrollo
  (`vitest`, `tinypool`, `vite`, entre otras).

---

### ISSUE-023: `write ECONNABORTED` de ioredis sin manejar

- **Severidad:** Baja en los tests. En el servidor, ningún error de conexión quedaba registrado.
- **Estado:** **Resuelto** (2026-12-03).
- **Causa 1:** ningún cliente de ioredis, cola ni worker registraba `on('error')`.
  - Ahora cada app los crea en un solo archivo (`apps/api/src/common/redis/redis-client.ts` y
    `apps/game-server/src/redis-client.ts`), con log acotado y `truco_redis_errors_total{client}`.
- **Causa 2:** el apagado cerraba el cliente de presencia sin esperar las desconexiones del lobby.
  - Arreglado en ADR-039. En `lobby-rate-limit-and-caps.spec.ts`, `ECONNABORTED` apareció en 10 de
    12 corridas sin el arreglo y en 0 de 12 con él (PC con Windows).
- **Encontrado al reproducirlo:** con un socket del lobby conectado, `app.close()` no terminaba
  nunca. Lo corrige el mismo cambio (`lobby-shutdown-presence.spec.ts`).

---

### ISSUE-024: Avisos críticos y altos en herramientas de desarrollo

- **Severidad:** Media. No entran en producción (`pnpm audit --prod` no da avisos), pero corren en
  las PCs de desarrollo y en el CI.
- **Estado:** **Resuelto** (2026-12-04) con `vitest` 4.1.12.
- **Total de `pnpm audit` antes:** 3 críticos, 1 alto, 18 moderados y 2 bajos.

| Severidad | Paquete  | Aviso               | Quién lo trae                                                                                    | Instalada | Vulnerable | Corregida |
| --------- | -------- | ------------------- | ------------------------------------------------------------------------------------------------ | --------- | ---------- | --------- |
| Crítica   | vitest   | GHSA-5xrq-8626-4rwp | Dependencia directa (raíz y paquetes con tests)                                                  | 2.1.9     | `<3.2.6`   | `>=3.2.6` |
| Crítica   | tinypool | GHSA-5gmw-xhrv-c9v3 | `vitest@2.1.9 > tinypool`                                                                        | 1.1.1     | `<=2.1.0`  | `>=2.1.1` |
| Crítica   | tinypool | GHSA-85c8-ppgw-ccpr | `vitest@2.1.9 > tinypool`                                                                        | 1.1.1     | `<2.1.2`   | `>=2.1.2` |
| Alta      | vite     | GHSA-587h-7wmj-h5pm | `vitest@2.1.9 > vite`, también vía `@vitest/mocker` y `vite-node`. El de web y admin es `6.4.6`. | 5.4.21    | `<=6.4.3`  | `>=6.4.4` |

- **Resolución:** `vitest` y `@vitest/coverage-v8` pasan a 4.1.12 en todos los paquetes. Vitest 4 ya
  no usa `tinypool`, y el `vite` que trae es el mismo 6.4.6 de la web y el panel: queda una sola copia.
  `vitest` 3.2.x no alcanzaba, porque sigue pidiendo `tinypool ^1.1.1`.
- **Lo que rompía:** vitest 4 corta por timeout también los tests sincrónicos. El lote de 40 partidas
  de 2v2 de `team-responder-equivalence.spec.ts` tardaba 19,3 s en el runner (límite 5 s); vitest 2 lo
  dejaba pasar. Se movió a `team-responder-equivalence.slow.spec.ts`, que corre el job de tests lentos.
  Las simulaciones con fast-check de `view.spec.ts` también pasan los 5 s en el runner (49 s el
  archivo), pero cuidan la privacidad de las vistas y siguen en la suite rápida. El motor vuelve al
  tope por defecto de 5 s, y sólo los `describe` de `view.spec.ts` tienen 60 s.
- **Sigue haciendo falta:** `apps/web/tests/setup/jsdom-web-storage.ts`. Sin él, con vitest 4 fallan 22
  pruebas de la web (ISSUE-026).
- **Después:** `pnpm audit` da 5 moderados y 1 bajo, ninguno crítico ni alto.

---

### ISSUE-025: Los contadores copiados del game-server no salían en `/v1/metrics`

- **Severidad:** Media (`truco_ws_errors_total`, `truco_ws_reconnections_total` y
  `truco_jobs_failed_total` faltaban en la exposición, y una alerta sobre ellos no podía dispararse).
- **Estado:** **Resuelto** (2026-12-03).
- **Causa:** `MetricsRegistry.set` guardaba siempre en los gauges y `render` leía los contadores de
  otro mapa.

---

### ISSUE-026: Los tests de `@truco/web` fallan con Node 25 o superior

- **Severidad:** Baja.
- **Estado:** **Resuelto** (2026-12-04). El repositorio pasa a Node 26 (ADR-040).
- **Causa:** Node 25+ define `localStorage` y `sessionStorage` en el global como getters que devuelven
  `undefined` sin `--localstorage-file`. Vitest 2.1.9 no pisa una propiedad global que ya existe, así
  que el storage de jsdom quedaba tapado: 21 de 112 pruebas fallaban con `reading 'clear'`.
- **Resolución:** `apps/web/tests/setup/jsdom-web-storage.ts` instala el storage de jsdom. Sin
  `NODE_OPTIONS`. Lo cubre `tests/web-storage-env.spec.ts`.
- **Relacionado:** los tests de la API y del game-server tampoco heredan el `.env` que cargue la
  terminal (`scripts/testing/isolate-test-env.mjs`).

---

### ISSUE-027: Detalles menores del apagado y de las métricas de Redis

- **Severidad:** Baja.
- **Estado:** **Resuelto** (2026-12-04), señalados en la revisión de ADR-039.
- `InternalNonceStoreService` cierra Redis en `onModuleDestroy`, antes de que se cierre HTTP: una RPC
  interna que llegue en esa ventana falla. Ya pasaba; la espera de presencia alarga la ventana.
- `truco_redis_errors_total{client="lifecycle-worker"}` cuenta todo `error` del worker de BullMQ,
  incluidos fallos de bloqueo de jobs que no son de conexión. Conviene mirar el log antes de culpar a
  Redis.
- **Resolución:**
  - El store de nonces cierra Redis en `onApplicationShutdown`, después del cierre HTTP. Lo cubre
    `internal-nonce-shutdown.spec.ts`, que consume un nonce en el `close` del servidor.
  - `truco_redis_errors_total` suma la label `kind` (`connection` u `other`). Ver `docs/RUNBOOKS.md`.
  - `api-sigterm.spec.ts` manda `SIGTERM` real a la API con un socket del lobby conectado y exige que
    salga en menos de 10 s. Corre en Linux con PostgreSQL y Redis; en Windows se omite porque no hay
    señales POSIX.

---

### ISSUE-028: UUIDv7 puede salir fuera de orden dentro del mismo milisegundo

- **Severidad:** Baja (el id sigue siendo único; se pierde el orden entre dos del mismo milisegundo).
- **Estado:** **Resuelto** (2026-12-04). Anterior a `fix/admin-ci-and-redis-errors`.
- **Causa:** `generateUuidV7` arranca el contador de 12 bits en un valor al azar y, al llegar a 4095,
  vuelve a 0. Medido: 93 pares fuera de orden en 400.000.
- **Efecto visible:** `database.spec.ts` falla de forma intermitente, cerca de 1 de cada 4096
  corridas por par comparado.
- **Resolución (ADR-041):**
  - Un solo `generateUuidV7` en `@truco/shared`, monotónico dentro del proceso. El game-server usaba
    otro, sin contador, para los ids de partida. `database.spec.ts` deja de depender del azar.
  - Los listados de negocio ordenan por tiempo y desempatan por id, con cursor `<ms>~<id>`.
- **Clasificación de los lugares que ordenan o paginan por id:**

| Lugar                                           | Tipo         | Antes                       | Ahora                            |
| ----------------------------------------------- | ------------ | --------------------------- | -------------------------------- |
| Notificaciones sociales                         | Negocio      | Orden y cursor por `id`     | `created_at` + `id`              |
| Historial de partidas (`/v1/users/:id/matches`) | Negocio      | Orden y cursor por `id`     | `ended_at` + `id`                |
| Panel: usuarios, reportes y auditoría           | Negocio      | Cursor sólo por `createdAt` | `created_at` + `id`              |
| Libro de monedas (`VIRTUAL_COIN`)               | Negocio      | Sin orden por id            | Sin cambio: `SUM` e idempotencia |
| Eventos de partida                              | Negocio      | Ordenan por `seq`           | Sin cambio                       |
| Chat                                            | Negocio      | No se guarda                | Sin cambio                       |
| Desempates `orderBy(..., id)` tras una fecha    | Presentación | Id como desempate           | Sin cambio                       |

- **A vigilar:** el estado del generador es del módulo. Un llamador que inyecta un reloj más de 10 s
  anterior (por ejemplo `completedAt` de un evento de fin de partida que llega tarde) reinicia el
  contador. Ningún listado depende de eso, porque el orden sale de la columna de tiempo.

---

### ISSUE-029: `gh run watch --exit-status` devolvió 0 en una corrida fallida

- **Severidad:** Media para el proceso (un CI en rojo puede pasar por verde).
- **Estado:** Mitigado (2026-12-04).
- **Detalle:** en la corrida `47342421542` de `main`, `gh run watch --exit-status` terminó con 0 aunque
  el job `Lint, Typecheck, Fast Tests & Build` había fallado.
- **Mitigación:** para esperar el CI se lee la conclusión de cada job con
  `gh run view <id> --json jobs` y se exige `success` en todos.

---

### ISSUE-030: `table-leave-and-reload.spec.tsx` fallaba bajo carga

- **Severidad:** Baja (tumbó el primer CI de `main` tras el merge del #15).
- **Estado:** **Resuelto** (2026-12-04).
- **Causa:** el test esperaba 150 ms con un timer real y después contaba pedidos. Con la CPU cargada,
  el timer vencía entre el render de la sala de espera y su efecto, y ese pedido pendiente caía en el
  `rerender`: `expected 3 to be 2`.
- **Resolución:** la espera es un `act` asíncrono vacío, que termina cuando no queda trabajo de React.
  30 corridas seguidas sin fallas, y 15 más con la CPU saturada.

---

### ISSUE-031: `generate-openapi.mjs` fallaba en Windows

- **Severidad:** Baja.
- **Estado:** **Resuelto** (2026-12-04).
- **Causa:** `import()` recibía una ruta de Windows (`ERR_UNSUPPORTED_ESM_URL_SCHEME`) y Prettier se
  llamaba por `node_modules/.bin`, que en Windows no es un ejecutable.
- **Resolución:** `pathToFileURL` y Prettier por `process.execPath`. La paridad del documento con
  `GET /v1/openapi.json` ya la verifica `users-authz-and-privacy.spec.ts` en el CI.

---

### ISSUE-032: el cursor `<ms>~<id>` pierde los microsegundos de `timestamptz`

- **Severidad:** Baja (hoy no ocurre).
- **Estado:** Abierto (2026-12-04).
- **Detalle:** las columnas guardan microsegundos y el cursor lleva milisegundos. Hoy todas las
  escrituras de los listados paginados pasan un `Date` de JS, así que no hay microsegundos. Si una
  inserción futura usa `defaultNow()`, una fila del mismo milisegundo que el borde de página podría
  saltearse.
- **Arreglo posible:** columnas `timestamp(3)` o truncar a milisegundos en la comparación.

---

### ISSUE-033: `/v1/admin/users` y `/v1/admin/audit` no están en el OpenAPI

- **Severidad:** Baja.
- **Estado:** **Resuelto** (2026-12-04).
- **Detalle:** de los listados del panel sólo `/v1/admin/reports` está documentado. El contrato del
  cursor de usuarios y auditoría vive sólo en `@truco/shared` y en `docs/API.md`.
- **Resolución:** los dos listados están en `openapi-m7.fragment.ts`, con sus filtros, el cursor
  `<ms>~<id>`, el permiso que piden (`users:read` y `audit:read`) y la respuesta derivada del esquema
  Zod. Salen de la lista de rutas sin documentar de `openapi-coverage.spec.ts`, y el test de paridad
  con `docs/openapi.v1.json` pasa (99 rutas, antes 97).
- **Pendiente menor:** `lastSeenAt` del listado de usuarios devuelve el `updatedAt` de la cuenta. El
  contrato sólo dice texto o `null`, y el OpenAPI sigue al contrato.

---

### ISSUE-034: `accessibility-audit.spec.ts` del panel no pasa por el typecheck

- **Severidad:** Baja.
- **Estado:** **Resuelto** (2026-12-04).
- **Detalle:** `apps/admin/e2e` no está en ningún `tsconfig`. Un `tsc` suelto sobre el spec da 7
  errores, todos previos (`impact` que puede ser `null` y el tipo literal de `currentViewport`).
- **Resolución:** `apps/admin/e2e/tsconfig.json` y el script `typecheck` del panel lo compila, así que
  `pnpm typecheck` del CI lo cubre. Los 7 errores se corrigieron sólo con tipos. El `lint` del panel
  también suma `e2e`.

---

### ISSUE-035: La API sale con código 1 y sin ningún log si la base no existe

- **Severidad:** Media (un arranque fallido en producción no deja rastro de la causa).
- **Estado:** **Resuelto** (2026-12-04).
- **Detalle:** con `DATABASE_URL` apuntando a una base inexistente, `node --import tsx src/main.ts`
  termina con `1` y no escribe nada ni en stdout ni en stderr. Se vio porque `api-sigterm.spec.ts`
  borraba su base antes de arrancar la API y el CI sólo mostraba `ECONNREFUSED`.
- **Causa:** la API crea Nest con `logger: false` y sin `abortOnError: false`. Ante un error de
  arranque, Nest no lo puede escribir y llama a `process.exit(1)` antes de que llegue a `main.ts`.
- **Encontrado al revisarlo:** con Redis caído, la API quedaba colgada sin escuchar y sin salir, y el
  game-server arrancaba y respondía `/health` 200 sin su store.
- **Resolución:**
  - `abortOnError: false`: el error llega a `main.ts`, que lo escribe por stderr y sale con 1 en las
    dos apps (`exitOnStartupFailure` en `@truco/shared`). El mensaje encadena las causas y reemplaza
    toda URL por `<url>`, así que no salen usuario, clave ni cadena de conexión.
  - Las dos apps prueban Redis una vez antes de arrancar (`assertRedisReachable`), sin reintentos.
  - Ejemplos de lo que queda en stderr:
    - `api: no pudo arrancar: No se pudo abrir la base de PostgreSQL: … does not exist`
    - `game-server: no pudo arrancar: Redis no responde: connect ECONNREFUSED …`
- **Verificación:** `apps/api/src/main.spec.ts` (PostgreSQL inalcanzable, base inexistente y Redis
  caído) y `apps/game-server/tests/main-startup.spec.ts` (Redis caído). Fallaban antes del arreglo:
  stderr vacío en la API y proceso colgado hasta el `SIGKILL` con Redis caído.

---

### ISSUE-036: `apps/web/e2e` no pasa por el typecheck ni por el lint

- **Severidad:** Baja.
- **Estado:** Abierto (2026-12-04).
- **Detalle:** el mismo hueco que tenía el panel (ISSUE-034). `apps/web/e2e` no está en ningún
  `tsconfig` y el `lint` de la web es `eslint src tests`. No se revisó cuántos errores tiene.

---

### ISSUE-037: el game-server sienta en una mesa privada a cualquier cuenta que conozca su `roomId`

- **Severidad:** Alta (una cuenta ajena ocupa el asiento de un cruce de torneo, una partida de liga
  o una mesa privada por invitación).
- **Estado:** **Resuelto** (2026-12-06) en `fix/private-table-admission`. Visto al leer el código para
  el plan de M11a (riesgo R1, decisión abierta 19).
- **Reproducción:** `apps/api/src/modules/lobby/tests/private-table-admission.spec.ts`, con la API y
  el game-server reales. Una cuenta logueada pide `POST /v1/auth/ws-ticket`, manda `table.join` con
  el `roomId` y recibe `table.state` sentada en el asiento 0. Pasó en los tres casos antes del
  arreglo: cruce de torneo privado, partida de liga y mesa privada por invitación.
- **Causa:**
  - `evaluateSeatJoin` (`apps/game-server/src/rooms/room-seat-ops.ts`) sentaba cualquier ticket de
    jugador en el primer asiento libre si la mesa no estaba en juego.
  - El ticket de jugador (`WsAuthTicketClaimsSchema`) no decía para qué mesa era, y
    `RoomProvisionSpecSchema` no llevaba participantes. El game-server no tenía con qué distinguir
    a un participante de un extraño.
  - Los `roomId` de torneos y ligas se ven en `/mesa/:id/mirar`.
- **Resolución (ADR-042):**
  - `RoomProvisionSpecSchema.admission`: `OPEN` o `GRANT_REQUIRED`, obligatorio. Toda mesa privada
    se aprovisiona `GRANT_REQUIRED`: invitación, práctica, matchmaking, desafío, torneo y liga.
  - `WsAuthTicketClaimsSchema.playerRoomGrant`: lo firma sólo `POST /v1/tables/:id/seat-ticket`,
    después de comprobar que la cuenta ocupa un asiento activo de la mesa en `table_seats`.
  - Una sala `GRANT_REQUIRED` sólo sienta a alguien nuevo con `playerRoomGrant === roomId`. Si no,
    responde `NOT_FOUND` con el mismo mensaje que un `roomId` inexistente, antes de cualquier otro
    chequeo (moderación, partida activa en otra sala, partida en curso), así ningún error confirma
    que la mesa existe. Quien ya tiene asiento reconecta con cualquier ticket de jugador.
  - El snapshot guarda `admission`. Una sala privada guardada antes del arreglo se recupera como
    `GRANT_REQUIRED`.
  - La web pide el ticket de asiento en cada conexión y reconexión a `/mesa/:id`. Los E2E de torneo
    2v2 y de la mesa de seis también.
- **Verificación:**
  - `private-table-admission.spec.ts`: la cuenta ajena recibe `NOT_FOUND` y la API le responde 404 al
    pedir el permiso, en las tres mesas. Los participantes se sientan con su permiso. El permiso de
    una mesa propia no abre otra. Quien ya está sentado reconecta con un ticket común.
  - `apps/game-server/tests/room-admission.spec.ts`: la respuesta sin permiso es idéntica a la de un
    `roomId` inexistente, también con partida activa en otra sala; permiso de otra sala, partida en
    curso, sala `OPEN`, espectador que intenta sentarse y sala guardada sin `admission`.
- **Queda abierto:** las mesas públicas siguen `OPEN`. Una cuenta puede sentarse por WebSocket sin
  pasar por `POST /v1/tables/:id/join`, y entonces el asiento del game-server no coincide con
  `table_seats`. No es un problema de privacidad, porque la mesa está listada y cualquiera puede
  sentarse por la API. Está en `docs/THREAT_MODEL.md` como riesgo abierto.

---

### ISSUE-038: `quit()` en pleno handshake de Redis descarta los comandos encolados

- **Severidad:** Media.
- **Estado:** En curso (2026-12-06). Arreglado sólo en el store de nonces.
- **Detalle:**
  - Mientras ioredis hace el handshake (estado `connect`), escribe `QUIT` enseguida porque tiene el
    flag `loading`. Los comandos que esperan en la cola offline se rechazan con "Connection is
    closed."
  - Hizo fallar `internal-nonce-shutdown.spec.ts` en el CI del PR #17 (corridas 47384780536 y
    47384795630).
  - Se reproduce siempre: se espera el evento `connect`, se llama a `consume()` y se cierra
    (`apps/api/src/common/internal-rpc/tests/nonce-store.spec.ts`).
- **Resolución parcial:** `quitRedisClient` (`apps/api/src/common/redis/redis-client.ts`) espera
  `ready` o `close` antes del `QUIT`. Lo usa `RedisInternalNonceStore`.
- **Pendiente:** el mismo `quit()` directo sigue en `redis-rate-limit-store.ts`,
  `match-lifecycle-consumer.ts`, `redis-matchmaking-store.ts`, `redis-leaderboard-store.ts`,
  `redis-presence-store.ts` y, en el game-server, `match-lifecycle-publisher.ts` y
  `redis-game-store.ts`.

---

### ISSUE-039: la migración `0015` tiene un `when` menor que `0014` y una base vieja puede saltearla

- **Severidad:** Media (una base que la saltea queda sin el tipo de notificación de liga de M10b).
- **Estado:** Abierto (2026-12-06). Reproducido el 2026-12-07 en un PostgreSQL 16 descartable: con
  el journal cortado en `0014` y después completo, la base queda con 15 filas y sin `0015`.
- **Detalle:**
  - En `apps/api/drizzle/meta/_journal.json`, `0015_m10b_league_notification_types` tiene `when`
    1795814334327 y `0014_m10b_leagues` tiene 1795814827296.
  - El migrador de drizzle-orm (`pg-core/dialect.js`, `migrate`) lee el `created_at` de la última
    migración aplicada y sólo aplica las que tienen un `when` mayor.
  - Una base que aplicó `0014` antes de que existiera `0015` la saltea para siempre. Una base nueva
    las aplica todas, porque compara contra la última aplicada antes de empezar.
  - `drizzle-kit check` avisa del desorden.
- **A decidir:** si se corrige el `when` de `0015`. Cambiarlo hace que las bases que ya la aplicaron
  la vuelvan a aplicar: es idempotente, pero deja una fila de más en `__drizzle_migrations`. El plan
  de M11a (M11a-0, parte A) lo corrige y agrega un test que exige `when` crecientes, sin excepciones.
- **Reparación:** cómo detectar y reparar una base de desarrollo que salteó `0015`, en
  `docs/RUNBOOKS.md` §9 (probado el 2026-12-07 en un PostgreSQL 16 descartable).
- **Con `0016` (ISSUE-041, 2026-12-07):** `0016_issue041_table_admission` tiene un `when`
  (1796672001816) mayor que el de `0014`, así que el journal no empeora. Pero una base que salteó
  `0015` y aplica `0016` queda con el `created_at` de `0016` como último. Corregir el `when` de
  `0015` a 1795814827297 (plan de M11a, parte A) ya no la repara en el próximo `pnpm db:migrate`:
  esa base se repara con `docs/RUNBOOKS.md` §9.

---

### ISSUE-040: en torneos y ligas el ganador se acredita por equipo de mesa y no por cuenta

- **Severidad:** Alta (integridad de resultados: cuadro, tabla, premios y ascensos).
- **Estado:** **Resuelto** (2026-12-07) en `fix/seat-binding`. Visto en la revisión de seguridad de
  ISSUE-037, leyendo el código.
- **Reproducción:** `apps/api/src/modules/lobby/tests/seat-binding-results.spec.ts`, con la API y el
  game-server reales. El visitante (o el equipo visitante) pide su permiso de asiento, se sienta
  primero sin `preferredSeat`, como la web, y la partida se juega entera con el bot del motor. Se
  compara contra quien ganó de verdad (`match_players.outcome`). Falló en los tres casos antes del
  arreglo:
  - **Torneo 1v1:** el cuadro guardó como ganador al perdedor real. El perdedor real quedó `WINNER`
    y cobró el premio del primer puesto (100); el ganador real quedó `ELIMINATED` y cobró el del
    segundo (40).
  - **Torneo 2v2:** el game-server armó equipos mixtos (un local y un visitante en cada equipo).
    Avanzó el equipo local entero: uno de los ganadores reales quedó eliminado con el premio del
    segundo puesto y uno de los perdedores reales quedó campeón con el del primero.
  - **Liga:** la partida, la tabla, el campeón, el ascenso y el premio (100) fueron para el
    perdedor real; el ganador real descendió.
  - En los tres casos los asientos del game-server no coincidían con `table_seats`.
  - **Rating:** no aplica. Las mesas de torneo y de liga no son competitivas (ADR-030, ADR-035): la
    partida queda con `isCompetitive = false` y sin `rating_jobs`, antes y después del arreglo.
  - **Monedas por partida:** no dependen del resultado. Todos los jugadores cobran lo mismo y una
    partida abandonada no paga (`ProgressionService.processCompletedMatch`).
- **Causa:**
  - El game-server sentaba por orden de llegada (`evaluateSeatJoin`) y el equipo sale del asiento
    (`teamForSeat`). El asiento que la API guarda en `table_seats` no llegaba al game-server.
  - `TournamentsService.completeByRoom` y `LeaguesService.completeByRoom` tomaban el equipo 0 de la
    mesa como el local del cruce.
- **Resolución (adenda de ADR-042):**
  - `playerRoomGrant` pasa a ser `{ roomId, seat }`. `POST /v1/tables/:id/seat-ticket` firma el
    asiento activo de la cuenta en `table_seats`.
  - Con permiso, el game-server sienta a la cuenta exactamente en ese asiento. Un `preferredSeat`
    distinto responde `FORBIDDEN`; un asiento ocupado por otra cuenta o fuera de la mesa responde
    `CONFLICT`. La reconexión por `existingSeat`, la respuesta `NOT_FOUND` para quien no tiene
    permiso, los espectadores, la práctica y las salas `OPEN` sin permiso no cambian.
  - El puente de resultados (`MatchCompletionBridge`) pasa las cuentas del equipo ganador
    (`winnerUserIds`), no el número de equipo. El torneo 1v1, el 2v2 y la liga acreditan por cuenta.
    Si las cuentas ganadoras no señalan a un solo lado del cruce, no se acredita nada.
  - Coherencia asiento-equipo revisada en la API y el game-server:
    - `table_seats.team` sale siempre de `teamForSeat(modo, asiento)`. `createTableWithSeatsTx` ya
      no recibe el equipo, y el alta por invitación a una mesa existente usaba `seat % 2` (en la mesa
      de seis, el asiento 2 quedaba en el equipo 0).
    - El matchmaking competitivo 2v2 elige el reparto de equipos más parejo, pero la mesa sentaba por
      orden de cola y deshacía el reparto. `assignMatchmadeSeats` sienta a cada jugador en un asiento
      de su equipo.
    - En el game-server, el asiento que se libera en una mesa de seis volvía con `seat % 2`. La mesa
      quedaba con equipos inválidos y no arrancaba nunca. `createEmptySeatBinding` exige el equipo.
- **Verificación:**
  - `seat-binding-results.spec.ts` pasa en los tres casos.
  - `apps/game-server/tests/room-admission.spec.ts`: asiento del permiso aunque haya otro libre,
    `preferredSeat` distinto, asiento ocupado, asiento fuera de la mesa, sala `OPEN` con y sin
    permiso, y asiento liberado en la mesa de seis (falla con `seat % 2`).
  - `apps/api/src/modules/lobby/tests/matchmade-seats.spec.ts`: reparto 2v2 del matchmaking.
- **Queda abierto:** en una mesa pública (`OPEN`) una cuenta todavía puede sentarse por WebSocket sin
  pasar por la API (ISSUE-037, `docs/THREAT_MODEL.md`). Si ocupa el asiento que la API le dio a otra
  cuenta, esa cuenta recibe `CONFLICT` en vez de sentarse en otro asiento.

---

### ISSUE-041: endurecimientos pendientes del ticket de asiento (ADR-042)

- **Severidad:** Baja.
- **Estado:** **Resuelto** (2026-12-07) en `fix/seat-binding`. Visto en la revisión de seguridad de
  ISSUE-037.
- **Detalle:**
  - `POST /v1/tables/:id/seat-ticket` cobraba el límite de pedidos después de `LobbyService.seatOf`
    (antes `assertSeatedAt`): los 404 no consumían cupo y cada uno costaba una consulta a la base.
  - `useLiveGameRoom` caía al ticket común ante cualquier error del ticket de asiento. Un
    participante que todavía no se sentó y tenía una falla transitoria (5xx o red) recibía
    `NOT_FOUND` y no se reintentaba.
  - `RoomProvisionSpecSchema` acepta `visibility: 'PRIVATE'` con `admission: 'OPEN'`, y `admission`
    no se guardaba en la mesa: cada llamador la calculaba al aprovisionar.
- **Reproducción:**
  - `apps/api/src/modules/lobby/tests/seat-ticket-rate-limit.spec.ts`: con un cupo de 3 por cuenta,
    el cuarto pedido sobre una mesa inexistente respondía 404 en vez de 429.
  - `apps/web/tests/use-live-game-room.spec.tsx`, con `fetch` simulado contra el cliente HTTP real:
    ante red caída, 503 o 404 la web conectaba con el ticket común y no reintentaba.
  - `apps/api/src/modules/lobby/tests/seat-ticket-access.spec.ts`, con la API y el game-server
    reales: una cuenta sin asiento en una mesa `OPEN` y quien estuvo sentado después de la partida
    recibían 404.
- **Resolución (segunda adenda de ADR-042):**
  - `seat-ticket` cobra el cupo de `auth:ws-ticket` antes de leer la mesa, una sola vez
    (`AuthSessionService.enforceWsTicketLimit` y `signWsTicket`).
  - `seat-ticket` responde `access`: `SEAT_GRANT` (asiento activo, ticket con permiso),
    `OPEN_TABLE` (mesa `OPEN` sin asiento) o `PREVIOUS_SEAT` (asiento desactivado al terminar la
    partida). En los dos últimos el ticket va sin permiso. Cualquier otra cuenta recibe el mismo 404
    que una mesa inexistente.
  - La web usa el ticket de `seat-ticket` y nunca cae al ticket común. Reintenta sólo red, plazo de
    5 s y 5xx, hasta 4 intentos con esperas de 250, 500 y 1000 ms (`SEAT_TICKET_*` en
    `apps/web/src/lib/api-client.ts`). Un 4xx o la última falla transitoria dejan la mesa
    desconectada, con aviso y «Reintentar ahora». La respuesta se valida con
    `SeatTicketResponseSchema`: un 200 con el cuerpo cortado por el plazo cuenta como transitorio.
  - Migración `0016_issue041_table_admission`: `tables.admission` con `tables_admission_chk` y
    `tables_private_admission_chk`, sin valor por omisión. Las filas existentes se completan con
    `GRANT_REQUIRED` si son privadas y `OPEN` si no. El aprovisionamiento lee `visibility` y
    `admission` de la fila guardada.
- **Verificación:**
  - `seat-ticket-rate-limit.spec.ts`: el pedido que excede el cupo responde 429 sin llamar a ningún
    método de `LobbyRepository`, y un ticket con permiso cuesta un solo pedido del cupo.
  - `use-live-game-room.spec.tsx`: falla transitoria y después éxito, falla transitoria hasta el
    tope, esperas crecientes, 404 sin reintento ni ticket común, 200 con el cuerpo cortado que se
    reintenta, `OPEN_TABLE` y `PREVIOUS_SEAT` después de la partida.
  - `seat-ticket-access.spec.ts`: `SEAT_GRANT` con el asiento, el mismo 404 por una mesa privada
    ajena que por una inexistente, `OPEN_TABLE` que se sienta, y `PREVIOUS_SEAT` después de una
    partida jugada entera que reconecta en el mismo asiento.
  - `apps/api/src/db/tests/table-admission.spec.ts`: la base rechaza una mesa privada `OPEN` al
    insertar y al actualizar, y la migración completa una base con mesas: privada
    `GRANT_REQUIRED`, pública `OPEN`. Sin `tables_private_admission_chk` en la migración fallan
    dos de sus cinco casos.
  - Base de desarrollo local antes de migrar, con consultas de sólo lectura: 15 mesas `PRIVATE`,
    1 `PUBLIC`, ninguna con `visibility` nula y 0 filas que el relleno dejaría privadas y `OPEN`.
    Después de `pnpm db:migrate`: 15 `PRIVATE`/`GRANT_REQUIRED`, 1 `PUBLIC`/`OPEN`, 17 migraciones
    aplicadas.
- **Queda abierto:** el despliegue conjunto de la API, el game-server y la migración, en ISSUE-044.

---

### ISSUE-042: `table.leave` antes de empezar borra el asiento de un cruce de torneo o de liga

- **Severidad:** Baja (sólo lo dispara un cliente WebSocket propio; la web no manda `table.leave`).
- **Estado:** **Resuelto** (2026-12-07) en `fix/seat-binding`. Visto leyendo el código durante
  ISSUE-040.
- **Detalle:**
  - `RoomActor.onTableLeave` emite `table.seatVacated` con la sala en `WAITING`.
  - `MatchPersistenceService.handleSeatVacated` borraba la fila de `table_seats` de esa cuenta sin
    mirar si la mesa era de un torneo o de una liga, y cerraba la mesa (`ABANDONED`) si no quedaba
    nadie.
  - Después la cuenta ya no obtenía `POST /v1/tables/:id/seat-ticket` (404) y no podía volver a su
    cruce, que quedaba para la definición por ausencia.
- **Reproducción:** `apps/api/src/modules/lobby/tests/seat-binding-results.spec.ts`, con la API y el
  game-server reales. La cuenta se sienta con su permiso, manda `table.leave`, el test espera a que
  la API procese `table.seatVacated` y la partida se juega entera. Antes del arreglo:
  - **Torneo 1v1** (sale el visitante): la fila de `table_seats` desaparece y el `seat-ticket`
    siguiente responde 404 `TABLE_NOT_FOUND`.
  - **Liga** (salen los dos): además la mesa queda `CLOSED` y la sala se borra del game-server.
- **Resolución:** `handleSeatVacated` no cambia nada cuando la mesa es de un cruce de torneo o de una
  partida de liga (`tournament_matches.room_id` o `league_matches.room_id`): el asiento sigue en
  `table_seats`, la mesa sigue `WAITING` y la cuenta vuelve con `SEAT_GRANT` a su asiento. Las mesas
  del lobby no cambian.
- **Verificación:**
  - `seat-binding-results.spec.ts`: en el torneo y en la liga quien salió vuelve a su asiento
    (asientos del game-server = `table_seats`), la partida se juega y el cruce queda `COMPLETED`.
  - `apps/api/src/modules/lobby/tests/seat-ticket-access.spec.ts`: en una mesa por invitación el
    asiento se sigue liberando (el `seat-ticket` responde el mismo 404 que una mesa inexistente) y
    una mesa pública que queda vacía se sigue cerrando como `ABANDONED`. Pasan antes y después.

---

### ISSUE-043: la partida de liga guarda 30 a 0 sin importar el puntaje real

- **Severidad:** Baja (desempate de la tabla).
- **Estado:** **Resuelto** (2026-12-07) en `fix/seat-binding`. Visto leyendo el código durante
  ISSUE-040.
- **Detalle:**
  - `LeaguesService.completeByRoom` escribía `homeScore`/`awayScore` 30 y 0 según quién ganó, aunque
    la liga jugara a 15 y aunque la partida terminara 30 a 28.
  - `buildLeagueStandings` desempata por diferencia de puntos (`SCORE_DIFFERENCE`,
    `packages/shared/src/competition/standings.ts:214`) y después por tantos a favor
    (`SCORE_FOR`, línea 215). Con 30 a 0 fijo los dos criterios repetían la cuenta de partidos
    ganados y no desempataban: decidía el número de inscripción (`SEED`). Es un error de
    posiciones, y también de ascensos y descensos, que usan la misma tabla.
- **Reproducción:** `apps/api/src/modules/leagues/tests/league-real-score.spec.ts`. Liga de cuatro a
  15 puntos; el game-server publica `match.completed` con 15 a 14 y 15 a 3. Los dos ganadores
  empatan en puntos, victorias y resultado directo. Antes del arreglo las dos partidas quedaban 30
  a 0, la diferencia era 30 para los dos y la tabla ponía primero al ganador por 15 a 14
  (`decidedBy: 'SEED'`).
- **Resolución:** `MatchCompletionBridge` pasa `teamScoreByUserId`, los puntos con los que terminó el
  equipo de cada cuenta (`players[].score` de `match.completed`). La liga los guarda como
  `homeScore` y `awayScore` y no acredita nada si falta alguno. Si la partida termina por abandono,
  el motor completa el puntaje del ganador hasta el objetivo (`docs/RULES.md`).
- **Verificación:**
  - `league-real-score.spec.ts`: marcadores 15-14 y 15-3 guardados; tabla con el ganador por 15 a 3
    primero (`SCORE_DIFFERENCE`).
  - `apps/api/src/modules/lobby/tests/seat-binding-results.spec.ts`: la partida de liga jugada entera
    con el game-server real guarda el mismo marcador que `match_players.score`.
- **Datos de desarrollo:** no se migran. La base `truco_dev` local, con una consulta de sólo
  lectura el 2026-12-07, tiene 2 ligas (las dos en `REGISTRATION`), 0 partidas de liga y por lo
  tanto 0 partidas guardadas 30 a 0. Una base que sí las tenga conserva el 30 a 0 en esas partidas:
  sólo cambian los resultados nuevos.

---

### ISSUE-044: la API, el game-server y la migración `0016` se tienen que desplegar juntos

- **Severidad:** Baja (sólo afecta un despliegue escalonado; hoy staging es una sola instancia).
- **Estado:** Abierto (2026-12-07). Visto durante ISSUE-041, leyendo el código. No se reprodujo.
- **Detalle:**
  - `RoomProvisionSpecSchema.admission` es obligatorio y el esquema es `.strict()`: una API nueva
    contra un game-server viejo, o al revés, no aprovisiona salas (venía en ISSUE-041).
  - Desde `0016`, `tables.admission` es `NOT NULL` sin valor por omisión. Una instancia de la API
    anterior a ISSUE-041 que siga atendiendo después de la migración no puede crear mesas: su
    `INSERT` no trae `admission`.
  - Una PWA con el bundle anterior a ISSUE-037 no entra a mesas privadas hasta actualizarse. Una
    con el bundle anterior a ISSUE-041 sigue funcionando: ignora `access` y, ante un 404, cae al
    ticket común como antes.
- **A revisar:** si el despliegue corre la migración y cambia la API en el mismo paso
  (`infra/docker-compose.staging.yml` lo hace con el job `migrate`), o si conviene un valor por
  omisión transitorio.

---

### ISSUE-045: `tournament_matches.room_id` y `league_matches.room_id` no tienen índice

- **Severidad:** Baja (rendimiento; sin medir).
- **Estado:** **Resuelto** (2026-12-09) en `fix/pre-m11a-2`. Visto durante ISSUE-042, leyendo las
  migraciones `0011` y `0014`.
- **Detalle:**
  - Cada `match.completed` busca el cruce por sala en las dos tablas (`findMatchByRoomId` de
    torneos y de ligas), y desde ISSUE-042 cada `table.seatVacated` también (`seatAssignedByCompetition`
    en `match-persistence.service.ts`). Los espectadores la buscan con
    `findTournamentMatchByRoomId` y `findLeagueMatchByRoomId` (`lobby.repository.ts`). Sin índice,
    cada búsqueda recorre la tabla entera.
  - Hoy las tablas son chicas; el costo crece con la cantidad de cruces guardados.
  - No hay otras columnas `room_id` en el esquema.
- **Reproducción:** `apps/api/src/db/tests/room-id-indexes.spec.ts`, contra PostgreSQL. Antes del
  arreglo no existían los índices y, con `enable_seqscan = off`, el plan de
  `SELECT id FROM tournament_matches WHERE room_id = … LIMIT 1` seguía siendo una recorrida
  secuencial; igual en `league_matches`. Error:
  `expected 'Limit  (cost=10000000000.00..10000000…' to contain 'tournament_matches_room_idx'`.
- **Resolución:** migración `0017_issue045_room_id_indexes` con `tournament_matches_room_idx` y
  `league_matches_room_idx`, parciales `WHERE room_id IS NOT NULL` (un cruce sin sala nunca se
  busca por sala), y los mismos índices en el esquema TypeScript. El `when` del journal
  (1796839338028) es mayor que el de `0016`. `docs/plans/M11a.md` corre sus migraciones a `0018`–`0022`.
  `CREATE INDEX` sin `CONCURRENTLY` bloquea las escrituras de cada tabla mientras se arma el índice;
  con las tablas de hoy es un instante.
- **Verificación:** `room-id-indexes.spec.ts` pasa (5 tests: el índice existe en las dos tablas, el
  plan lo usa y la migración es posterior a todas las del journal). `db:migrate` de la API sobre
  la base `truco_dev` local (16 migraciones aplicadas) aplicó la `0017` y dejó los dos índices. No se midió la mejora: las tablas de desarrollo son chicas.

---

### ISSUE-046: «Salir» de la sala de espera deja al jugador sentado en el game-server

- **Severidad:** Media (traba la mesa y al jugador; venía de antes de ISSUE-040).
- **Estado:** **Resuelto** (2026-12-09) en `fix/pre-m11a`. Visto en la revisión independiente del
  PR #21 con un probe del game-server en memoria.
- **Detalle:**
  - `WaitingRoomScreen.handleLeave` (y «Salir» de la mesa, `LiveMesaRoute`) llama sólo a
    `POST /v1/tables/:id/leave`. En el caso `LEFT`, `leaveTable` borraba la fila de `table_seats`
    y no avisaba al game-server.
  - Al desconectarse en `WAITING`, el game-server conserva el asiento y la sala activa de la
    cuenta (`room-actor.ts`).
- **Reproducción:** `apps/api/src/modules/lobby/tests/waiting-room-leave.spec.ts`, con la API y el
  game-server reales. Mesa 2v2 por invitación: el dueño y B se sientan por WebSocket, B sale con
  `POST /leave` y C entra por código. Antes del arreglo:
  - C recibía de la API el asiento 1 que dejó B, y al sentarse `CONFLICT «Tu asiento en esta mesa
está ocupado»`.
  - B creaba otra mesa por la API y al sentarse recibía `CONFLICT «Ya tenés partida activa en
<mesa anterior>»`.
- **Resolución:**
  - RPC firmada nueva `DELETE /internal/rooms/:roomId/seats/:userId`, en el mismo puerto
    `GameRoomProvisioner` y el mismo manejador que el alta y la baja de salas. No se reusó
    `POST /internal/users/:userId/evict`: actúa sobre todas las salas de la cuenta, abandona una
    partida en curso y manda al socket el motivo de una sanción.
  - `leaveTable` la llama en el caso `LEFT` (best-effort, como `deleteRoom` en el caso `CLOSED`).
  - `RoomActor.releaseSeat` vacía el asiento y borra la sala activa de la cuenta, igual que
    `table.leave` antes de empezar, pero no emite `table.seatVacated`: la API ya borró la fila, y
    el evento borraría la nueva si la cuenta volviera a entrar antes de que se procese. Con la
    partida en curso no hace nada.
  - `table.leave` y las mesas de torneo y liga (ISSUE-042) no cambian.
- **Verificación:**
  - `waiting-room-leave.spec.ts`: C se sienta en el asiento que le dio la API y B se sienta en otra
    mesa.
  - `apps/game-server/tests/release-seat.spec.ts`: sin firma responde 401; antes de empezar libera
    el asiento (el que queda ve la mesa sin B) y la cuenta entra a otra sala; con la partida en
    curso responde `released: false` y la sala sigue `IN_GAME`.
  - `seat-ticket-access.spec.ts` y `seat-binding-results.spec.ts` (ISSUE-042) pasan sin cambios.

---

### ISSUE-047: las mesas públicas del lobby siguen con admisión `OPEN`

- **Severidad:** Baja (molestia; no afecta resultados).
- **Estado:** Abierto (2026-12-07). Recomendación de la revisión independiente del PR #21.
- **Detalle:**
  - Las mesas de matchmaking (1v1 y 2v2, casual y competitivo), torneos y ligas ya son `PRIVATE`
    con `GRANT_REQUIRED` (`lobby.service.ts`). Una cuenta que entra sólo por WebSocket recibe
    `NOT_FOUND`; no puede ocupar ni trabar esas mesas. No hace falta cambio ahí.
  - Sólo las mesas públicas del lobby (`createTable`) son `OPEN`. En ellas una cuenta que se
    sienta por WebSocket sin `POST /join` puede ocupar el asiento que la API le da al siguiente,
    que recibe `CONFLICT` (antes de ISSUE-040 caía en otro asiento libre).
- **Recomendación:** pasar las mesas públicas a `GRANT_REQUIRED` y quitar la rama `OPEN_TABLE`.
  No es un cambio chico: toca unos cinco o seis archivos (`lobby.service.ts`, `auth.schema.ts`,
  la web, `seat-ticket-access.spec.ts`, `use-live-game-room.spec.tsx`) y abrir `/mesa/:id` de una
  mesa pública sin `POST /join` dejaría de sentar, así que la web tiene que unir antes.

---

### ISSUE-048: el permiso de asiento dura lo que dura el socket

- **Severidad:** Baja (sólo lo dispara un cliente propio).
- **Estado:** Abierto (2026-12-07). Medido en la revisión del PR #21 con el game-server en memoria.
- **Detalle:** tras `table.leave` en `WAITING` en una mesa del lobby, la API borra la fila de
  `table_seats`, pero el mismo socket conserva su permiso y puede volver a sentarse. Si otra cuenta
  entra por código a ese asiento, recibe `CONFLICT`.
- **A revisar:** invalidar el permiso del socket (o cerrarlo) cuando libera el asiento.

---

### ISSUE-049: el ingreso por código o enlace no excluye mesas de matchmaking

- **Severidad:** Media (una partida con rating sin pasar por el matchmaking).
- **Estado:** **Resuelto** (2026-12-09) en `fix/pre-m11a`. Inferido en la revisión del PR #21 y
  reproducido.
- **Detalle:** toda mesa nacía con `joinCode`, y quien estaba sentado recibía código y enlace en el
  detalle. `joinTableAtomicallyTx` no miraba quién había armado la mesa: si un asiento de una mesa
  de matchmaking, torneo o liga quedaba libre en `WAITING` (por ejemplo, con «Salir»), otra cuenta
  con el código o el enlace lo ocupaba.
- **Reproducción:** `apps/api/src/modules/lobby/tests/join-by-code-scope.spec.ts`, con la API y el
  game-server reales, en matchmaking competitivo, matchmaking casual, cruce de torneo y partida de
  liga. Uno de los dos sale con `POST /leave`. Antes del arreglo, en los cuatro casos:
  - El detalle de quien sigue sentado traía `joinCode` e `inviteToken`, y `POST /invite`
    respondía 201.
  - Una cuenta ajena con un enlace de la mesa recibía 200, obtenía `SEAT_GRANT` y el game-server la
    sentaba en el asiento libre (`table.state` con la cuenta ajena en el asiento 1).
- **Resolución (adenda de ADR-042, 2026-12-09):**
  - `createTableWithSeatsTx` recibe `withJoinCode`. Sólo `createTable` (`POST /v1/tables`) genera
    código; matchmaking, torneos y ligas crean la mesa con `join_code` nulo. No hace falta
    migración: la columna ya era nullable.
  - Una mesa sin código no emite enlace: el detalle devuelve `joinCode` e `inviteToken` en `null` y
    `POST /v1/tables/:id/invite` responde `409 INVALID_STATE` (`TABLE_NOT_INVITABLE`).
  - `joinTableAtomicallyTx` responde a una mesa sin código el mismo `404 TABLE_NOT_FOUND` que a una
    inexistente. Cubre los enlaces firmados antes de este cambio, que siguen vigentes hasta su
    vencimiento.
  - Las mesas de matchmaking, torneo y liga que ya existían conservan su código hasta cerrarse.
- **Verificación:** `join-by-code-scope.spec.ts` pasa en los cuatro casos: sin código ni enlace,
  `POST /invite` 409, el enlace recibe el mismo 404 que una mesa inexistente y la cuenta ajena no
  obtiene ticket de asiento.
- **Queda abierto:** las invitaciones a amigos (ISSUE-057).

---

### ISSUE-050: un resultado que no se puede acreditar no deja rastro

- **Severidad:** Baja (observabilidad).
- **Estado:** **Resuelto** (2026-12-09) en `fix/pre-m11a-2`. Visto en la revisión del PR #21.
- **Detalle:** si las cuentas ganadoras no señalan a un solo lado del cruce, `completeByRoom` de
  torneos y ligas devuelve `false` sin log ni auditoría, y el vencimiento cierra el cruce como
  ausencia doble. En una reentrega del evento, `handleMatchCompleted` no vuelve a llamar al puente
  porque `tableId` queda en `null` (`match-persistence.service.ts`). La liga además descartaba sin
  rastro un resultado sin el marcador de un lado.
- **Reproducción:**
  - `apps/api/src/modules/leagues/tests/leagues.spec.ts`, «un resultado que no señala a un solo
    lado deja log, métrica y caso en el panel (ISSUE-050)»: gana una cuenta ajena al cruce.
  - `apps/api/src/modules/tournaments/tests/tournaments.spec.ts`, «un resultado que señala a los
    dos lados deja log, métrica y caso en el panel (ISSUE-050)»: ganan las dos cuentas del cruce.
  - `apps/admin/tests/admin.spec.tsx`, «muestra un resultado sin acreditar con su motivo y qué
    hacer (ISSUE-050)».
  - Antes del arreglo, los dos de la API fallaban sin ningún log:
    `expected "vi.fn()" to be called with arguments: [ ObjectContaining{…}, …(1) ]`.
  - Y el del panel, sin la etiqueta:
    `expected '<div class="space-y-4"><section class…' to contain 'Resultado sin acreditar'`.
- **Resolución (ADR-047):** `UncreditedResultReporter` deja el log `competition_result_uncredited`,
  la métrica `truco_competition_results_uncredited_total{competition,reason}` y un caso
  `UNCREDITED_RESULT` (severidad `HIGH`, idempotente por cruce y partida) en la cola de integridad
  competitiva que el panel ya muestra. Lo llaman los dos `completeByRoom` en `NO_SINGLE_SIDE` y, en
  ligas, `MISSING_SCORE`. El panel muestra la señal como «Resultado sin acreditar». Alerta
  `TrucoResultadoSinAcreditar` y runbook en `docs/RUNBOOKS.md` §5. La reentrega sin `tableId` no
  cambia: el primer intento ya dejó el rastro.
- **Verificación:** los tres tests pasan. «una sala ajena o un resultado ya acreditado no abren
  casos (ISSUE-050)» (ligas) y el test del cierre de cruce por sala de torneos comprueban que ni la
  reentrega ni una sala ajena dejan el log. Los módulos `leagues`, `tournaments`,
  `competition-signals`, `observability`, `admin` y `ratings` de la API pasan (175 tests).
- **Queda abierto:** una partida de liga sin acreditar no se puede definir a mano (ISSUE-062).

---

### ISSUE-051: restos de equipos calculados a mano

- **Severidad:** Baja (deuda; hoy coinciden con `teamForSeat`/`seatsForTeam`).
- **Estado:** Abierto (2026-12-07). Visto en la revisión del PR #21 y en `/no-comments`.
- **Detalle:**
  - El desafío entre amigos guarda `team: 0` y `team: 1` literales (`lobby.repository.ts`).
  - `seatForTeamMember` (`tournament-teams.ts`) copia `seatsForTeam('2v2')`.
  - La web calcula el equipo con `% 2` en `useLiveGameRoom.ts`, `GameTableView.tsx` y
    `WaitingRoomScreen.tsx`; sólo se nota en la interfaz del 3v3.
  - `room-lifecycle-notifier.ts` usa `finalState.winnerTeam ?? 0`.
  - Refactors marcados por `/no-comments`: `createEmptySeatBinding` podría recibir el modo y
    calcular el equipo; `evaluateSeatJoin` podría incluir el chequeo de admisión de
    `canClaimSeat`; `signWsTicket` se puede llamar sin cobrar el cupo; `MatchmadePlayer.team` es
    opcional por jugador cuando debería ser de todos o de ninguno.

---

### ISSUE-052: una liga 2v2 sienta a dos personas en una sala de cuatro

- **Severidad:** Media (la partida no arranca).
- **Estado:** **Resuelto** (2026-12-09) en `fix/pre-m11a-2`. Inferido en la revisión del PR #21 y
  reproducido.
- **Detalle:** `LeagueModeSchema` acepta `2v2`, pero la partida de liga sienta sólo a `home` y
  `away`. La sala de cuatro asientos queda esperando a dos jugadores que nunca llegan.
- **Reproducción:** `apps/api/src/modules/leagues/tests/leagues.spec.ts`. Una liga `2v2` con dos
  inscriptos, la primera jornada abierta y la sala aprovisionada: la mesa era `2v2` y tenía dos
  filas en `table_seats` (`expected [ …, … ] to have a length of 4 but got 2`).
- **Resolución (ADR-046):** las ligas se crean sólo en `1v1`. `CreateLeagueRequestSchema.mode` es
  `LeagueCreatableModeSchema` (`z.literal('1v1')`) y `POST /v1/leagues` responde 400 a `2v2`. La
  lectura sigue aceptando `2v2` para una liga creada antes; la base de desarrollo no tiene ninguna.
  Sentar equipos queda para un ADR nuevo con equipos de liga.
- **Verificación:** «una liga 2v2 no se puede crear: la partida de liga sienta a dos cuentas
  (ISSUE-052)» en `leagues.spec.ts` (falló antes del arreglo con «expected function to throw an
  error, but it didn't»); el archivo pasa entero (38 tests).

---

### ISSUE-053: el cuadro 2v2 siempre daba por ganador al equipo local

- **Severidad:** Media (la interfaz mostraba un ganador falso; el resultado guardado era correcto).
- **Estado:** Resuelto (2026-12-07). Visto al agregar el E2E del visitante que entra primero.
- **Detalle:** en un cruce 2v2 llegan nulos `homeUserId`, `awayUserId` y `winnerUserId`.
  `describeMatch` y `MatchCard` comparaban `null === null`, así que el cuadro decía «Ganó» el
  equipo local y marcaba a los dos equipos como ganadores.
- **Resolución:** `winnerSide()` en `apps/web/src/features/tournaments/tournament-bracket.ts` usa
  `winnerTeamId` en 2v2. Test unitario en `apps/web/tests/m10a-tournaments.spec.tsx` (falló antes
  del arreglo con «Ganó Los Pibes» y dos «Ganador») y el E2E 2v2 lo cubre en la interfaz.
- **Seguimiento (2026-12-09, `fix/pre-m11a-2`):** `winnerSide()` deducía el modo de si llegaba algún
  id de equipo. `TournamentMatchView` trae ahora `mode` (`TournamentModeSchema`), que la API copia
  del torneo en `toMatchView`, y `winnerSide()` compara equipos en `2v2` y cuentas en `1v1`;
  `describeMatch` y `MatchCard` lo usan a través de `winnerSide()`. Antes del cambio fallaban:
  - «cada cruce dice si es 1v1 o 2v2» (`packages/shared/tests/tournaments.spec.ts`):
    `expected false to be true`.
  - Los dos tests de `tournaments.spec.ts` de la API que piden `mode` en el detalle y en «mi
    próxima partida»: `expected [ undefined, undefined, undefined ] to deeply equal [ '2v2', … ]`.
  - El test nuevo de la web, «el modo del cruce decide si el ganador es un equipo o una cuenta»,
    pasaba también con la deducción anterior: con los datos que manda la API las dos dan lo mismo.
    El cambio quita la suposición, no un síntoma visible.

---

### ISSUE-054: la tabla de la liga muestra el id de la cuenta en lugar del apodo

- **Severidad:** Baja (visual; el orden y los puntos son correctos).
- **Estado:** **Resuelto** (2026-12-09) en `fix/pre-m11a`. Visto en la captura del E2E de liga.
- **Detalle:** `LeaguesService.standingsFor` (`leagues.service.ts`) armaba `nickname:
participant.userId`. El cierre de temporada guarda esa misma tabla en `league_closures.standings`.
- **Reproducción:** `apps/api/src/modules/leagues/tests/leagues.spec.ts`, «la tabla y la tabla
  congelada del cierre muestran el apodo, no el id (ISSUE-054)». Antes del arreglo, la tabla del
  detalle y la del cierre traían en `nickname` el id de cada cuenta en los cuatro jugadores.
- **Resolución:** `standingsFor` recibe los apodos de `users`. El detalle reusa los que ya cargaba;
  el cierre los lee dentro de su transacción, así que la tabla congelada guarda el apodo del
  momento del cierre. Una cuenta sin fila en `users` aparece como `Jugador`, como en las partidas.
- **Verificación:** el mismo test pasa; `leagues.spec.ts`, `league-real-score.spec.ts`,
  `league-schedule.spec.ts` y `leagues-boot.spec.ts` pasan (54 tests).
- **Datos de desarrollo:** no se migran. La base `truco_dev` local, con una consulta de sólo
  lectura el 2026-12-09, tiene 0 filas en `league_closures` (2 ligas, las dos en `REGISTRATION`).
  Una base que tenga cierres anteriores conserva los ids en esa tabla congelada.

---

### ISSUE-055: las rutas internas de espectadores no llegan a su manejador

- **Severidad:** Media (abrir o consultar la ventana de espectadores contra un game-server real
  fallaba).
- **Estado:** **Resuelto** (2026-12-09) en `fix/pre-m11a-2`. Visto durante ISSUE-046, leyendo
  `server.ts`, y reproducido con un probe.
- **Detalle:** `server.ts` prueba `tryHandleInternalProvisioningRoute` antes que
  `tryHandleInternalSpectatorRoute`. El primero atiende todo lo que empieza con `/internal/rooms`
  y responde 404 «Ruta interna inexistente» a lo que no reconoce, así que
  `POST /internal/rooms/:roomId/spectators` y su `GET` nunca llegan al segundo.
- **Probe (2026-12-09):** game-server real con una sala aprovisionada y
  `HttpGameRoomProvisioner` de la API. `setSpectatorAccess` lanza «Fallo actualizando espectadores
  en game-server (404): Ruta interna inexistente» y `describeSpectators` devuelve `null`. Los tests
  de espectadores del game-server llaman al `RoomManager` directo y no pasan por HTTP.
- **A revisar:** el orden de los manejadores (o que el de aprovisionamiento devuelva `false` a lo
  que no es suyo), con un test por HTTP; y qué ven `spectator.controller.ts` y la web cuando la RPC
  falla.
- **Reproducción:** `apps/api/src/modules/lobby/tests/http-provisioner-spectators.spec.ts` levanta el
  game-server real en un puerto efímero y usa `HttpGameRoomProvisioner` de la API. Antes del
  arreglo, «abre la ventana de espectadores y la consulta» y «la cierra» fallaban con «Fallo
  actualizando espectadores en game-server (404): {"error":{"code":"NOT_FOUND","message":"Ruta
  interna inexistente"}}».
- **Resolución:** `tryHandleInternalProvisioningRoute` (`internal-provisioning-handler.ts`) atiende
  sólo sus tres rutas (`POST /internal/rooms`, `DELETE /internal/rooms/:roomId` y
  `DELETE /internal/rooms/:roomId/seats/:userId`) y devuelve `false` a las demás, así que
  `/internal/rooms/:roomId/spectators` llega a su manejador. El `DELETE` de la sala exige un solo
  segmento: antes tomaba cualquier `DELETE` bajo `/internal/rooms/`.
- **Qué veía la API (inferido leyendo el código):** `SpectatorPolicyService.applyToGameServer` no
  atrapa el error, así que pedir acceso, el ticket o cambiar la ventana respondía 500, y la
  presencia mostraba 0 espectadores. Si el game-server está caído sigue siendo un 500, como las
  demás RPC que no son best-effort.
- **Verificación:** el mismo test pasa (3 tests, con `releaseSeat` y `deleteRoom` como control de
  que las rutas del aprovisionamiento siguen respondiendo); la suite del game-server pasa (76
  tests).

---

### ISSUE-056: «Salir» en un cruce de torneo o de liga borra el asiento

- **Severidad:** Baja (la cuenta pierde su cruce, que queda para la definición por ausencia).
- **Estado:** Abierto (2026-12-09). Visto durante ISSUE-049.
- **Detalle:** `leaveTableDeterministicallyTx` no distingue las mesas de un cruce: `POST /leave`
  borra la fila de `table_seats` y después `seat-ticket` responde 404. Es el mismo efecto que
  ISSUE-042 corrigió para `table.leave`, por el camino REST, que es el que usa «Salir» en la web.
  `join-by-code-scope.spec.ts` lo ejercita: en el torneo y en la liga `POST /leave` responde 200
  y, antes de ISSUE-049, una cuenta ajena ocupaba el asiento borrado.
- **A revisar:** si `POST /leave` en un cruce se rechaza o conserva el asiento como
  `handleSeatVacated`, y qué muestra la web.

---

### ISSUE-057: las invitaciones a amigos no excluyen mesas de matchmaking, torneo y liga

- **Severidad:** Media (mismo efecto que ISSUE-049: alguien elige a su rival en una partida con
  rating).
- **Estado:** **Resuelto** (2026-12-09) en `fix/pre-m11a-2`. Inferido leyendo el código durante
  ISSUE-049 y reproducido.
- **Detalle:** `SocialService.createTableInvitation` y `acceptSocialTableInvitationTx` sólo
  excluyen la práctica. Quien está sentado en una mesa de matchmaking, torneo o liga con un asiento
  libre en `WAITING` puede invitar a un amigo, que se sienta.
- **A revisar:** test que lo reproduzca; si se confirma, que la invitación a amigos también exija
  una mesa con código (ISSUE-049).
- **Revisión de `fix/pre-m11a`:** lo confirmó leyendo `social.service.ts:317` y
  `lobby.repository.ts:566`; además `canInviteFriends` (`WaitingRoomScreen.tsx:123`) muestra el botón
  en una mesa de matchmaking competitiva. Recomienda cerrarlo antes de M11a: excluir mesas con
  `joinCode` nulo en los dos lugares y en la web.
- **Reproducción:** `apps/api/src/modules/lobby/tests/join-by-code-scope.spec.ts` (`expectFriendStaysOut`,
  en matchmaking competitivo, matchmaking casual, cruce de torneo y partida de liga), con la API y
  el game-server reales. Quien sigue sentado se hace amigo de otra cuenta y la invita. Antes del
  arreglo, en los cuatro casos:
  - `POST /v1/social/table-invitations` respondía `201` («expected 201 to be 409»).
  - Una invitación pendiente de antes respondía `200` al aceptarla («expected 200 to be 404») y el
    game-server sentaba al amigo: `table.state` con el amigo en el asiento 1.
  - En la web, `apps/web/tests/table-leave-and-reload.spec.tsx`, «no la ofrece en una mesa que sentó
    el sistema, aunque tenga un asiento libre», mostraba «Invitar amigos a esta mesa»
    («expected <h2 …(1)></h2> to be null»).
- **Resolución:** el detalle de la mesa dice cómo se llega a sus asientos en `entry`
  (`TableEntrySchema` en `@truco/shared`): `BY_CODE` para las mesas del lobby y los desafíos,
  `SYSTEM_ASSIGNED` para matchmaking, torneos y ligas. `createTableWithSeatsTx` recibe `entry` en
  lugar de `withJoinCode`, y `tableEntryAccess` (`lobby-row-mapper.ts`) lo lee de la fila, con el
  código sólo en la variante `BY_CODE`. De `entry` salen el código, el enlace y ahora la invitación
  a amigos:
  - `SocialService.createTableInvitation` responde `409 INVALID_STATE` (`TABLE_NOT_INVITABLE`), como
    `POST /v1/tables/:id/invite`.
  - `acceptSocialTableInvitationTx` cancela la invitación pendiente y la aceptación responde `404`
    («La invitación ya no está disponible»).
  - `canInviteFriends` (`WaitingRoomScreen.tsx`) exige `entry === 'BY_CODE'`.
- **Verificación:** `join-by-code-scope.spec.ts` pasa (5 tests, con una mesa del lobby de control
  que sigue aceptando la invitación a un amigo); `table-leave-and-reload.spec.tsx` pasa (7 tests);
  las suites de `lobby`, `social`, `openapi`, `matchmaking` y la paridad de `openapi.v1.json` pasan
  (83 tests).

---

### ISSUE-058: volver a entrar antes de que llegue la liberación deja al jugador afuera del game-server

- **Severidad:** Baja (sólo con varias pestañas; recargar lo arregla).
- **Estado:** **Resuelto** (2026-12-09) en `fix/pre-m11a-2`. Medido en la revisión independiente de
  `fix/pre-m11a` con un probe del game-server en memoria (`reentry-race.probe.ts`).
- **Detalle:** B sale con «Salir» y vuelve a hacer `table.join` desde otra pestaña antes de que
  llegue `DELETE /internal/rooms/:roomId/seats/:userId`. La RPC libera el asiento nuevo
  (`released: true`), la pestaña nueva no recibe nada y su `table.ready` responde `FORBIDDEN`. La
  API conserva la fila nueva de `table_seats`.
- **A revisar:** que la RPC lleve el asiento o el `joinedAt` borrado y el game-server libere sólo si
  coincide.
- **Reproducción:** `apps/api/src/modules/lobby/tests/leave-reentry-race.spec.ts`, «la liberación
  vieja no saca a quien ya volvió a sentarse», con la API y el game-server reales. Un
  `GameRoomProvisioner` de test retiene la RPC de «Salir» hasta que la segunda pestaña volvió a
  entrar con el código y se sentó. Antes del arreglo la API lo tenía sentado (`mySeat` 1) y el
  `table.ready` de la segunda pestaña respondía
  `{"code":"FORBIDDEN","message":"No pertenecés a esta sala"}` («expected 'error' to be
  'table.state'»).
- **Resolución (adenda de ADR-042 en `DECISIONS.md`):**
  - `playerRoomGrant` lleva `joinedAtMs`, el `joined_at` de la fila de `table_seats` que respalda el
    permiso. `seat-ticket` lo firma y el game-server lo guarda en el asiento (`apiJoinedAtMs`) al
    sentar a la cuenta o al recibir una pestaña nueva con permiso para el mismo asiento.
  - `DELETE /internal/rooms/:roomId/seats/:userId` lleva en el cuerpo firmado el `joinedAtMs` de la
    fila borrada (`SeatReleaseRequestSchema`; sin él responde 400). `releaseSeatFreedByApi` no vacía
    el asiento si lo respalda una fila posterior y responde `released: false`. Un asiento sin
    `joinedAtMs` (entrada sin permiso, bots o snapshots anteriores) se libera como antes.
  - Despliegue: API y game-server tienen que salir juntos. Un ticket con permiso firmado por la API
    anterior no trae `joinedAtMs` y el game-server lo rechaza hasta que vence (60 s); la RPC de la
    API anterior recibe 400 y se descarta como cualquier fallo de `releaseSeat` (ISSUE-059).
    Al revés es peor: con la API nueva y el game-server anterior, el esquema estricto de
    `playerRoomGrant` rechaza la clave `joinedAtMs` y ningún ticket con permiso sienta hasta que sale
    el game-server; la RPC de liberación recibe 401 (la firma cubre un cuerpo que el game-server
    anterior no lee) y la API la descarta.
- **Verificación:** el mismo test pasa. `apps/game-server/tests/release-seat.spec.ts` suma tres
  casos sobre la RPC (fila posterior: no libera y la pestaña nueva marca listo; fila anterior: libera;
  sin `joinedAtMs`: 400 sin tocar el asiento) y pasa con `room-admission.spec.ts` (19 tests). Las
  suites de `lobby`, `social`, `spectators`, `matchmaking`, `openapi` y la paridad de
  `openapi.v1.json` pasan (95 tests).

---

### ISSUE-059: las RPC best-effort de la API al game-server fallan sin rastro

- **Severidad:** Baja (observabilidad).
- **Estado:** Abierto (2026-12-09). Visto en la revisión de `fix/pre-m11a`.
- **Detalle:**
  - `releaseSeat` y `deleteRoom` se llaman con `.catch(() => undefined)` en `lobby.service.ts`, sin
    log ni plazo. Si `releaseSeat` falla, vuelve el síntoma de ISSUE-046 sin dejar rastro.
  - Si el game-server ya arrancó la partida y la API todavía ve `WAITING`, `POST /leave` borra la
    fila y responde 200, pero la RPC devuelve `released: false` y la API lo descarta: quien salió
    sigue en la partida hasta abandonar por desconexión. Venía de antes.
- **A revisar:** un logger en `LobbyService` para los fallos de las RPC y decidir qué hace la API con
  `released: false`.

---

### ISSUE-060: una mesa de matchmaking 1v1 de la que sale uno no se puede completar

- **Severidad:** Baja (UX).
- **Estado:** Abierto (2026-12-09). Inferido en la revisión de `fix/pre-m11a`; no se reprodujo.
- **Detalle:** desde ISSUE-049 las mesas de matchmaking no tienen código, así que si uno sale en
  `WAITING` nadie puede ocupar su asiento salvo por la invitación a amigos (ISSUE-057, que no
  debería permitirlo). Quien queda espera hasta el vencimiento o sale.
- **A revisar:** cerrar la mesa y devolver al que queda a la cola cuando el otro sale.

---

### ISSUE-061: la tabla congelada del cierre de liga guarda el apodo del momento

- **Severidad:** Baja (privacidad; hoy la API no expone esa tabla).
- **Estado:** Abierto (2026-12-09). Visto en la revisión de `fix/pre-m11a`.
- **Detalle:** desde ISSUE-054, `league_closures.standings` guarda el apodo. La anonimización de una
  cuenta borrada y el cambio de apodo forzado por moderación no lo limpian.
- **A revisar:** sumarlo a `docs/LEGAL_CHECKLIST.md` y decidir antes de exponer la tabla congelada.

---

### ISSUE-062: una partida de liga sin acreditar no se puede definir a mano

- **Severidad:** Baja (hoy sólo la deja ver ISSUE-050; el vencimiento la cierra igual).
- **Estado:** Abierto (2026-12-09). Visto durante ISSUE-050, leyendo `admin-leagues.controller.ts`
  y `leagues.service.ts`.
- **Detalle:**
  - El panel de ligas sólo arranca la liga, cierra la jornada y cierra la temporada. No hay un
    equivalente de `POST /v1/admin/tournaments/:id/resolve-incident` para fijar el ganador de una
    partida.
  - Cerrar la jornada a mano define lo pendiente como `DOUBLE_NO_SHOW`, y
    `forfeitExpiredMatchesInRound` saltea las partidas `IN_PROGRESS`, así que una partida que se
    jugó y no se acreditó queda sin ganador aunque el caso `UNCREDITED_RESULT` diga quién ganó.
  - En torneos el formulario «Resolver incidencia» del panel sólo aparece con el cruce `READY`
    (`TournamentsView.tsx`), aunque la API también acepta `IN_PROGRESS`.
- **A revisar:** una acción del panel para definir una partida de liga con motivo y auditoría, y
  mostrar el formulario de torneos también con el cruce `IN_PROGRESS`.

---

### ISSUE-070: el desafío entre amigos arma su mesa por fuera de `createTableWithSeatsTx`

- **Severidad:** Baja (deuda; una colisión de código es muy improbable).
- **Estado:** Abierto (2026-12-09). Visto durante ISSUE-057, leyendo el código; no se reprodujo.
- **Detalle:** `acceptSocialChallengeAndCreateTableTx` (`lobby.repository.ts`) inserta la mesa con
  `generateJoinCode()` sin el reintento por código repetido de `createTableWithSeatsTx`: una
  colisión con `tables.join_code` (único) terminaría en 500. Tampoco pasa por `entry`: la mesa es
  `BY_CODE` sólo porque tiene código.
- **A revisar:** que el desafío cree la mesa con `createTableWithSeatsTx` y `entry: 'BY_CODE'`
  dentro de su transacción.

---

### ISSUE-063: la liberación vieja saca a quien volvió a entrar en otro asiento

- **Severidad:** Baja (dos pestañas y un cambio de asiento dentro de la ventana de la RPC).
- **Estado:** Abierto (2026-12-09). Visto en la revisión independiente de `fix/pre-m11a-2`, leyendo
  el código; no se reprodujo.
- **Detalle:** la defensa de ISSUE-058 sólo sube `apiJoinedAtMs` cuando el reingreso cae en el
  mismo asiento (`room-seat-ops.ts`, rama `grant?.seat === existingSeat`). En un 2v2, si la cuenta
  sale del asiento 1 y vuelve desde otra pestaña con `preferredSeat=2` (o porque otra cuenta ya
  ocupó el 1) antes de que llegue la liberación, el game-server responde `alreadySeated` en el
  asiento 1 con el `apiJoinedAtMs` viejo, y la liberación vieja lo vacía. La API la conserva
  sentada en el 2. El desfasaje de asiento en `alreadySeated` venía de antes.
- **A revisar:** con `grant.seat !== existingSeat`, mover el asiento al del permiso o subir igual
  `apiJoinedAtMs`.

---

### ISSUE-064: la alerta de resultados sin acreditar no salta con el primero

- **Severidad:** Baja (observabilidad; el log y el caso del panel se escriben igual).
- **Estado:** Abierto (2026-12-09). Visto en la revisión independiente de `fix/pre-m11a-2`.
- **Detalle:** `MetricsRegistry` (`packages/shared/src/observability/metrics.ts`) sólo expone un
  contador después del primer incremento, así que cada serie
  `truco_competition_results_uncredited_total{competition,reason}` aparece directamente en 1 e
  `increase(...[1h])` de `TrucoResultadoSinAcreditar` lee 0. Después de cada reinicio de la API el
  primer resultado sin acreditar de cada combinación no dispara la alerta. `truco_jobs_failed_total`
  tiene el mismo patrón.
- **A revisar:** inicializar en 0 las series conocidas al construir el reporter (y las de jobs).

---

### ISSUE-065: un ticket con permiso anterior vuelve a sentar después de la liberación

- **Severidad:** Baja (venía de antes; dura lo que el ticket, 60 s).
- **Estado:** Abierto (2026-12-09). Visto en la revisión independiente de `fix/pre-m11a-2`.
- **Detalle:** una pestaña que todavía tiene un ticket `SEAT_GRANT` de la fila borrada puede volver a
  sentarse en el game-server después de que la liberación tuvo éxito: el game-server no guarda qué
  filas se liberaron. La API ya no tiene la fila.
- **A revisar:** que el game-server rechace un permiso con `joinedAtMs` menor o igual al de la
  última liberación de esa cuenta en la sala.

---

### ISSUE-066: el audit responsive no llega a la mesa de práctica en Windows local

- **Severidad:** Baja (sólo local; el job «Playwright (a11y 360/1200 + responsive)» del CI pasa).
- **Estado:** Abierto (2026-12-09). Visto en la pasada final de `fix/pre-m11a-2`.
- **Detalle:** `e2e/responsive-layout-audit.spec.ts`, «barre overflow horizontal…», espera 45 s
  `waitForURL(/\/mesa\/.*practice=1/)` después de «Jugar contra la máquina» y vence. Falla igual en
  `b0b2a29` (base de la rama) en un worktree aparte, así que no viene de esta tanda. El
  `WebServer` registra `write ECONNABORTED` durante la corrida. El resto de la suite web (16 tests,
  incluida la práctica de `m6-practice.spec.ts`) y la del panel pasan en la misma máquina.
- **A revisar:** qué responde la creación de la mesa de práctica para el invitado en ese momento del
  audit (traza de Playwright) y si depende del entorno local.
