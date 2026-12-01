# Reporte de cierre — M11a · Comunidades, tablón, salas y equipos

## REPORTE DE CIERRE

**Rama / commit final / PR:** rama `arena/e58e94f8-trucostart`, commit final `c362b1a`, PR **sin
abrir** (la rama se pushea; la apertura queda a decisión del usuario, como en M10b y M10c).

**CI:** corrida **`46741446200`** sobre `c362b1a` — **success (7 / 7 jobs)**:
«Lint, Typecheck, Fast Tests & Build» **success**, «Playwright (a11y 360/1200 + responsive)»
**success**, «Tournament E2E (1v1 y 2v2 con equipos)» **success**, «League E2E (jornada, tabla y
cierre)» **success**, «Perímetro (Caddy + IP real) sobre el compose» **success**, «Respaldo y
restauración de PostgreSQL» **success**, «Engine slow tests (benchmarks, simulations)» **success**.
La corrida `46735826033` sobre `0d0c2c6` también fue verde. Antes hubo tres rojos, todos diagnósticados y corregidos: `5f54b0e` (OpenAPI
desactualizado, ISSUE-013), `beba26c` (typecheck del build, ISSUE-014) y `29f7333` (aviso de `ws`,
ISSUE-015).

### Hecho y verificado

- **Contratos compartidos**: `community.schema.ts` + `community.rest.ts` con roles, permisos, `TEAM_ROSTER_SIZE` y unión discriminada de ingreso. `@truco/shared` **213 / 213**; `pnpm typecheck` **12 / 12**.
- **Esquema y migraciones** `0016`/`0017`: 12 tablas, trigger del contador, chequeos del tablón e índices parciales. CI de `7652fc0` en verde; el `leagues-boot` lo ejerce contra PGlite.
- **API de comunidades** (descubrimiento, ingreso por cuatro métodos, padrón, decisiones, roles, transferencia, disolución, código y enlace firmado, tablón, clasificación, salas con espera): **27 / 27** (`communities.spec` + `teams.spec`).
- **Política de contenido** (términos, leetspeak, sin enlaces ni HTML): **10 / 10** (`content-policy.spec`).
- **Equipos**: un único equipo activo por modo garantizado por índice parcial, verificado insertando a mano en la base (`teams.spec`).
- **Moderación del staff**: permiso nuevo `communities:moderate`, seis rutas, motivo obligatorio 5–300 y registro doble. **9 / 9** (`communities-admin.spec`); OpenAPI **3 / 3**.
- **Web**: pantalla de comunidades, detalle con pestañas y equipos. `@truco/web` **107 / 107**, `tsc` limpio, `pnpm --filter @truco/web run build` OK.
- **Panel**: vista «Comunidades» con filtro por estado, suspender, levantar, disolver con confirmación por nombre, ocultar publicación y bitácora. `tsc -p apps/admin` limpio.
- **OpenAPI regenerado en paridad**: 0.9.0, **130 paths / 149 operaciones / 206 esquemas**, verificado por el spec de paridad de M3.
- **Suite completa de la API**: **333 passed / 8 skipped / 0 failed**. `game-server` **51 passed / 3 skipped** con el `ws` parcheado.
- **Gate de auditoría**: `pnpm audit --prod --audit-level=high` → «No known vulnerabilities found» con `ws: 8.23.1` en `overrides`.
- **Docs**: `API.md` § 13, `EVENTS.md` (cinco avisos nuevos y los tres que no se emiten), `THREAT_MODEL.md` (14 amenazas STRIDE nuevas + 5 riesgos abiertos), `LEGAL_CHECKLIST.md` § 2.8.3, `STATE.md`, `DECISIONS.md` (ADR-038 a ADR-041), `ISSUES.md` (ISSUE-013/014/015).

### Hecho pero NO verificado

- **Capturas 360/1200 de las pantallas nuevas**: el sandbox no puede bajar Chromium (falta `libnss3.so`, sin salida al CDN). La auditoría axe **sí** corre en CI y ahora incluye `/comunidades` y `/equipos`.
- **Las rutas nuevas de la web en la auditoría a11y**: agregadas a `accessibility-audit.spec.ts` en `0d0c2c6` y el job pasó en verde, pero el desglose por ruta no se leyó en el log (sólo el resultado del job).
- **Compatibilidad real del bump de `ws`** con el proxy de producción: se verificó con los 51 tests del `game-server` y el perímetro del compose, no con carga.
- **Concurrencia del último cupo con PostgreSQL real**: se verifica con PGlite. El comportamiento de `SELECT … FOR UPDATE` bajo carga sostenida no está medido.
- **Panel de administración en navegador**: sólo typecheck; no hay E2E del panel (igual que las vistas de torneos y ligas).

