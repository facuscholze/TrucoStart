# REPORTE DE CIERRE — M10b

**Rama / commit final / PR:** `arena/e2f28059-trucostart` / último commit de código **`adf6f9c`**
(pendientes 1–4 de M10b) y **`7e4d668`** (pendiente 5, ISSUE-008); los commits `d06a8b8`,
`ef697b9` y `e3dc97e` sólo tocan este reporte y documentación / sin PR abierto (la entrega se
empuja commit a commit sobre la rama de la sesión, como el resto de M10b).

**CI:** corrida **`46508249582`** sobre `4de2c1b` — **7/7 jobs en verde**, la del árbol final. La
corrida **`46506153103`** sobre el commit de código `30de0ce` también quedó **7/7**. Es la corrida más
reciente de la rama y la que cubre el árbol actual (incluye todo M10b y M10c); la corrida
**`46493400118`** sobre `d06a8b8` también quedó **7/7** (10 min 29 s de pared) y es la primera que
corrió estos cinco pendientes juntos. Antes, **`46479270701`** sobre `7e4d668` —el commit de
ISSUE-008— también quedó **7/7 en verde**, y `46490360869` sobre `80e248d` **falló 1 job** con el
detalle que se transcribe en «Problemas y riesgos nuevos».

| Job                                     | Resultado | Lo que prueba                                                                 |
| --------------------------------------- | --------- | ----------------------------------------------------------------------------- |
| Lint, Typecheck, Fast Tests & Build     | ✅ 4m06s  | `pnpm test` contra PostgreSQL 16 y Redis 7 reales, lint, formato y build.     |
| Tournament E2E (1v1 y 2v2 con equipos)  | ✅ 10m08s | Torneos de punta a punta con los topes de producción.                         |
| League E2E (jornada, tabla y cierre)    | ✅ 5m05s  | Liga real de 4 jugadores con la espera del «listo» ya simplificada.           |
| Playwright (a11y 360/1200 + responsive) | ✅ 2m22s  | axe WCAG 2.2 A/AA en rutas públicas, autenticadas, mesa y ligas.              |
| Engine slow tests (benchmarks)          | ✅ 2m04s  | Simulaciones y benchmarks del motor, incluida la equivalencia de respondedor. |
| Respaldo y restauración de PostgreSQL   | ✅ 38s    | Migraciones de ligas entran al respaldo y se restauran.                       |
| Perímetro (Caddy + IP real)             | ✅ 2m02s  | Compose de staging con las migraciones nuevas.                                |

### Hecho y verificado

- **Pendiente 1 — test de topes anti-abuso con valores de producción.** Ya existía antes de este
  pedido; no se escribió uno nuevo. Son dos archivos y 13 pruebas:
  `apps/api/src/modules/competition-limits/production-limits.spec.ts` (7 pruebas: los topes reales
  de torneos y ligas, que los de producción sean más bajos que los que eleva el stack de pruebas,
  que la variable de entorno mande sobre el defecto, que un valor inválido caiga al defecto y no a
  cero ni a infinito, y que ningún tope sea cero o negativo) y
  `apps/api/src/modules/tournaments/tests/tournaments-production-limits.spec.ts` (6 pruebas contra
  base real: 5 torneos por cuenta, 10 por IP aunque sean diez cuentas distintas, 3 torneos privados
  activos por cuenta, bolsa de premios ≤ 5 000 monedas simbólicas, 20 inscripciones por cuenta y
  topes de producción por debajo de los que usa el stack E2E). Evidencia:
  `pnpm --filter @truco/api exec vitest run src/modules/competition-limits/production-limits.spec.ts
src/modules/tournaments/tests/tournaments-production-limits.spec.ts` → **13 passed (13)** en
  4,01 s.
- **Pendiente 2 — `NEXT_IN_TURN` y `HIGHEST_SCORE` iguales en 2v2.** También existía:
  `packages/truco-engine/tests/team-responder-equivalence.spec.ts`, **8 pruebas**, que corren las
  dos políticas de respondedor sobre las mismas manos de 2v2 y exigen la misma decisión (quién
  responde y con qué), incluidos los casos en que el compañero ya cantó. Evidencia:
  `npx vitest run tests/team-responder-equivalence.spec.ts` dentro de `packages/truco-engine` →
  **8 passed (8)** en 4,73 s. `HIGHEST_SCORE` sigue siendo la variante configurable sin uso en
  producción y no cambia 2v2 ni torneos.
