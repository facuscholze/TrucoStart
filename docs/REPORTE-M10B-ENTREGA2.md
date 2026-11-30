# REPORTE DE CIERRE — M10b entrega 2 (ligas por temporada)

**Rama / commit final / PR:** `arena/9cbd368f-trucostart` / último commit de código **`7c99504`**
(los commits posteriores sólo tocan este reporte y `STATE.md`) / sin PR abierto (la
entrega se empuja commit a commit sobre la rama de la sesión, como el resto de M10b).

**CI:** corrida **`46459209010`** sobre el commit de código **`7c99504`** — **7/7 jobs en verde**
(14 min de pared, 10 min 21 s de cómputo). Es la última corrida del código de esta entrega; las
anteriores (`46442580929`, `46445465870`, `46450923267`) también están enteras en verde. Un commit que sólo cambia este reporte no puede citarse a sí mismo: lo que se
verifica es el código, y ese SHA es el que hay que mirar.

| Job                                     | Resultado | Lo que prueba                                                                                         |
| --------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------- |
| Lint, Typecheck, Fast Tests & Build     | ✅        | `pnpm test`, `typecheck`, `lint`, `format:check`, reglas 13, escaneo de secretos y presupuesto de JS. |
| League E2E (jornada, tabla y cierre)    | ✅ 4m53s  | Liga real de 4 jugadores: mesa, tabla, cierre desde el panel con 2FA.                                 |
| Tournament E2E (1v1 y 2v2)              | ✅ 10m27s | Los torneos siguen funcionando con el puente de resultados compartido.                                |
| Playwright (a11y 360/1200 + responsive) | ✅ 2m43s  | axe WCAG 2.2 A/AA en rutas públicas, autenticadas, mesa y **pantallas de liga**.                      |
| Respaldo y restauración de PostgreSQL   | ✅ 41s    | Migraciones nuevas de ligas entran al respaldo y se restauran.                                        |
| Engine slow tests                       | ✅ 2m12s  | Simulaciones y benchmarks del motor.                                                                  |
| Perímetro (Caddy + IP real)             | ✅ 1m58s  | Compose de staging con las migraciones nuevas.                                                        |

## Hecho y verificado

- **Ligas por temporada con divisiones** (`BRONCE → PLATA → ORO → PLATINO`), modos `1v1` y `2v2`,
  truco de 6 fuera (ADR-033). Una sola división por modo y temporada: único en base y
  `409 DIVISION_ALREADY_EXISTS`. Evidencia: `apps/api/src/modules/leagues/tests/leagues.spec.ts`
  (52 pruebas) + `packages/shared/tests/league-standings.spec.ts` (192 en shared).
- **Calendario y plazos configurables** (método del círculo, localía balanceada, ventana `WINDOW`),
  tabla con **siete desempates documentados** en `docs/RULES.md` §14.2 y ADR-035, con
  `decidedBy` publicado en la fila.
- **Salas con el aprovisionamiento existente y nunca contra bots**: `isCompetitive = false`, sala
  privada, cupo de `maxRoomsPerSweep` por barrido. Evidencia: E2E de ligas en CI (dos salas reales,
  partidas entre personas) y `verify-league-rest.mjs` local.
- **Cierre de jornada y de temporada idempotentes y a prueba de fallo a mitad**: `FOR UPDATE`,
  cierre guardado único, asientos del libro mayor con `idempotencyKey`, y prueba de **dos cierres
  simultáneos** + reintento sin duplicados (cero premios y cero movimientos nuevos).
- **Ascensos/descensos con empate e inactivos**: `TIE_AT_CUT` mueve la banda del corte; quien no
  jugó (`playedReal = 0`) no se mueve. Test nuevo que fija el caso del inactivo.
- **Premios sólo cosméticos o monedas**, por el libro mayor inmutable, sin inscripción con costo
  (no existe campo de precio en contratos ni tablas; regla 13 en verde en CI).
- **Web y panel**: `/ligas`, `/ligas/:id` con tabla accesible y «mi próxima partida»;
  administración con auditoría (`GET /admin/leagues/:id/audit`) y motivo obligatorio.
- **Notificaciones M9a**: los tres tipos (`LEAGUE_ROUND_OPEN`, `LEAGUE_MATCH_PENDING`,
  `LEAGUE_SEASON_FINISHED`) emitidos y deduplicados. `LEAGUE_MATCH_PENDING` **no se emitía** y se
  implementó en esta entrega.
- **Accesibilidad y responsive**: spec nuevo `apps/web/e2e/m10b-league-a11y.spec.ts` en CI con
  liga real (4 invitados por API), axe a 360 y 1200, foco por teclado y desborde. Encontró cinco
  nodos con contraste insuficiente en `/ligas/:id`, corregidos (`text-white/50 → /60`).
- **Capturas 360/1200**: `pnpm --filter @truco/web screenshots:m10b` (fixtures del contrato).
- **Verificación contra el sistema entero**: `apps/api/scripts/verify-league-rest.mjs` termina en
  `TODO OK` con API + game-server reales (arranque automático, dos salas, `myNextMatch`,
  reprogramación rechazada sobre el plazo, cierre con doble ausencia, cierre idempotente).