### No hecho

- **Reportes dentro de la comunidad conectados al panel**: la tabla `community_reports` existe con su deduplicación, pero no hay ruta que la exponga ni pantalla que la use.
- **Las salas permanentes no abren mesa**: la espera se gestiona con tope y cerrojo de fila, pero «entrar a jugar» todavía no llama a `LobbyService.createTable`.
- **Precálculo de estadísticas de equipo**: `team_stats` se recalcula al consultar; la tabla `team_stats_jobs` está creada sin job que la consuma.
- **Pre-moderación o clasificador de texto**: el filtro es de términos y formato; no hay revisión semántica (decisión, no olvido: ADR-040).
- **E2E funcional de comunidades** (crear, invitar, publicar en un navegador real): no escrito; sólo la auditoría de accesibilidad y los tests de API.

### Simulado, pendiente o no medido

- **`ADMIN_RUNTIME_CONFIG` del módulo de comunidades** se construye con `buildAdminRuntimeConfig({})` (valores por defecto), no con la configuración del entorno: el panel funciona, pero el módulo nuevo no hereda overrides de despliegue.
- **Notificaciones**: emitidas por la cola social; el envío en vivo se prueba con el doble de WebSocket del `game-server`, no contra un cliente real desconectado y reconectado.
- **Clave de los enlaces firmados**: HMAC con `SESSION_SECRET`. Rotar ese secreto invalida todos los enlaces vigentes (riesgo anotado en `THREAT_MODEL.md`).
- **OpenAPI**: `docs/openapi.v1.json` se regenera a mano; no hay chequeo de pre-commit (ISSUE-013).
- **Carga**: no hay escenario de comunidades en `load-ws.mjs`; no se midió costo con muchas comunidades activas.
- **Códigos STATE-xx**: ninguno se abrió en esta entrega; los pendientes viven en `docs/STATE.md` y `docs/ISSUES.md`.

### Problemas y riesgos nuevos

1. **`vitest` no typechequea.** `admin.adminId` (un campo que `AdminPrincipal` no tiene) pasó los 9 tests y rompió `pnpm build` y cinco jobs de CI; el valor quedaba `undefined` en el JSON de auditoría (ISSUE-014). Propuesta: que el script `test` de `apps/api` encadene `tsc --noEmit`.
2. **La paridad de OpenAPI se valida en otro módulo.** El spec de OpenAPI compara contra el router, no contra el archivo versionado; el que atrapa el archivo viejo vive en `users` (ISSUE-013).
3. **El gate de `pnpm audit` falla por avisos ajenos al diff, y la anotación no dice qué paquete es.** Van tres (ISSUE-010 y ISSUE-015). Propuesta: publicar la salida de `pnpm audit` como anotación.
4. **UGC sin canal de reporte completo.** El tablón ya publica y el staff puede ocultar, pero un miembro no tiene botón de reporte: falta la ruta que conecte `community_reports` con la cola de M7. Es lo que hace que la moderación dependa del staff que mira.
5. **El `AdminRuntimeConfig` del módulo no viene del entorno.** Si en despliegue se configura un TTL distinto de sesión administrativa, el módulo de comunidades no lo verá; puede generar dos criterios en el mismo proceso.
6. **Enlaces firmados atados a `SESSION_SECRET`.** Rotar el secreto de sesión invalida invitaciones vigentes; conviene una clave dedicada con versión.
7. **Las salas se ven más terminadas de lo que están.** La espera funciona, pero no abre mesa: la interfaz puede prometer más que el producto hasta la próxima entrega.

### Próximo paso propuesto

Cerrar el circuito de moderación del UGC: ruta y pantalla de reporte dentro de la comunidad
conectadas a `community_reports` y a la cola del panel (`POST /v1/communities/:id/reports`), con el
mismo motivo obligatorio y la misma deduplicación. Después, la integración de las salas con
`LobbyService.createTable`.