- **Pendiente 3 — el «listo» se arregló en la interfaz** (`adf6f9c`, no en el test). La etiqueta es
  una sola y no cambia de nombre (`mesa.markReadyCta` = «¡Estoy listo!»), el segundo toque no
  deshace nada (`disabled` + `ariaBusy` mientras el envío está pendiente, y el cliente no reenvía),
  y cuando el servidor confirma el botón desaparece y queda un cartel `role="status"`
  (`mesa-ready-confirmed`) que se anuncia solo. Evidencia:
  `apps/web/tests/mesa-ready-control.spec.tsx`, **5 pruebas** (un único botón mientras no hay
  confirmación; al confirmar el servidor queda el cartel; doble toque no duplica el mensaje; sin
  conexión el botón está deshabilitado y la pantalla explica por qué; el cartel se anuncia con
  `aria-live` y no es un control) → **5 passed (5)**.
- **Pendiente 3 (segunda mitad) — espera simplificada en el E2E de ligas.**
  `apps/web/e2e/m10b-league.spec.ts` concentra la espera en un helper `readyUp(page)`: hace clic en
  el único botón de listo si existe y espera al cartel de confirmación **o** a que llegue la mano,
  sin carreras ni reintentos. El E2E de ligas está en verde en el CI citado (job de 5m05s).
- **Pendiente 5 — ISSUE-008 cerrado** (`7e4d668`). `docs/openapi.v1.json` pasó de **66 a 91 paths**
  (de 75 a 103 operaciones) y de la versión `0.7.0` a `0.8.0`: **25 rutas nuevas**, 14 de torneos y
  11 de ligas (23 públicas/autenticadas y 5 de admin), con los cuerpos derivados del mismo esquema
  Zod que valida el servidor. La paridad la verifica el test que ya existía y se amplió:
  `apps/api/src/modules/openapi/tests/openapi-coverage.spec.ts`, **3 pruebas** — toda ruta
  registrada en el router está declarada, toda ruta declarada existe en el router y cada excepción
  de `UNDOCUMENTED` tiene motivo escrito y sigue existiendo — → **3 passed (3)**.
  `docs/ISSUES.md` ISSUE-008 queda en estado **Resuelto** con la resolución escrita, y `docs/STATE.md`
  ya no declara la deuda.
- **Un test de torneos que no era determinista, corregido después de este reporte** (`30de0ce`).
  El caso 2v2 de `apps/api/src/modules/tournaments/tests/tournaments.spec.ts` afirmaba que el
  campeón era «Equipo 1»; el sembrado desempata por `createdAt` del equipo, que pone `defaultNow()`
  y no el reloj inyectado, así que con equipos creados en el mismo milisegundo cae en el UUID y
  **el campeón cambia entre corridas**. Falló en CI (`46503730152`) en un commit que sólo tocaba
  documentación; ahora el test verifica la propiedad: la tabla corona al ganador de la final, con
  sus dos integrantes. Evidencia: `vitest run
src/modules/tournaments/tests/tournaments.spec.ts` → **22 passed (22)**, tres corridas seguidas.
- **Suite completa local con el árbol final:** API **48 archivos / 287 passed / 8 skipped**;
  `game-server` **15 archivos / 51 passed / 3 skipped**; web **18 archivos / 107 passed**;
  `tsc --noEmit` de la API sin salida (exit 0); documento OpenAPI `0.9.0` con **97 paths / 110
  operaciones / 159 esquemas** (ya con M10c).

### Hecho pero NO verificado

- **Capturas 360/1200 de ligas.** El script está escrito y documentado
  (`apps/web/scripts/capture-m10b-league-screenshots.mjs`, `pnpm screenshots:m10b`), pasa lint y
  arranca, pero **no se ejecutó**: el sandbox no puede descargar Chromium
  (`ECONNRESET` al bajar el navegador) y tampoco hay salida de red hacia el CDN de Playwright. Las
  capturas de ligas que cita `docs/STATE.md` son de la entrega 2 y no incluyen las pantallas
  nuevas de espectador.
