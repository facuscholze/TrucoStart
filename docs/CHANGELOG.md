# Changelog

Todos los cambios notables de este proyecto se documentan por módulo siguiendo [Conventional Commits](https://www.conventionalcommits.org/).

---

## [Unreleased] — 2026-12-09 (antes de M11a: ligas 1v1, resultados sin acreditar y salas indexadas)

### Corregido

- Una liga ya no se puede crear en `2v2`. La partida de liga enfrenta a dos personas y la sala de
  cuatro asientos quedaba esperando a dos jugadores que nunca llegaban (ISSUE-052, ADR-046).

### Observabilidad

- Una partida de torneo o de liga que termina y no se puede acreditar al cruce deja el log
  `competition_result_uncredited`, la métrica `truco_competition_results_uncredited_total` y un
  caso «Resultado sin acreditar» en la cola de integridad competitiva del panel. Alerta
  `TrucoResultadoSinAcreditar` (ISSUE-050, ADR-047).

### Rendimiento

- Índices parciales por `room_id` en `tournament_matches` y `league_matches` (migración `0017`).
  Buscar el cruce de una sala al terminar una partida o al liberar un asiento ya no recorre la
  tabla entera (ISSUE-045).

### API

- `POST /v1/leagues` responde `400 VALIDATION_ERROR` a `mode: "2v2"`.
- Cada cruce de `GET /v1/tournaments/:id` y de «mi próxima partida» trae `mode` (`1v1` o `2v2`).
  El cuadro de la web lo usa para saber si el ganador es un equipo o una cuenta, en lugar de
  deducirlo de los ids nulos.

## [Unreleased] — 2026-12-09 (antes de M11a: invitaciones a amigos y game-server)

### Corregido

- Quien sale con «Salir» y vuelve a entrar desde otra pestaña antes de que la liberación llegue al
  game-server sigue sentado. Antes la liberación vieja lo sacaba y su `table.ready` respondía
  `FORBIDDEN` hasta recargar (ISSUE-058).
- Abrir, cerrar o consultar la ventana de espectadores funciona contra un game-server real. Las RPC
  `/internal/rooms/:roomId/spectators` respondían 404 porque el manejador del aprovisionamiento se
  quedaba con toda ruta bajo `/internal/rooms` (ISSUE-055).

### Seguridad

- Nadie invita a un amigo a una mesa de matchmaking, torneo o liga: la API rechaza la invitación,
  una pendiente de antes se cancela al aceptarla y la sala de espera no ofrece «Invitar amigos a
  esta mesa» (ISSUE-057).

### API

- El detalle de la mesa trae `entry` (`BY_CODE` | `SYSTEM_ASSIGNED`).
  `POST /v1/social/table-invitations` responde `409 INVALID_STATE` (`TABLE_NOT_INVITABLE`) en una
  mesa `SYSTEM_ASSIGNED`.
- `playerRoomGrant` del ticket de asiento trae `joinedAtMs`, y la RPC interna
  `DELETE /internal/rooms/:roomId/seats/:userId` exige `{ "joinedAtMs" }` en el cuerpo firmado
  (ISSUE-058). API y game-server se despliegan juntos.

## [Unreleased] — 2026-12-09 (antes de M11a: «Salir», ingreso por código y apodos de la liga)

### Corregido

- «Salir» de la sala de espera libera también el asiento en el `game-server`. Antes el siguiente
  que entraba recibía `CONFLICT` en ese asiento y quien salió no podía sentarse en otra mesa hasta
  que la primera vencía (ISSUE-046).
- La tabla de la liga y la tabla congelada del cierre muestran el apodo de cada jugador en lugar
  del id de la cuenta (ISSUE-054).

### Seguridad

- Las mesas de matchmaking, torneo y liga no tienen código ni enlace de invitación. Una cuenta
  ajena ya no puede ocupar un asiento libre de esas mesas con el código o el enlace que le pasó
  alguien sentado; un enlace anterior recibe el mismo 404 que una mesa inexistente (ISSUE-049).

### API

- `POST /v1/tables/:id/invite` responde `409 INVALID_STATE` (`TABLE_NOT_INVITABLE`) en una mesa
  sin código. RPC interna nueva `DELETE /internal/rooms/:roomId/seats/:userId`.

## [Unreleased] — 2026-12-07 (asiento y marcador de los cruces de torneo y liga)

### Corregido

- `table.leave` antes de empezar ya no borra el asiento de un cruce de torneo o de una partida de
  liga, ni cierra la mesa si salen todos. La cuenta vuelve con `seat-ticket` a su asiento mientras
  el cruce siga pendiente. Las mesas del lobby siguen liberando el asiento (ISSUE-042).
- La partida de liga guarda el marcador real de la mesa en vez de 30 a 0. La tabla vuelve a
  desempatar por diferencia de tantos y por tantos a favor; antes decidía el número de inscripción
  (ISSUE-043).
- El cuadro de un torneo 2v2 marca como ganador al equipo que ganó el cruce. Antes comparaba
  cuentas que en 2v2 llegan nulas: decía «Ganó» el equipo local y marcaba a los dos equipos como
  ganadores.

### Pruebas

- Los E2E de torneo 1v1, torneo 2v2 y liga juegan un cruce con el visitante entrando primero a la
  mesa y el local yéndose al mazo en cada mano, así gana el visitante (ISSUE-040). Cada cruce se
  comprueba en la pantalla: el cuadro dice «Ganó» quien ganó en la mesa, la tabla del torneo pone
  primero al campeón y la tabla de la liga suma la partida al ganador.

## [Unreleased] — 2026-12-07 (endurecimientos del ticket de asiento)

### Seguridad

- `POST /v1/tables/:id/seat-ticket` cobra el cupo de tickets de WebSocket antes de leer la mesa: un
  404 también lo consume y el pedido que lo excede responde 429 sin consultar la base (ISSUE-041).
- La base rechaza una mesa privada con admisión `OPEN` (`tables_private_admission_chk`), y el
  aprovisionamiento lee la admisión guardada en la mesa (ISSUE-041).

### Corregido

- La web ya no cae al ticket común cuando falla el ticket de asiento. Reintenta sólo las fallas
  transitorias (red, plazo de 5 s o 5xx), hasta 4 intentos con esperas de 250, 500 y 1000 ms. Un
  rechazo de la API corta enseguida y deja la mesa desconectada con aviso (ISSUE-041).

### Agregado

- `access` en la respuesta de `seat-ticket`: `SEAT_GRANT`, `OPEN_TABLE` o `PREVIOUS_SEAT`. La API
  confirma cuándo la mesa no pide permiso: mesa `OPEN` sin asiento, o quien estuvo sentado después
  de la partida, que reconecta a su asiento para la revancha.
- Migración `0016_issue041_table_admission`: `tables.admission` (`OPEN` | `GRANT_REQUIRED`), sin
  valor por omisión, completada según la visibilidad de cada mesa.

## [Unreleased] — 2026-12-07 (asiento asignado y resultados por cuenta)

### Corregido

- Torneos y ligas acreditan el resultado a la cuenta que ganó en la mesa. Antes, si el visitante se
  sentaba primero, el cuadro, la tabla, los premios y los ascensos iban al perdedor, y en 2v2 los
  equipos de la mesa quedaban mixtos (ISSUE-040, adenda de ADR-042).
- El matchmaking competitivo 2v2 sienta a cada jugador en un asiento de su equipo: el reparto
  parejo que elegía se perdía al sentar por orden de cola.
- En la mesa de seis, el asiento que se libera antes de empezar conserva su equipo y la mesa puede
  arrancar. El alta por invitación a una mesa existente guarda el equipo del asiento.

### Cambiado

- `playerRoomGrant` es `{ roomId, seat }`: el permiso de asiento lleva el asiento de `table_seats` y
  el game-server sienta exactamente ahí. Un `preferredSeat` distinto responde `FORBIDDEN`; un asiento
  ocupado o fuera de la mesa, `CONFLICT`.
- `MatchCompletionBridge` pasa `winnerUserIds` en vez de `winnerTeam`.

## [Unreleased] — 2026-12-06 (admisión a mesas privadas)

### Seguridad

- El game-server ya no sienta a una cuenta ajena en una mesa privada que conoce por su `roomId`:
  cruces de torneo, partidas de liga, invitaciones, práctica, matchmaking y desafíos (ISSUE-037,
  ADR-042).

### Agregado

- `POST /v1/tables/:id/seat-ticket`: ticket de WebSocket con permiso de asiento (`playerRoomGrant`)
  para quien ocupa un asiento activo de la mesa.
- `admission` (`OPEN` | `GRANT_REQUIRED`) en `RoomProvisionSpecSchema` y en el snapshot de la sala.

### Cambiado

- La web pide el ticket de asiento al conectarse y reconectarse a `/mesa/:id`.
- `table.join` en una sala `GRANT_REQUIRED` sin permiso responde `NOT_FOUND`, igual que un `roomId`
  que no existe, antes de cualquier otro chequeo.

## [Unreleased] — 2026-12-04 (arranque con servicios caídos y detalles)

### Corregido

- La API y el game-server escriben por stderr por qué no pudieron arrancar y salen con 1, sin
  credenciales ni URLs. Antes la API salía muda si fallaba PostgreSQL y quedaba colgada con Redis
  caído, y el game-server atendía sin store (ISSUE-035).
- El cuadro del torneo en el panel usa `text-ivory/60`, con margen de contraste.

### Cambiado

- El motor vuelve al `testTimeout` de 5 s; sólo las propiedades de `view.spec.ts` tienen 60 s
  (ISSUE-024).
- `/v1/admin/users` y `/v1/admin/audit` están en el OpenAPI (ISSUE-033).
- Los specs E2E del panel pasan por `typecheck` y `lint` (ISSUE-034).

### Agregado

- Tests de arranque sin PostgreSQL, con base inexistente y sin Redis, y tests de que un cursor con
  el formato viejo responde 400 en los cinco listados (ISSUE-028).

---

## [Unreleased] — 2026-12-04 (orden por fecha, apagado y vitest 4)

### Cambiado

- Un solo generador UUIDv7 monotónico en `@truco/shared`, usado por la API, el game-server y los
  scripts (ADR-041).
- Notificaciones, historial de partidas y los listados del panel (usuarios, reportes y auditoría)
  ordenan por fecha y desempatan por id, con cursor `<ms>~<id>` validado con Zod (ISSUE-028).
- `truco_redis_errors_total` suma la label `kind`: `connection` u `other` (ISSUE-027).
- `vitest` 4.1.12 en todo el workspace; el lote de 2v2 de `team-responder` pasa a la suite lenta
  (ISSUE-024).

### Corregido

- Ids fuera de orden dentro del mismo milisegundo y `database.spec.ts` intermitente (ISSUE-028).
- Páginas del panel que salteaban filas con el mismo `createdAt` que el borde de página.
- El store de nonces cerraba Redis antes que el servidor HTTP (ISSUE-027).
- `table-leave-and-reload.spec.tsx` fallaba bajo carga (ISSUE-030).
- `generate-openapi.mjs` no corría en Windows (ISSUE-031).

### Agregado

- Test de `SIGTERM` real a la API con un socket del lobby conectado (`api-sigterm.spec.ts`).
- El E2E del panel siembra un torneo con cuadro y una liga, y pasa axe por sus listas, el cuadro y la
  auditoría de la liga a 360, 768 y 1200 px.

---

## [Unreleased] — 2026-12-04 (Node 26)

### Cambiado

- Node 26 en `.nvmrc`, `engines`, los workflows y las imágenes, con chequeo de versión (ADR-040).
- Las imágenes instalan pnpm con npm: Node 25+ no trae corepack.

### Corregido

- 21 pruebas de la web fallaban con Node 25+ por el `localStorage` global de Node (ISSUE-026).
- Los tests de la API y del game-server ya no heredan el `.env` que cargue la terminal.

---

## [Unreleased] — 2026-12-03 (panel en el CI y errores de Redis)

### Agregado

- Job `admin-e2e` en el CI: E2E del panel y axe a 360, 768 y 1200 px.
- Métrica `truco_redis_errors_total{client}` y log `redis_client_error` (cliente, nombre y código).
- Auditoría de dependencias de desarrollo como paso informativo (ISSUE-024).

### Corregido

- Contraste del identificador del panel y aviso duplicado al operar un caso (ISSUE-021).
- `app.close()` colgado con sockets del lobby conectados y escrituras de presencia tardías (ADR-039).
- Contadores ausentes en `/v1/metrics` (ISSUE-025).

---

## [Unreleased] — 2026-11-26 (M10b, entrega 1: truco de 6 `3v3`)

### Agregado

- **Modo `3v3` (truco de 6):** tres equipos de dos en seis asientos alternados `0,1,2,0,1,2`, con compañeros enfrentados. Motor, contrato compartido, game-server, API, web y admin de punta a punta.
- `packages/shared/src/lobby/game-mode.ts` es la única fuente de la geometría de las mesas (`seatsForMode`, `teamCountForMode`, `teamForSeat`) y de la separación entre modos sociales y competitivos (`COMPETITIVE_MODES`, `TOURNAMENT_MODES`).
- `resolveRespondingTeam` en el motor: con dos rivales responde el más cercano en orden de turnos (`NEXT_IN_TURN`, omisión) o el de mayor puntaje (`HIGHEST_SCORE`), configurable por `RuleSet`.
- Mesa de seis en la web: seis asientos con tira extra, tanteador de tres equipos y cartel de fin con una columna por equipo. Lobby, inicio y práctica ofrecen el modo; el perfil filtra el historial por `3v3`.
- `apps/web/e2e/m10b-six-seat.spec.ts`: partida real de seis por WebSocket con la mesa del dueño en un navegador de 390 px, como paso propio del CI.
- `docs/RULES.md` §13, ADR-033 y apartado M10b en `docs/STATE.md`.

### Corregido (encontrado por el E2E y la auditoría visual)

- **Un asiento con dos conexiones quedaba mudo:** el actor de sala guardaba un solo socket por asiento, así que un segundo `join` del mismo jugador (dos pestañas, o la mesa en el navegador junto a un cliente de juego) dejaba al primero sin eventos sin desconectarlo. Ahora cada asiento tiene un conjunto de sockets y sólo el último que se va dispara la desconexión (`multi-socket-seat.spec.ts`).
- El paño de la mesa no podía encogerse (`flex: 1 1 600px` sin `minWidth: 0`): el documento desbordaba a 385 px en una pantalla de 360. La fila de bazas ahora también envuelve las cartas.
- El tanteador de tres equipos recortaba el nombre del equipo en el panel angosto; usa etiquetas cortas con el nombre completo accesible.
- El historial de la mesa (`ul` con scroll) no era enfocable con teclado.

### Notas de contrato

- El `3v3` es **social**: no puntúa, no tiene torneos ni ligas (ADR-033). `/v1/rankings?mode=3v3` responde `400`; la cola competitiva responde `400 COMPETITIVE_MODE_NOT_ALLOWED`.
- Las estadísticas del perfil sí registran el modo: `byMode` publica siempre las tres claves.

---

## [Unreleased] — 2026-11-26 (Tanda de pulido UX sobre M0–M9c)

### Agregado

- `apps/web/scripts/measure-ux-signals.mjs` (`pnpm --filter @truco/web measure:ux`): mide la barra inferior (destinos, alcance por teclado, pista de continuidad, sección activa), la altura y filas del encabezado de escritorio y el CLS por ruta y ancho, con medianas de tres cargas contra una línea base registrada. Falla el gate si una señal empeora.
- `RouteFallback` extraído a componente propio con reserva de altura por ruta.
- `EntityHandle` en `apps/admin`: asa corta legible (`P-019A7E40`) junto al UUID completo y seleccionable.

### Corregido

- **Inicio (mejora 1):** "Jugar ahora" contra una persona es la acción principal; practicar contra la máquina pasa a bloque secundario y se ofrece solo cuando la espera por rival supera el umbral configurable (30 s por defecto).
- **Lobby (mejora 4):** las mesas con personas van primero; la práctica queda en un bloque aparte y secundario.
- **Barra inferior móvil (mejora 2):** degradado y chevron dorado mientras queden destinos fuera de cuadro, descripción para lectores de pantalla y retiro de la señal al llegar al final. La sección activa se revela una vez y el bootstrap de sesión ya no devuelve la barra al medio.
- **Encabezado de escritorio (mejora 3):** una sola fila de controles de 61 px a 1024/1200/1440 px, antes dos filas de 117 px y sin scroll horizontal.
- **Notificaciones (mejora 6):** la acción va en su propia fila en móvil y "Marcar leída" deja de partirse en tres líneas; el nombre accesible conserva el texto largo con quién y qué evento.
- **Ranking móvil (mejora 7):** metadatos de 11 px a etiqueta 12 px / valor 14 px seminegrita, conservando partidas, rivales y victorias.
- **CLS del lobby:** la causa era el fallback del chunk diferido, no la barra de desplazamiento. Con la altura reservada, el CLS mediano del Lobby a 1200 px baja de 0.0554 a 0.0001. Se retiró el `scrollbar-gutter: stable` que no movía la aguja.
- **Administración (mejora 9):** cabecera de caso fija con estado y próxima acción orientativa según RBAC, y partidas identificables por asa corta sin perder el UUID íntegro en evidencia y auditoría.
- `accessibility-audit`: el primer `Tab` sin origen de foco caía en `BODY`; ahora se enfoca un punto neutro antes de recorrer los controles.

### Verificación local

- `pnpm lint`, `typecheck`, `test`, `build`, `format:check` del monorepo en verde; web 60 tests, admin 15.
- `audit:a11y` con 0 hallazgos axe WCAG 2.2 A/AA, `audit:responsive` 80 combinaciones sin overflow, `audit:mobile-perf` en verde, `check-no-real-money` y `scan-secrets` OK, `check:bundle` del admin OK.
- `measure:ux` en verde en tres corridas consecutivas: encabezado 61 px / 1 fila a 1024–1440, barra con pista y 8/8 destinos por teclado, CLS mediano 0 a 360 px y ≤ 0.0209 a 1200 px (línea base 0.0231).
- Capturas antes/después en 360 y 1200 px en `docs/screenshots/` (`ux-*-before.png`, `ux-*-after.png`).

### Diferido a propósito

- Mejoras 5 (pantallas largas de cuenta y progresión) y 8 (tiempo hasta la primera acción útil en Inicio) quedan en `docs/BACKLOG.md` con el criterio de medirlas primero con jugadores reales.

---

## [Unreleased] — 2026-11-19 (Auditoría de producto M0–M9c, tandas 1–3)

### Corregido

- La revancha ya puede iniciar una segunda partida en la misma sala: `RoomActor` permite reemplazar el estado terminado y una prueba de ciclo de vida verifica `game.started` y el nuevo reparto para ambos clientes.
- La pantalla de resultado traduce el motivo real `TARGET_SCORE` y no muestra claves internas desconocidas.
- Se simplificó copy visible para jugadores: conexión, cantos, baraja verificable, ranking y reconexión, sin términos de infraestructura en esos mensajes.
- El E2E multi-cliente acota el clic de jugada para tolerar la carrera en que aparece el resultado entre la comprobación y el clic.
- Ranking responsive: en móvil se muestran tarjetas compactas con todas las estadísticas sin una tabla recortada; desde tablet se conserva la tabla semántica. El puntaje global dejó de repetirse como si fuera una variación.
- La captura M9b espera controles por rol y el texto vigente, y falla si la página de ranking desborda horizontalmente a 360 px.
- El ciclo de práctica ahora publica `match.completed` al terminar para persistir XP/misiones de bot con sus topes reducidos; el contrato acepta un solo humano cuando los demás asientos son bots. Una finalización de práctica libera el asiento SQL sin marcar la mesa `FINISHED`, para permitir revancha y evitar bloquear nuevas mesas.
- La referencia de eventos adjunta a reportes dejó de usar MD5 de secuencia/tipo: ahora usa SHA-256 determinista de los eventos ordenados, incluyendo secuencia, tipo, timestamp y payload canonicalizado (64 hex, conforme al contrato compartido).
- `full-match-e2e.spec.ts` integra dos clientes en el recorrido invitado→promoción→práctica vs bot→amistad/invitación→partida humana→XP/misión→reporte→partida competitiva→ranking; mantiene además la prueba competitiva independiente.

### Verificación local

- Suite web: 47/47; suites de monorepo: `pnpm test` terminó con exit 0 (API: 158 aprobados, 8 omitidos por servicios externos no configurados en sandbox).
- `format:check`, lint, typecheck y build recursivos del monorepo pasaron. El bundle web principal mide 114.29 KB gzip; admin 94.29 KB gzip. Permanecen advertencias no bloqueantes de Rollup por comentarios `@__PURE__` de Zod.
- `apps/game-server`: `provisioning-and-lifecycle.spec.ts` 1 aprobado / 1 omitido (integración Redis/BullMQ), lint, typecheck y build.
- Tanda 3 focal: `full-match-e2e.spec.ts` 3/3 (incluye el recorrido integrado, 61 s de suite; 52 s el flujo), reportes API 5/5, bots game-server 6/6, contratos shared 4/4; lint/typecheck API y game-server en verde. El E2E local usa PGlite + bus en memoria, así que la integración PostgreSQL/Redis reales queda para CI.
- Playwright multi-cliente con API y game-server reales del stack E2E: Desktop 1280×800 y Mobile 360×800, ambos pasan e incluyen revancha. El stack local usa PGlite y bus de ciclo de vida en memoria; no equivale a PostgreSQL/Redis reales.
- `screenshots:m9b` completó 6 capturas de ranking, rating de perfil y Fair Play admin a 360/1200; la captura móvil del ranking verifica además que la página no tenga scroll horizontal. `check:bundle` del admin pasó.

### Cierre de la auditoría

- Completada la revisión visual de las capturas disponibles de web, mesa y admin a 360/1200, las auditorías de accesibilidad y responsive, y las mediciones móviles observadas. Las nueve oportunidades UX, su evidencia y criterios de aceptación están en `docs/UX_AUDIT_M0-M9C.md`; no se implementaron.
- No iniciar Etapa 3. El cierre general requiere CI remoto 4/4 para el SHA final empujado y los demás gates de M0–M9c; la revisión profesional legal sigue pendiente.

---

## [0.9.0-m9b] — 2026-11-19 (M9b — Rating competitivo, rankings y revisión humana)

### Agregado

- **Glicko-2 por modo y temporada:** ratings, desviaciones y volatilidades independientes para 1v1/2v2; captura de temporada al iniciar, procesamiento idempotente tras persistir la partida, deltas por jugador y estadísticas semanales/mensuales.
- **Matchmaking competitivo separado:** ventanas de rating crecientes con espera, balance de equipos 2v2 y límite de revancha; la cola casual permanece separada.
- **Rankings públicos:** global/semanal/mensual por modo con paginación, mínimos de actividad, filtro `statsVisibility=ALL`, tarjeta en perfiles y nueva ruta web `/ranking`.
- **Revisión humana de integridad:** evidencia de rivales repetidos, partidas breves, abandonos coordinados y posibles patrones de feeding; consola Admin con RBAC, claim/resolución optimista y auditoría. Las señales nunca aplican sanciones automáticamente.
- **Persistencia y temporadas:** migraciones `0008_m9b_rankings.sql` y `0009_m9b_competitive_season_capture.sql`, outbox durable para Redis, snapshots de cierre y reinicio suave.

### Verificación

- QA local final: `corepack pnpm build`, lint, typecheck, suite completa del monorepo, `format:check` y `git diff --check` en verde. Total: 334 tests aprobados; 11 omitidos, incluidos los contratos Redis/BullMQ sin `REDIS_URL`.
- Migraciones `0007`–`0009` ejecutadas mediante PGlite; el endpoint OpenAPI vivo pasó paridad exacta con `docs/openapi.v1.json`.
- CI remota run `45463088742`: 4/4 jobs exitosos. El job principal corrió tests, lint/typecheck, build y guardas de bundle con PostgreSQL 16 y Redis 7; el job de backup/restore con PostgreSQL 16 también terminó en verde.

---

## [0.8.1-m8b-perf] — 2026-11-18 (M8b — Rendimiento y carga)

### Agregado

- **Índices SQL para consultas críticas** (migración `0005_m8b_performance_indexes`): `match_players(user_id, match_id DESC)` para historial paginado; `match_events(match_id, seq)` para replay; `tables(visibility, status, mode, created_at DESC)` (lobby público sin sort); `tables(status, updated_at)` para barridos de salas zombi; índices parciales en `sanctions`, `sessions`, `auth_tokens`, `reports` y `audit_logs`.
- **Caché en memoria de 1 s para el listado público de lobby** en `LobbyService`, invalidada ante cualquier mutación (create/join/leave/delete/expire). Aligera el HTTP GET `/v1/tables` sin afectar la consistencia en tiempo real del canal WS `/lobby`.
- **Límites de conexiones simultáneas por usuario e IP** en el `game-server`: `WS_MAX_CONNECTIONS_PER_USER` (default 4) y `WS_MAX_CONNECTIONS_PER_IP` (default 20), con rechazo temprano en el middleware de handshake (evita consumir tickets WS).
- **Workflow de performance manual** (`.github/workflows/perf.yml`, `workflow_dispatch`) que levanta PostgreSQL 16 y Redis 7 reales y ejecuta tres escenarios: `http-100` (k6 lobby+login a 100 VUs), `ws-load` (Node.js `perf:load` parametrizable por `rooms`/`actions`) y `explain` (EXPLAIN ANALYZE de consultas críticas). El informe se publica como artefacto.
- **Escenario k6 HTTP** en `perf/k6/lobby-and-login.js` (registro + login + perfil + lobby + historial, thresholds `p(95)<300ms`, error <1%).
- **Escenario WS de carga** (`pnpm --filter @truco/game-server perf:load`, `apps/game-server/scripts/perf/load-ws.mjs`): simula N salas 1v1, conecta 2N sockets, envía `table.ready` midiendo latencia p50/p95/p99 y uso de memoria. Resultados en sandbox: 100 salas/200 sockets, p95 0,37 ms, 0 fallos.
- **Script de EXPLAIN** (`scripts/perf/explain-critical.mjs`) que emite los planes de ejecución de 8 consultas críticas (lobby, login, historial, stats, barridos, asientos, reportes).
- **Guarda de bundle admin en CI**: `pnpm --filter @truco/admin check:bundle` se ejecuta después del build para garantizar que los datos de ejemplo (`createDemoClient`, etc.) quedan fuera del bundle de producción.

### Documentación

- `docs/PERF.md` reescrito con: objetivos/SLO, criterios de salida (estado verificado/parcial/pendiente), metodología, resultados medidos en sandbox (25 y 100 salas), ajustes aplicados, planes EXPLAIN esperados, cuellos conocidos y pasos de reproducción local y CI.

### Tests

- `apps/game-server/tests/server.spec.ts`: nueva prueba de límites de conexión por usuario (conecta 2, la 3ra se rechaza con `TOO_MANY_CONNECTIONS`; al liberar una se puede volver a conectar).
- Migración `0005` verificada en PGlite (tests de API en verde) y su SQL respeta el formato `--> statement-breakpoint` del runner de Drizzle.

---

## [0.8.0-m6-ai] — 2026-11-13 (M6 — IA de Truco de Tres Niveles, BL-010)

### Agregado

- **IA parametrizada en `@truco/engine` (`packages/truco-engine/src/bot/`):** un único algoritmo (`chooseBotAction(view, rng, difficultyOrParams)`) consume `BotParams` explícitos por nivel (`bot/difficulty.ts`: `EASY` / `MEDIUM` / `HARD`, congelados e inmutables) en lugar de código duplicado. El bot de M1 se conserva como línea base en `bot-legacy.ts` (`chooseBotActionLegacy`, exportado para benchmarks).
- **Memoria y probabilidades sin trampa (`bot/knowledge.ts`):** `buildCardKnowledge(view)` recuerda cartas jugadas, deduce el universo de cartas no vistas y estima cartas rivales pendientes; `estimateCardWinProbability`, `estimateEnvidoWinProbability` (Monte Carlo determinista por vista) y `estimateHandWinRate` (rollout de 120 muestreos de las manos ajenas desconocidas + `evaluateHandWinnerFromRounds`) producen la fuerza real de la mano. Toda la entrada sigue siendo **exclusivamente `PlayerView`**.
- **Decisiones de canto basadas en EV:** Envido (cantar/subir/aceptar) según tanto, probabilidad estimada y marcador; Truco/Retruco/Vale Cuatro según fuerza de mano, posición (mano/pie), estar debajo en el marcador, defensa en punto de partida y farol moderado (`bluffRate`). Regla dura implementada y testeada: **con carta imbatible (macho de espadas en mesa o en mano) nunca se rechaza un canto**, incluido Vale Cuatro.
- **Juego de cartas económico:** se elige la carta más baja que alcanza para ganar la baza, se acompaña al compañero cuando ya asegura la baza y se reservan las altas; el nivel fácil introduce errores ocasionales (`cardMistakeRate`).
- **Benchmark reproducible (`src/benchmark.ts`, `docs/PERF.md`):** `runMatchup` / `runBenchmark` alternan el lado de la mesa y reportan win rate con **IC 95% de Wilson**. Sobre 2.000 partidas por enfrentamiento: **difícil 62,9% vs bot anterior de M1** (IC `[60,8%, 65,0%]`), 63,2% vs medio, 79,8% vs fácil y 98,0% vs azar; medio ≈ bot anterior (49,5%) y 72,5% vs fácil. Costo: ~10 ms de CPU por partida.

### Corregido

- `simulateMatch` acepta `LEGACY` / `EASY` / `MEDIUM` / `HARD` como agentes, `agentParamsByTeam` para tuning y selectores por función (`AgentSelector`), manteniendo `HEURISTIC` como alias del nivel medio.

### Tests

- `packages/truco-engine/tests/bot-m6.spec.ts`: Vale Cuatro con carta imbatible (los tres niveles responden `QUIERO`), carta más baja que alcanza, Envido con tanto alto (31) y umbral por dificultad (26 solo lo canta el difícil), monotonía de parámetros.
- `packages/truco-engine/tests/bot-benchmark.slow.spec.ts`: regresión del criterio de aceptación (>60% vs M1 con 400 partidas deterministas) y escalera difícil > medio > fácil (suite separada, ver `test:slow`).

---

## [0.7.0-m5b] — 2026-11-13 (Sub-etapa M5b — Lobby en Vivo, Auth/Perfil, Aprender, Anotador Offline, PWA y E2E Multi-Cliente)

### Agregado

- **Base transversal de `@truco/web`:** copy `es-AR` centralizado y tipado (`src/i18n/messages.es-AR.ts` + `messages-screens.es-AR.ts`), cliente REST tipado (`src/lib/api-client.ts`) con manejo de `ProblemDetails`, preferencias persistentes en `localStorage` (`src/lib/preferences.ts`), sintetizador Web Audio sin assets (`src/lib/sound-fx.ts`) y `VitePWA` (`generateSW`) con manifiesto e iconos propios que precachea 35 entradas (`dist/sw.js`, `dist/manifest.webmanifest`).
- **Shell, onboarding y autenticación:** `AppShell` responsive (navegación inferior en `360px`, lateral a partir de `tablet`, `aria-current` y `>= 44px` de área táctil), `OnboardingModal` accesible y `AuthScreen` completo (login, registro, promoción in-place de invitado, recuperación/verificación de correo y sesión activa).
- **Home, Lobby en vivo, matchmaking y Sala de espera:** hero con naipes SVG, partida rápida `1v1`/`2v2`, mesa privada con código de 6 caracteres y unión por código/enlace; `/lobby` con namespace WS `/lobby` (`useLobbyRealtime`: alta/baja/actualización de mesas, filtros por modo/puntos/Flor/estado, cola de matchmaking y cancelación); `/sala/:tableId` con código copiable, invitación HMAC, lista de asientos sincronizada por WebSocket, ready-check y transición en caliente a `/mesa/:roomId` **sin** cerrar el socket (`useLiveGameRoom`).
- **Perfil, tutorial y anotador:** `/perfil` con estadísticas e historial reales de PostgreSQL (`/v1/me`, `/v1/me/stats`, `/v1/me/matches`), edición de apodo/presentación, preferencias de sonido/animaciones/contraste/tipografía, sesiones activas, exportación JSON y eliminación de cuenta; `/aprender` con reglas, jerarquía de las 40 cartas, señas oficiales y tutorial guiado; `/anotador` 100% offline con fósforos de a 5 (Malas/Buenas), historial y persistencia local; router con `React.lazy` por ruta.
- **E2E multi-cliente real y cobertura de regresión:**
  - Stack E2E real (`apps/api/scripts/e2e-stack.ts`) que levanta `createAdaptiveTestDatabase` + `createGameServer` (`:3002`) + `createApiApp` (`:3001`) con `HttpGameRoomProvisioner`, `InMemoryMatchLifecycleConsumer` y límites de rate alto para loopback; Playwright (`apps/web/playwright.config.ts`) lo arranca junto a `vite preview :4173` (`localhost` para cookies `Domain=localhost` y Service Worker en contexto seguro).
  - `apps/web/e2e/m5b-multiclient.spec.ts` (2/2 en verde): **Desktop `1280x800`** invitado -> crear mesa privada a 15 -> unirse por código -> ready-check -> primera carta -> **corte de red y reconexión** (`game.rejoin`, ticket efímero nuevo) -> partida completa -> modal de resultado -> **revancha en la misma sala** -> `/perfil` con estadísticas reales; **Mobile `360x800`** flujo completo con drawer de cantos, revancha y **`/anotador` recargado 100% sin red** vía Service Worker.
  - Correcciones de producto detectadas por los E2E: el estado `offline` del navegador ahora corta/reanuda el socket de mesa (`useLiveGameRoom`) mostrando el banner de reconexión; la revancha conserva la sala en `game-server` (`match-persistence.service.ts` solo destruye la sala en `reason === 'ABANDON'`) y reactiva los asientos persistidos al iniciar el segundo `match.started`; el badge de puntaje del `/anotador` ya no desborda en `360px`.
  - Scripts `test:e2e` y `screenshots:m5b` en `apps/web/package.json` y generador `apps/web/scripts/capture-m5b-screenshots.mjs` que siembra una partida real y una mesa pública para capturar **14 screenshots** (`360px` y `1200px` de Home, Lobby, Sala de espera, Perfil, Aprender, Anotador y Login) en `docs/screenshots/`.

### Métricas

- Entrada de producción `dist/assets/index-DILv7qVp.js`: **`330.54 KB`** (`101.09 KB` gzip) — dentro del presupuesto `< 200 KB` gzip; suma de entrada + 11 chunks lazy: `146.64 KB` gzip; CSS `4.66 KB` gzip.
- `pnpm lint`, `pnpm typecheck`, `pnpm test` (12 tareas, 38 tests API + 11 tests web) y `pnpm build` (7 tareas) en verde; E2E Playwright `2/2` (Desktop + Mobile) en ~20 s.

---

## [0.6.0-m5a] — 2026-11-13 (Ajustes Pre-M5 y Sub-etapa M5a — Sistema de Diseño `@truco/ui`, Baraja Española SVG y Mesa Responsive en `@truco/web`)

### Agregado

- **Ajustes Pre-M5 (Ítems 1–4):**
  - Inclusión idempotente de `ar-corto-15-flor-v1` en `apps/api/src/db/seed-dev.ts` manteniendo intacto `INITIAL_RULESETS` (3 elementos) en `@truco/engine` (`73dbfed`).
  - Cola de fallos permanentes (DLQ `truco-match-lifecycle-dlq`) en `BullMqMatchLifecycleConsumer` tras agotar reintentos de BullMQ, con test real de agotamiento de reintentos y preservación del payload (`255d018`).
  - Cableado productivo completo de `apps/game-server/src/main.ts` con `RedisGameStore`, `BullMqMatchLifecyclePublisher`, `parseGameServerEnv`, `allowAdHocRooms: false` y apagado limpio `SIGINT`/`SIGTERM` (`1b6c956`).
  - Orquestador unificado `pnpm dev:all` (`scripts/dev-all.mjs` con `--dry-run`) y documentación completa de flujo local en `README.md` (`1dcdcb6`).
- **Sistema de diseño `@truco/ui` y baraja española SVG original (`M5a-1`, `fc347e1`):**
  - Tokens semánticos "Paño Criollo Contemporáneo" (`#0F3D2E`, `#09281E`, `#14201B`, `#1B2B24`, `#F6F0E2`, `#18221D`, `#E0B84C`, `#6FB1E0`, `#D6523F`/`#FF8F7E`, `#4CB782`), tipografías `Fraunces` + `Inter` (`tabular-nums`), contraste verificado **WCAG 2.1 AA** y soporte `prefers-reduced-motion`.
  - Baraja española original de **40 cartas SVG vectoriales** (`Oros`, `Copas`, `Espadas`, `Bastos` `1–7, 10–12`) + dorso geométrico ornamental criollo, sin dependencias externas ni marcas registradas.
  - 12 componentes accesibles con áreas táctiles `>= 44x44 px`, navegación por teclado y atributos ARIA: `Avatar`, `Badge`, `Card`, `Hand`, `ScoreBoard` (fósforos de a 5 en _Malas/Buenas_), `CallButton`, `PlayerSeat`, `Table`, `QuickChat`, `Toast`, `Modal` y `RankRow`.
- **Mesa de juego responsive y conexión autoritativa en `apps/web` (`M5a-2`):**
  - Proyector puro `GameTableView` sobre `PlayerView` (`viewFor`), `CallTray` (bottom-sheet en móvil / panel lateral en escritorio renderizando **estrictamente** `legalActions` informadas por el servidor para _Envido_, _Truco_, _Flor_, respuestas y las 10 _señas_ de 2v2) y `MatchResultModal` (anotador final, verificación SHA-256 commit-reveal y revancha vía `table.ready`).
  - Hook autoritativo `useLiveGameRoom` sobre Socket.IO (`'envelope'`) con emisión de un `ws-ticket` nuevo single-use en el handshake inicial **y** en cada reconexión, reconexión automática vía `game.rejoin` (`{ roomId, sessionId, lastSeq }`), temporizador de turno, burbujas de cantos/frases y banner de gracia por desconexión rival.
  - Ruta `/dev/mesa` (`MODO DESARROLLO`) con `React.lazy` bajo `import.meta.env.DEV` contra bots determinísticos de `@truco/engine` (`1v1`/`2v2`, `15`/`30 con Flor` y escenas de inspección), verificada por test automatizado como **excluida** del bundle productivo (`109.37 KB` gzip `< 200 KB`).
  - Generador automatizado Playwright (`pnpm --filter @truco/web run screenshots:m5a`) y las **12 capturas reales** en `docs/screenshots/` para `360px`, `768px` y `1200px` (_mitad de mano_, _bandeja de cantos_, _resultado_ y _reconexión_).

---

## [0.5.0-m4] — 2026-11-13 (Ajustes Pre-M4 y Módulo M4 — Lobby, Mesas, Matchmaking y Persistencia de Partidas)

### Agregado

- **Ajustes Pre-M4 (Ítems 1–6):**
  - Verificación de M3 en GitHub Actions CI contra PostgreSQL 16 y Redis 7 reales, corrigiendo el aislamiento de tests sobre bases efímeras PostgreSQL (`4087eb1`).
  - Puerto `RateLimitStore` (`InMemoryRateLimitStore` + `RedisRateLimitStore` con scripts Lua) y suite contractual compartida; cambio del bloqueo progresivo de login a `(cuenta + IP)` más umbral de Captcha por cuenta para evitar denegación de servicio sobre cuentas de terceros (`ADR-015`).
  - Tickets WebSocket estrictamente **single-use** mediante identificador `jti` persistido con TTL en `RateLimitStore`/`GameStore` (`f4bc23c`).
  - Eliminación de rutas redundantes `PATCH/DELETE/export` bajo `/v1/users/:id`, conservando exclusivamente `/v1/me*` para mutaciones/exportación propias, y documentación del requisito de mismo _registrable site_ para cookies `SameSite=Lax` (`ADR-016`).
- **Contrato formal `apps/api <-> apps/game-server` sin escritura directa a PostgreSQL (`ADR-017`):**
  - Aprovisionamiento síncrono firmado con HMAC-SHA256 (`POST /internal/rooms` y `DELETE /internal/rooms/:id`) con variante adicional `AR_CORTO_15_FLOR_V1` (`ar-corto-15-flor-v1`) y bloqueo de salas ad-hoc (`allowAdHocRooms = false`).
  - Publicación asíncrona de `match.started`, `table.seatVacated` y `match.completed` desde `apps/game-server` vía BullMQ/Redis (`BullMqMatchLifecyclePublisher` + `InMemoryMatchLifecycleBus`), consumidos en `apps/api` (`MatchPersistenceService`) para persistir `matches`, `match_players` y `match_events` en una sola transacción SQL idempotente.
- **Lobby REST (`/v1/tables/*`), namespace WS `/lobby` y códigos/invitaciones:**
  - Migración SQL Drizzle `0001_rare_havok.sql` (`table_seats` con índice único parcial `WHERE is_active = true` garantizando máximo 1 mesa activa por cuenta + columnas `ruleset_code`, `target_score`, `flor_enabled`, `turn_timeout_ms`, `expires_at`, `closed_reason` en `tables`).
  - Endpoints `GET /v1/tables` (filtros por modo, puntos, flor, ruleset y estado), `POST /v1/tables`, `GET /v1/tables/:id`, `POST /v1/tables/:id/join` (`SELECT ... FOR UPDATE`), `POST /v1/tables/join-by-code` (doble rate limit por IP y cuenta sobre códigos de 6 caracteres `JOIN_CODE_ALPHABET` + tokens de invitación HMAC con expiración), `POST /v1/tables/:id/invite`, `POST /v1/tables/:id/leave` (transferencia determinista de propiedad o cierre) y `DELETE /v1/tables/:id` (solo dueño antes de iniciar), con expiración por TTL y limpieza de mesas abandonadas.
  - Namespace Socket.IO aislado `/lobby` autenticado y validado con `PublicLobbyTableSummarySchema` (`.strict()`), probado con cero filtraciones de mesas privadas o datos privados de jugadores.
- **Matchmaking simple (`1v1` y `2v2`):** puerto `MatchmakingStore` (`InMemoryMatchmakingStore` + `RedisMatchmakingStore` en Lua + tests de contrato), endpoints `POST/GET/DELETE /v1/matchmaking/queue` con timeout configurable, cancelación segura y notificación push privada `matchmaking.matched`.
- **Suite E2E distribuida real y documentación:** test E2E levantando `apps/api` real + `apps/game-server` real jugando una partida completa tras unirse por código y verificando persistencia en PostgreSQL (`matches`, `match_players`, `match_events`), actualización de OpenAPI 3.1 (`0.4.0`), `docs/API.md`, `docs/EVENTS.md`, `docs/THREAT_MODEL.md` y `docs/STATE.md`.

---

## [0.4.0-m3] — 2026-11-13 (Pre-M3 y Módulo M3 — Autenticación, Sesiones y Usuarios en `@truco/api`)

### Agregado

- **Ajustes Pre-M3:** PR #1 abierto hacia `main` (`M0 + M1 + M2`) con GitHub Actions CI en verde sobre `arena/*` contra PostgreSQL 16 y Redis 7 reales (`RedisGameStore`), aclaración de alcance de commit-reveal en `docs/THREAT_MODEL.md`, y protección anti-bloqueo `maxConsecutiveTimeoutsBeforeAbandon = 3` en `@truco/engine` documentada en `docs/RULES.md`.
- **Esquema relacional Drizzle ORM y motor dual PGlite / PostgreSQL 16:** 12 tablas con `UUIDv7` (`users`, `profiles`, `sessions`, `auth_tokens`, `rulesets`, `tables`, `matches`, `match_players`, `match_events`, `reports`, `sanctions`, `audit_logs`), migraciones SQL generadas en `apps/api/drizzle/` y adaptador `createAdaptiveTestDatabase` que ejecuta las mismas migraciones sobre PGlite en local y PostgreSQL 16 aislado por esquema en CI (`ADR-013`).
- **Autenticación y seguridad de sesiones (`AuthModule`):** cuentas invitadas efímeras y promoción in-place (`POST /v1/auth/promote-guest`) conservando `user.id`/progreso, registro/login con Argon2id constante en tiempo, cookies `HttpOnly; Secure; SameSite=Lax`, rotación de refresh tokens con revocación completa de familia ante reúso (`REUSE_DETECTED`), bloqueo progresivo por fuerza bruta (`60s -> 300s -> 900s -> 3600s`), respuestas anti-enumeración, gestión/revocación de sesiones por dispositivo, Google OAuth, verificación de email, recuperación de clave, rate limiting por IP y por cuenta, y `POST /v1/auth/ws-ticket` probado en vivo contra `apps/game-server` (`ADR-014`).
- **Usuarios, autorización por recurso y privacidad (`UsersModule`):** `/v1/me` y `/v1/users/:id` con verificación estricta de titularidad (`403 FORBIDDEN`), perfiles públicos sin PII, estadísticas, historial paginado por cursor, exportación portátil JSON (`GET /v1/me/export`) y eliminación/anonimización de cuenta (`DELETE /v1/me`).
- **Especificación OpenAPI 3.1 y documentación:** `GET /v1/openapi.json` en paridad exacta con `docs/openapi.v1.json`, `docs/API.md`, `docs/ISSUES.md` y registro de proveedores simulados (`STATE-10`, `STATE-11`, `STATE-12`) en `docs/STATE.md`.

---

## [0.3.0-m2] — 2026-11-13 (Ajustes Pre-M2 y Módulo M2 — Game Server Autoritativo `@truco/game-server`)

### Agregado

- **Ajustes pre-M2 en `@truco/engine`:** política parametrizable `responderSelectionMode` en `RuleSet` (`NEXT_IN_TURN` por defecto en 2v2/N-seat, `PIE_OF_TEAM` y `ANY_TEAM_MEMBER`), elevación de cobertura de ramas (`% Branches`) a **100 %** en `src/view.ts` y `src/handlers/*`, documentación en `docs/RULES.md` y registro de mejora pendiente de IA para M6 en `docs/BACKLOG.md` (`BL-010`).
- **Contratos WebSocket y seguridad en `@truco/shared`:** esquemas Zod discriminados para los 10 mensajes cliente→servidor y todos los eventos servidor→cliente, catálogo de frases rápidas rioplatenses (`QUICK_CHAT_PHRASES`) y ticket de autenticación de handshake firmado HMAC-SHA256 (`signWsAuthTicket` / `verifyWsAuthTicket`).
- **Puerto de persistencia `GameStore`:** interfaz explícita con implementaciones `InMemoryGameStore` y `RedisGameStore` (`ioredis`, scripts Lua para lease single-writer y pipeline atómico `MULTI/EXEC`), verificadas con suite contractual compartida (`game-store.contract.spec.ts`) y documentadas en `docs/ISSUES.md`.
- **Seguridad de mazo y rate limiting en `@truco/game-server`:** commit-reveal CSPRNG (`SHA-256`), `Rng` determinista en modo contador `HMAC-SHA256`, cifrado autenticado en reposo **AES-256-GCM** (`SEED_ENCRYPTION_KEY`) y limitador deslizante `WsConnectionRateLimiter` por conexión y categoría (`action`, `chat`, `table`).
- **Salas single-writer y resiliencia (`RoomActor` + `RoomManager`):** ready-check, temporizador de turno con aviso previo (`isWarning: true`) y `SYSTEM_TIMEOUT`, desconexión con gracia de 45 s (`SYSTEM_ABANDON`), reconexión por `sessionId` y `lastSeq` (replay filtrado por audiencia o `game.resync` vía `viewFor`), bloqueo de una sala activa por usuario (`CONFLICT`) y recuperación automática desde `GameStore` tras caída del proceso (`simulateCrash`).
- **Suite de integración Socket.IO (1v1 y 2v2) y documentación:** verificación recursiva mensaje por mensaje de **cero fugas de cartas o señas rivales** en partidas completas de 2 y 4 clientes, `docs/EVENTS.md` completo y ADRs **ADR-011** y **ADR-012** en `docs/DECISIONS.md`.

---

## [0.2.0-m1] — 2026-11-13 (Módulo M1 — Motor Puro `@truco/engine`)

### Agregado

- Baraja española de 40 cartas, jerarquía completa de 14 niveles del Truco, mezclado Fisher-Yates determinístico con `Rng` inyectado y reparto antihorario para $N$ asientos.
- Cálculo exacto de Envido y Flor verificado exhaustivamente sobre las $\binom{40}{3} = 9.880$ manos posibles, y desempate posicional por cercanía a `manoSeat` (`seatHandOrder`).
- Reglas parametrizadas inmutables (`RuleSet`): `AR_STANDARD_V1` (`ar-standard-v1`), `AR_SIN_FLOR_V1` (`ar-sin-flor-v1`) y `AR_CORTO_15_V1` (`ar-corto-15-v1`), validación estricta `validateRuleSet`, variantes `createRuleSetVariant` y catálogo oficial de 10 señas (`signals.json`).
- Máquinas de estado puras de Envido (`ENVIDO`, `REAL_ENVIDO`, `FALTA_ENVIDO`), Flor (`FLOR`, `CON_FLOR_QUIERO`, `CONTRAFLOR`, `CONTRAFLOR_AL_RESTO`, `ACHICO`), Truco (`TRUCO`, `RETRUCO`, `VALE_CUATRO`), _"el envido está primero"_ y _Mano de Once_.
- Motor completo `createGame`, `createGameWithHands`, `legalActions` y `applyAction` nativo para $N$ asientos (1v1, 2v2, 3v3+), con tabla completa de pardas, abandono parcial/total al mazo, señas por equipo y acciones de sistema (`SYSTEM_TIMEOUT`, `SYSTEM_ABANDON`).
- Proyección segura `viewFor(state, seat)` y `projectEventsForSeat` probadas con `fast-check` contra fugas de cartas ajenas o señas rivales, más formateador narrativo `formatMatchLog`.
- IA heurística sin trampa `chooseBotAction(view: PlayerView)` y simulador masivo `simulateMatch` / `simulateBatch` (miles de partidas verificadas sin loops ni deadlocks, cobertura `97.93%`).
- Especificación exhaustiva en `docs/RULES.md` y registro de diseño **ADR-010** en `docs/DECISIONS.md`.

---

## [0.1.0-m0] — 2026-11-13 (Módulo M0 — Inicialización del Monorepo y Fundación)

### Agregado

- Especificación maestra íntegra en `docs/MASTER_PROMPT.md` y guía operativa en `CLAUDE.md`.
- Documentación viva inicial: `docs/STATE.md`, `docs/DECISIONS.md` (ADR-001 a ADR-009), `docs/BACKLOG.md`, `docs/ISSUES.md`, `docs/RULES.md`, `docs/API.md`, `docs/EVENTS.md`, `docs/THREAT_MODEL.md`, `docs/PERF.md` y `docs/RUNBOOKS.md`.
- Monorepo con `pnpm` workspaces y `Turborepo` (`turbo.json`).
- Paquete `@truco/config` con configuraciones compartidas de TypeScript `strict`, ESLint 9 y Prettier.
- Paquete `@truco/shared` con validación Zod de variables de entorno, constantes parametrizadas (`APP_NAME`), formato de error estándar HTTP y envelope WebSocket.
- Paquete `@truco/ui` con tokens de diseño accesibles ("mesa de bar contemporánea") y verificación de contraste WCAG AA.
- Esqueletos tipados y testeados para `@truco/engine`, `@truco/api` (NestJS + Fastify con `/v1/health` y `/v1/ready`), `@truco/game-server` (Socket.IO + validación de envelope), `@truco/web` (React 18 + Vite + Tailwind + PWA) y `@truco/admin` (React 18 + Vite + Tailwind).
- Infraestructura de contenedores: `docker-compose.yml` (PostgreSQL 16 + Redis 7 con healthchecks), Dockerfiles multi-stage en `infra/docker/` y `.env.example` completo.
- Pipeline CI en `.github/workflows/ci.yml` con caché de pnpm/Turbo, servicios Postgres 16 y Redis 7, lint, typecheck, tests, build y auditoría de dependencias.
- Hooks de calidad Git (`husky`, `lint-staged`, `commitlint`) y test de invariantes de repositorio (prohibición de `TODO` sin código `STATE-xx` y validación de `docker-compose.yml`).