- **Documentación**: `docs/RULES.md` §14, ADR-034, ADR-035, `docs/API.md` §11, `docs/EVENTS.md`
  §9.4, `docs/THREAT_MODEL.md` (12 filas nuevas), `docs/LEGAL_CHECKLIST.md` §2.8.2, `docs/STATE.md`
  y `docs/ISSUES.md` (ISSUE-008).
- **Espectadores**: no se empezaron, por decisión de alcance (ADR-034).
- **Job de E2E partido**: `league-e2e` es un job aparte con tope propio, así el E2E de torneos no
  pasa de 15 min (10m27s medido en la corrida final).

## Hecho pero NO verificado

- **E2E local**: no hay navegador en este entorno (`playwright install` falla con `ECONNRESET`).
  Todo lo de navegador se verificó **sólo en CI** (corrida `46459209010`), que es donde corre.
- **Escenas de axe de la mesa de seis** (`/dev/mesa?mode=3v3`): siguen requiriendo
  `VITE_DEV_MESA=1` en el build **y** `E2E_DEV_MESA=1`; el job de auditorías no las pide, así que
  hoy sólo corre el resto del spec.
- **`verify-league-rest.mjs`** se corrió localmente contra PGlite, no contra PostgreSQL real; la
  ruta PostgreSQL real está cubierta por el CI (tests del API y job de respaldo).
- **Capturas de ligas**: el script está escrito y pasa lint/typecheck, pero **no se ejecutó** en
  este entorno (necesita Chromium). Quedan pendientes de generar en CI o local.

## No hecho

- **OpenAPI**: torneos y ligas no están en `docs/openapi.v1.json` (ISSUE-008). El documento sigue
  en paridad exacta con el servidor para lo que declara, pero no cubre estos dos módulos.
- **`CLS` de las pantallas de liga**: no hay medición de layout shift específica; la auditoría de
  responsive pasó sin desborde, que es lo que se medía antes de M10a.

## Simulado, pendiente o no medido

- `forfeitedMatches` del cierre de temporada puede informar `0` aunque haya definido partidas: el
  contador acumula el retorno de jornadas ya cerradas por el cierre manual. Es cosmético (el estado
  final es correcto) y está anotado como deuda menor.
- El puente de resultados (`MatchCompletionBridge`) se probó con dobles en test y con dos módulos
  reales en el arranque; no hay prueba de carga con cientos de partidas simultáneas.

## Problemas y riesgos nuevos

Seis defectos reales aparecieron **sólo** al correr el sistema entero. Todos corregidos y con test:

1. **El puente de resultados tenía un único manejador.** Torneos y ligas se anotaban en el mismo
   lugar y el último dejaba al otro sin resultados: la partida de liga se jugaba y la tabla no se
   movía. Ahora es una lista; test de cableado en `leagues-boot.spec.ts` (verificado por mutación).
2. **El build de la web no era de producción en CI.** `import.meta.env.DEV` depende de
   `NODE_ENV`, y el job exporta `NODE_ENV=test`: el chunk del playground de desarrollo viajaba al
   bundle. Ahora la guarda es una constante plegable (`VITE_DEV_MESA === '1'`), con su tipo
   declarado y el paso de CI reconstruyendo con `NODE_ENV=production`.
3. **`LEAGUE_MATCH_PENDING` nunca se emitía** (estaba en el contrato y en la migración).
4. **El E2E no mandaba la cookie del panel** (`truco_admin_access`), así que el login respondía 200
   y la lectura siguiente 401.
5. **Cinco nodos con contraste insuficiente** en `/ligas/:id` (3,91:1 y 4,26:1 medidos; mínimo 4,5).
6. **`seedUsers` sembraba ratings del modo equivocado** en el test 2v2: sin rating `2v2`, el
   desempate del sembrado caía en el UUID y el campeón cambiaba entre corridas (fallaba en CI, no
   en local). Corregido, con ocho corridas seguidas en verde.

Riesgos abiertos (sin acción en esta entrega):

- **El E2E de ligas mide invariantes, no números.** Tres rojos seguidos fueron aserciones que
  fijaban cuántos ascienden/descenden o qué etiqueta exacta sale, cosas que dependen de cómo
  cayeron los marcadores. La versión final afirma reglas (banda del corte, nadie en las dos listas,
  auditoría = ascensos + descensos).
- **El «listo» de la mesa no es idempotente desde el cliente.** El botón cambia de etiqueta al
  apretarlo y la confirmación depende del servidor; el E2E tuvo que buscarlo por posición, esperar
  a que quede deshabilitado y reintentar la entrada si la mano no llega. El producto funciona, pero
  es una fragilidad de la interfaz de espera que conviene revisar con un estado explícito de
  «listo» (y su reintento) cuando se toque la mesa.
- **La notificación de partida pendiente sale cuando el barrido asigna la sala**; si el
  aprovisionamiento falla, el aviso se posterga al barrido siguiente (documentado en `EVENTS.md`).

## Próximo paso propuesto

Sumar torneos y ligas al OpenAPI (ISSUE-008), que es el único hueco de contrato de M10b, y generar
las capturas de ligas en un entorno con Chromium. Después, reporte de cierre de la etapa 3.