- **Auditoría axe de las pantallas nuevas.** La auditoría axe **sí corre en CI** y está en verde en
  `46493400118` (job Playwright, 2m22s), pero cubre las rutas públicas, las autenticadas, la mesa
  de práctica, las pantallas de liga y las escenas de seis asientos. **La vista de espectador
  (`/mesa/:id/mirar`) todavía no está en ninguna de las dos auditorías**; queda como deuda explícita
  de M10c, no de M10b.

  _Actualización posterior a este reporte:_ se agregó `apps/web/e2e/m10c-espectador-a11y.spec.ts`,
  que audita la vista contra el stack E2E real (mesa pública de dos invitados con partida en curso,
  a 360 y 1200, axe WCAG 2.2 A/AA + desborde horizontal) y además comprueba en la pantalla los tres
  invariantes: el aviso de retraso con su texto, ninguna carta que no se haya jugado y ningún campo
  de texto libre en el chat. **No se pudo ejecutar en el sandbox** (falta `libnss3.so` para
  Chromium); su verificación es la corrida de CI posterior.

### No hecho

- Nada del pedido A quedó sin hacer. Los cinco pendientes están cerrados y el CI de la rama está en
  verde.

### Simulado, pendiente o no medido

- **Rendimiento de ligas y torneos con carga real:** no se corrieron k6 contra el entorno de
  staging (`STATE-08`, `ISSUE-006`). Todos los p95 del proyecto siguen siendo cotas inferiores en
  loopback dentro del sandbox.
- **PostgreSQL y Redis reales sólo en CI:** en el sandbox se usan PGlite y almacenes en memoria con
  suites contractuales equivalentes (`ISS-001`). Los números de la API de este reporte son de
  PGlite; los de CI son de PostgreSQL 16.
- **Capturas:** ninguna de esta tanda se generó en el sandbox (ver arriba).

### Problemas y riesgos nuevos

- **La corrida `46490360869` (commit `80e248d`) falló el job de tests** y vale la pena dejarlo
  escrito porque el diagnóstico no era el que parecía. El job cayó en «Run automated tests» con:

  ```
  AssertionError: expected { rutasSinDocumentar: [ …(6) ] } to deeply equal { rutasSinDocumentar: [] }
  -   "rutasSinDocumentar": Array [],
  +   "rutasSinDocumentar": Array [
  +     "get /tables/spectators/defaults",
  +     "get /tables/{}/spectator-access",
  ...
  ```

  No era un test frágil: era `openapi-coverage.spec.ts` haciendo su trabajo. `80e248d` agregó las
  rutas de espectadores a la API y el fragmento OpenAPI llegó **en el commit siguiente**
  (`5c71026`), así que el estado intermedio era rojo por construcción. El árbol final está en verde
  y el commit que cierra cada módulo documenta sus rutas en el mismo commit, pero conviene tener
  presente que **una ruta nueva en un controller rompe el gate de OpenAPI hasta documentarla**.

- **`spectators.spec.ts` falló 1 vez de 3 corridas locales** (pasó al reintentar) con el
  cronometraje del retraso al filo. No reapareció en CI ni en las corridas siguientes del sandbox,
  pero si vuelve a aparecer hay que subir el margen (`delay + tick(1 s) + margen`), no bajar el
  retraso.
- **La memoria por espectador del benchmark no es citable:** tres corridas del mismo escenario
  dieron `rssDelta` de +7,3 MB, +19,9 MB y **−18,8 MB** (con `rssBeforeMB` de 134,57). El GC del
  sandbox domina la medición. Está anotado en `docs/PERF.md` para que nadie use esa cifra en una
  decisión de capacidad; lo estable es el costo por snapshot y el p95 de las acciones, que no se
  mueve.

### Próximo paso propuesto

M10c (espectadores) está funcionalmente cerrado en la misma rama y su reporte va aparte; lo que
queda es la Etapa 4, que **no se empieza** sin pedido explícito. Si se retoma M10c, el primer paso
es meter `/mesa/:id/mirar` en la auditoría axe y generar las capturas 360/1200 en un entorno con
Chromium.
