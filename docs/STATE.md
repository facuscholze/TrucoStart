# Estado del Proyecto ("Mesa de Truco")

- **Última actualización:** 2026-11-26
- **Truco de 6 (M10b, entrega 1):** se suma el modo `3v3` de punta a punta —motor con tres equipos, mesas de seis asientos, emparejamiento casual de 6, UI y E2E con seis WebSocket— como modo **social**: sin ranking, sin torneos y sin ligas (ADR-033), con las estadísticas del perfil registrando el modo. Detalle en el apartado M10b al final del documento.
- **Tanda de pulido UX (2026-11-26):** sobre la base M0–M9c se implementaron las mejoras 1, 2, 3, 6, 7 y 9 de `docs/UX_AUDIT_M0-M9C.md` (acción principal móvil y práctica diferida por umbral, señal de continuidad en la barra inferior, encabezado de escritorio en una sola fila, notificaciones y metadatos del ranking legibles en 360 px, y revisión de casos admin con contexto fijo e identificadores legibles). Las mejoras 5 y 8 quedaron diferidas con criterio de medición con jugadores reales en `docs/BACKLOG.md`. Cierre medido con `pnpm --filter @truco/web measure:ux` (CLS por ruta y ancho, filas de encabezado, pista de la barra), axe WCAG 2.2 A/AA sin hallazgos y auditoría responsive sin overflow. Detalle en ADR-028 y `docs/CHANGELOG.md`. **Etapa 3 no iniciada.**
- **Etapa activa:** Etapa 3 — Competitividad, módulo **M10a (torneos)**. La Etapa 2 quedó cerrada y el detalle histórico de M9a/M9b/M9c sigue al final del documento.
- **Módulo actual:** M9c implementado en esta rama. Los CI anotados en los apartados M9a/M9b/M9c corresponden a sus tandas históricas y no certifican el conjunto de commits de esta auditoría; para el cierre, consultar en el reporte el CI del SHA final empujado. El gate de tests falla si falta PostgreSQL o Redis y la ruta DB no permite fallback a PGlite. M8a–M8d siguen cerrados en código con dependencias de infraestructura real pendientes. El detalle de M9a/M9b/M9c se registra al final de este documento. _(M8b: índices, caché de lobby, límites por usuario/IP, workflow `perf.yml`, benchmarks en sandbox y `docs/PERF.md`.)_

---

## Estado de módulos — Etapa 1 (MVP)

| Módulo  | Alcance                                                                                                                   | Hito | Estado                                         | Notas de verificación                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------- | ---- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **M0**  | Monorepo, tooling, CI, `docker-compose` (Postgres 16, Redis 7), `docs/`, `CLAUDE.md`, ADRs 001–009                        | ⏸    | **Verificado**                                 | `pnpm install`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` en verde; `docker-compose.yml` validado por test estructural (ver `ISSUES.md` sobre demonio Docker en sandbox).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **M1**  | `packages/truco-engine` completo (`RuleSet`s, `viewFor`, IA heurística, cobertura >= 95%, `docs/RULES.md`)                | ⏸    | **Verificado**                                 | `responderSelectionMode` configurable (`NEXT_IN_TURN` por defecto en 2v2/N-seat), `maxConsecutiveTimeoutsBeforeAbandon = 3`, **100% ramas** en `view.ts` y `handlers/*` (**99.64% líneas** global) y `docs/RULES.md` actualizado.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **M2**  | `apps/game-server`: salas, flujo de partida, temporizador, reconexión, Redis, commit-reveal, `docs/EVENTS.md`             | ⏸    | **Verificado**                                 | PR #1 en verde en GitHub Actions (`RedisGameStore` contra Redis 7 real + Postgres 16), `RoomActor` single-writer, timers, reconexión `lastSeq`/`game.resync`, commit-reveal + AES-256-GCM y cero fugas en 1v1/2v2.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **M3**  | Auth y usuarios en `apps/api` + Drizzle ORM (invitado, Argon2id, sesiones rotativas, Google OAuth, recuperación, OpenAPI) | ⏸    | **Verificado**                                 | Verificado en CI contra PostgreSQL 16 + Redis 7 reales (`4087eb1`), `RateLimitStore` (`InMemory` + `Redis`), lockout `(cuenta + IP)` + Captcha (`ADR-015`), `ws-ticket` single-use (`jti`), rutas propias exclusivas `/v1/me` y `SameSite=Lax` (`ADR-016`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **M4**  | Lobby y mesas (REST + `/lobby` WS), códigos de 6 caracteres sin ambigüedad, matchmaking (`1v1`/`2v2`), persistencia SQL   | —    | **Verificado**                                 | CI en verde (`43911636535`), Pre-M5 completado (`73dbfed`..`1dcdcb6`: seed idempotente `ar-corto-15-flor-v1`, DLQ BullMQ, `main.ts` completo en `apps/game-server`, y `pnpm dev:all` documentado en `README.md`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **M5a** | `packages/ui` (design system + baraja española SVG propia) + mesa responsive en `apps/web` (`/mesa/:roomId`, `/dev/mesa`) | ⏸    | **Completado**                                 | Tokens WCAG AA, 40 cartas SVG originales + dorso, 12 componentes accesibles (`>=44px`), mesa WS autoritativa (`ws-ticket` single-use por conexión + `game.rejoin`), `/dev/mesa` excluida en prod (`109.4 KB` gzip < `200 KB`) y 12 capturas en `docs/screenshots/`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **M5b** | Pantallas restantes de `apps/web`: Lobby en vivo, Auth/Perfil, `/aprender`, `/anotador`, PWA offline y E2E Playwright     | ⏸    | **Completado**                                 | `es-AR` centralizado, `AppShell` responsive (4/5/6 cols), onboarding, Auth (login/registro/promoción invitado/recuperación), Home, Lobby `/lobby` WS, Sala de espera `/sala/:tableId`, Perfil con estadísticas e historial reales, `/aprender`, `/anotador` offline y PWA instalable; E2E Playwright multi-cliente 2/2 en verde (Desktop `1280x800` + Mobile `360x800`), 20 capturas en `docs/screenshots/` y cobertura DOM de registro, recuperación de clave y ajustes (sonido/animaciones, sesiones y dispositivos, exportar y eliminar cuenta). Entrada `101.09 KB` gzip (< `200 KB`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **M6**  | Partida contra IA, entrenamiento y tutorial interactivo                                                                   | —    | **Completado**                                 | **IA (BL-010):** fácil/medio/difícil con parámetros explícitos (`bot/difficulty.ts` + `bot/knowledge.ts`), Monte Carlo de mano desde `PlayerView`, reglas obligatorias en `tests/bot-m6.spec.ts` y benchmark de 2.000 partidas/enfrentamiento con IC 95% en `docs/PERF.md` (**difícil 62,9% vs bot M1**, IC `[60,8%, 65,0%]`, umbral > 60% cumplido). **Bots como asientos:** `room-actor` decide desde `PlayerView` con demora humana configurable (600–1800 ms) y asiento `isBot` visible en la mesa. **Práctica:** panel "Jugar contra la máquina" (1v1 / 2v2 con compañero bot, dificultad y puntos) en Home y Lobby; mesas `PRIVATE` + `tables.is_practice` y sin broadcast público. **Entrenamiento:** pista server-side solo en práctica con explicación rioplatense (rechazada fuera de práctica). **Tutorial:** 6 lecciones con repartos fijos, corrección amable, salteo y progreso persistido en la cuenta (`GET/PUT /v1/me/tutorial`). **Bots de reemplazo** detrás de flag (`replaceDisconnectedWithBot`, default `off`). Verificado con `practice-bots.spec.ts` (5/5), `m6-practice-and-tutorial.spec.ts` (2/2), `m6-practice-stats.spec.ts` (2/2), `apps/web/tests/tutorial-flow.spec.ts` (3/3) y `apps/web/e2e/m6-practice.spec.ts` (2/2: 1v1 completa + 2v2 en 360 px); log de decisiones en `docs/BOT_DECISION_LOG.md` y capturas `m6-*.png` 360/1200. |
| **M7**  | Moderación (reportes, sanciones) y `apps/admin` mínimo con RBAC, 2FA y replay auditable                                   | ⏸    | **Completado**                                 | Reportes del jugador con motivo, `matchId`/log y rate limit; sanciones (advertencia, silencio, suspensión, bloqueo) aplicadas en API **y** game-server; `apps/admin` separado con 2FA TOTP obligatorio, códigos de recuperación de un solo uso, RBAC verificado por endpoint, sesiones separadas de 30 min, replay desde `match_events` auditado y `audit_logs` inmutable por trigger. 3 suites nuevas: `admin.spec.ts` (7/7), `reports.spec.ts` (5/5), `internal-moderation.spec.ts` (4/4) + `moderation-enforcement.spec.ts` (4/4) + `audit-immutability.spec.ts` (3/3) + `apps/admin/tests/admin.spec.tsx` (11/11).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **M8**  | Observabilidad, endurecimiento de seguridad, carga k6 (100 y 1.000), staging, `PERF.md`, `THREAT_MODEL.md`, `RUNBOOKS.md` | ⏸    | **Cerrado en código, pendiente de infra real** | M8a/M8b/M8c/M8d cerrados y en verde en CI. Criterios de salida en «M8 — criterios de salida del MVP»: reglas y seguridad verificadas; p95 y 100 partidas parcialmente verificadas (sandbox); despliegue, backup real y smoke contra el entorno pendientes de infraestructura.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

---

## Simulado / Pendiente (Registro obligatorio de `TODO(STATE-xx)`)

Todo elemento provisorio o pendiente de módulos posteriores está registrado aquí y referenciado explícitamente en el código con `// TODO(STATE-xx)`:

| ID             | Ubicación principal                                                            | Descripción                                                                                                                | Módulo objetivo      |
| -------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `STATE-08`     | `infra/`, `apps/*`, `docs/PERF.md`, `docs/THREAT_MODEL.md`, `docs/RUNBOOKS.md` | OpenTelemetry, Sentry, `/v1/metrics` Prometheus, pruebas de carga k6 (100/1.000 usuarios) y runbooks operativos.           | **M8**               |
| `STATE-09`     | `docs/THREAT_MODEL.md`                                                         | Revisión legal formal de tratamiento, retención y supresión de datos personales bajo Ley 25.326 (República Argentina).     | **Pre-Prod / Legal** |
| ~~`STATE-10`~~ | `apps/api/src/modules/auth/providers/email.provider.ts`                        | `ConsoleEmailProvider` simulado en dev/test; adaptador productivo (`Resend` / `SMTP`) pendiente de credenciales reales.    | **Pre-Prod / Infra** |
| ~~`STATE-11`~~ | `apps/api/src/modules/auth/providers/google-oauth.verifier.ts`                 | `SimulatedGoogleOAuthVerifier` simulado en dev/test; verificación JWKS contra Google Identity pendiente de Client ID real. | **Pre-Prod / Infra** |
| ~~`STATE-12`~~ | `apps/api/src/modules/auth/providers/captcha.verifier.ts`                      | `SimulatedCaptchaVerifier` simulado en dev/test; verificación HTTP contra Cloudflare Turnstile pendiente de claves reales. | **Pre-Prod / Infra** |

> **Nota sobre adaptadores locales en tests sin Docker (`ISS-001`):** `RateLimitStore`, `MatchmakingStore`, `GameStore` y el bus `MatchLifecyclePublisher`/`MatchLifecycleConsumer` poseen implementaciones reales en Redis 7 / BullMQ ejecutadas automáticamente en GitHub Actions CI (`REDIS_URL` + `DATABASE_URL`) e implementaciones en memoria equivalentes verificadas por suites contractuales para pruebas locales en el sandbox sin Docker.

---

## Ítems Resueltos / Cerrados

| ID          | Resolución                                                                                                                                                                                                                                                                                                                                                                                                | Módulo cerrado |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `STATE-01`  | Motor puro `@truco/engine` completo con `RuleSet`s, `viewFor`, `projectEventsForSeat`, IA heurística y cobertura >= 95%.                                                                                                                                                                                                                                                                                  | **M1**         |
| `STATE-02`  | `apps/game-server` autoritativo con `GameStore` (`InMemory` + `Redis`), `RoomActor` single-writer, timers, reconexión, commit-reveal + AES-256-GCM y `docs/EVENTS.md`.                                                                                                                                                                                                                                    | **M2**         |
| `STATE-03`  | `apps/api` Auth y Usuarios endurecidos con `RateLimitStore`, lockout `(cuenta + IP)` + Captcha (`ADR-015`), `ws-ticket` single-use (`jti`), `/v1/me` exclusivo y OpenAPI 3.1 (`ADR-016`).                                                                                                                                                                                                                 | **M3**         |
| `STATE-04`  | Lobby REST (`/v1/tables/*`), namespace WS aislado `/lobby` sin fugas, códigos de 6 chars + invitaciones HMAC, matchmaking `1v1`/`2v2` y persistencia transaccional de partidas (`ADR-017`).                                                                                                                                                                                                               | **M4**         |
| `STATE-05a` | Sistema de diseño `@truco/ui` con baraja española SVG original (40 cartas + dorso) y mesa en vivo responsive en `@truco/web` (`/mesa/:roomId`, `/dev/mesa` solo dev y capturas 360/768/1200).                                                                                                                                                                                                             | **M5a**        |
| `STATE-05b` | Pantallas completas de Lobby público/privado en vivo (`/lobby` WS), Auth/Perfil con datos reales, `/aprender`, `/anotador` offline, PWA instalable y suite E2E Playwright multi-cliente (Desktop + Mobile) con capturas 360/1200.                                                                                                                                                                         | **M5b**        |
| `PRE-M6-1`  | Revisión de registro, recuperación de contraseña y ajustes (sesiones y dispositivos, exportar/eliminar cuenta, sonido, animaciones): implementados en M5b, cubiertos por `apps/web/tests/pre-m6-auth-and-settings.spec.tsx` y capturas 360/1200 (`203d265`).                                                                                                                                              | **Pre-M6**     |
| `PRE-M6-2`  | Salas inactivas destruidas a los 10 min (`IDLE_ROOM_TTL_MS`) con barrido cada 60 s (`IDLE_ROOM_SWEEP_MS`), evento `room.expired` y tabla sincronizada a `CLOSED`/`IDLE_TIMEOUT` (`a4ef32f`).                                                                                                                                                                                                              | **Pre-M6**     |
| `STATE-06`  | Partida contra IA con 3 dificultades (difícil 62,9% vs bot M1, IC 95%), bots como asientos del `game-server` (solo `PlayerView`), modo práctica 1v1/2v2, pista de entrenamiento exclusiva de práctica, tutorial interactivo con 6 lecciones y progreso en la cuenta, y bots de reemplazo detrás de flag (default off).                                                                                    | **M6**         |
| `PRE-M6-3`  | E2E reproducible: semilla de reparto fija en el stack de pruebas (`E2E_DEAL_SEED_HEX`), cartas y compromiso commit-reveal deterministas (`5f57b2a`).                                                                                                                                                                                                                                                      |
| `STATE-07`  | Moderación completa: reportes del jugador (`/v1/me/reports`) con motivo obligatorio, `matchId`/log adjuntos, rate limit, duplicados y tope de abiertos; sanciones con motivo + vencimiento aplicadas en API y game-server; `apps/admin` separado con 2FA TOTP obligatorio, RBAC por endpoint, sesiones `truco_admin_access` de 30 min, replay auditado y `audit_logs` inmutable a nivel de base de datos. | **M7**         |

---

## Pre-requisitos de M6 (cerrados)

| #   | Requisito                                                                                                                                | Commit    | Verificación                                                                                                        |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------- |
| 1   | Registro, recuperación de clave y ajustes (sesiones/dispositivos, exportar y eliminar cuenta, sonido, animaciones) completos y testeados | `203d265` | `apps/web/tests/pre-m6-auth-and-settings.spec.tsx` + 20 capturas `docs/screenshots/m5b-*.png`                       |
| 2   | Limpieza de salas inactivas por TTL configurable (10 min) y sincronización de la tabla persistida                                        | `a4ef32f` | `apps/game-server/tests/idle-room-ttl.spec.ts`, `apps/api/src/modules/lobby/tests/room-expired-consistency.spec.ts` |
| 3   | E2E reproducible con semilla de reparto fija                                                                                             | `5f57b2a` | `apps/game-server/tests/deterministic-deal.spec.ts`, `apps/web/e2e/m5b-multiclient.spec.ts`                         |

---

## M6 — verificación por ítem

| Ítem                                    | Implementación                                                                                                                                                                                                      | Verificación                                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| IA de 3 dificultades (BL-010)           | `packages/truco-engine/src/bot/{difficulty,knowledge,index}.ts`                                                                                                                                                     | `tests/bot-m6.spec.ts`, benchmark 2.000 partidas en `docs/PERF.md` (difícil **62,9%**, IC `[60,8–65,0]`) |
| Bots como asientos + demora humana      | `apps/game-server/src/rooms/{bot-seats,room-actor}.ts`                                                                                                                                                              | `tests/practice-bots.spec.ts` (5/5), E2E `m6-practice.spec.ts`                                           |
| Bots solo consumen `PlayerView`         | `bot-seats.resolveBotView` + `chooseBotAction(view)`                                                                                                                                                                | `practice-bots.spec.ts` › "los bots solo consumen `PlayerView`"                                          |
| Práctica 1v1 / 2v2 (Home y Lobby)       | `apps/web/src/features/practice/PracticeSetupPanel.tsx`, `apps/api/src/modules/lobby/lobby.service.ts`                                                                                                              | `m6-practice-and-tutorial.spec.ts` (2/2) + E2E Desktop/Mobile                                            |
| Entrenamiento (pista) solo en práctica  | `apps/game-server/src/rooms/practice-hint.ts`, `GameTableView.tsx` (`practice-hint-button`/`practice-hint-text`)                                                                                                    | `practice-bots.spec.ts` › "responde pistas… solo en mesas de práctica" + E2E                             |
| Tutorial interactivo + progreso         | `packages/shared/src/tutorial/tutorial.schema.ts`, `apps/web/src/features/learn/TutorialScreen.tsx`, `/v1/me/tutorial`                                                                                              | `apps/web/tests/tutorial-flow.spec.ts` (3/3), `m6-practice-and-tutorial.spec.ts`                         |
| Práctica fuera de rankings/estadísticas | M9c persiste el resultado final como `isPractice` para progresión reducida, pero omite rating/actualizaciones competitivas; `users.repository.ts` excluye práctica y bots de estadísticas y práctica del historial. | `m6-practice-stats.spec.ts` (2/2), `progression.service.spec.ts`, `users-authz-and-privacy.spec.ts`      |
| Bots de reemplazo (flag, default off)   | `replaceDisconnectedWithBot` / `botReplacementDifficulty` en `GameServerOptions`                                                                                                                                    | `practice-bots.spec.ts` › "el bot reemplaza al humano que se cae"                                        |
| Capturas 360 / 1200                     | `docs/screenshots/m6-practica-pista-{360,1200}.png`, `docs/screenshots/m6-tutorial-{360,1200}.png`                                                                                                                  | `pnpm --filter @truco/web screenshots:m5b`                                                               |
| Log de decisiones del bot difícil       | `packages/truco-engine/scripts/m6-decision-log.mjs` → `docs/BOT_DECISION_LOG.md`                                                                                                                                    | Reproducible con `node packages/truco-engine/scripts/m6-decision-log.mjs`                                |

---

## Verificación inicial previa a M8b (puntos pedidos por el usuario, confirmados 2026-11-18)

| #   | Punto M7/M8a                                                                                             | Estado                  | Evidencia                                                                                                                                                                                                                                                                                                                                                                                                                |
| --- | -------------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| a   | Datos demo del panel (`VITE_ADMIN_DEMO`) excluidos del build de producción con test                      | **Verificado**          | `apps/admin/scripts/check-prod-bundle.mjs` busca marcadores (`createDemoClient`, `MartaModera`…) en el bundle sin `VITE_ADMIN_DEMO`; ahora también corre como paso de CI (`pnpm --filter @truco/admin check:bundle`) además del test `admin.spec.tsx`.                                                                                                                                                                   |
| b   | TOTP con vectores RFC 6238, rechazo de reutilización y secreto cifrado (AES-256-GCM)                     | **Verificado**          | `apps/api/src/modules/admin/tests/totp.spec.ts` (14 tests): 6 vectores oficiales del RFC 6238, `lastUsedStep` que impide reuso, comparación en tiempo constante (`timingSafeEqual`), cifrado AES-256-GCM con detección de manipulación.                                                                                                                                                                                  |
| c   | Endpoint interno de moderación con HMAC + timestamp + nonce; expulsión inmediata de sockets al sancionar | **Verificado**          | `internal-moderation.controller.ts` usa `verifySignedInternalRequest` (HMAC-SHA256 sobre `method\npath\ntimestamp\nnonce\nbody` + ventana de reloj + nonce único por Redis); `HttpUserEvictionClient` firma de igual forma hacia `POST /internal/users/:userId/evict` que ejecuta `RoomManager.evictUser` → `socket.disconnect(true)`. Tests: `internal-moderation.spec.ts` (5/5) y `moderation-eviction.spec.ts` (3/3). |
| d   | Registro, recuperación de contraseña y ajustes completos                                                 | **Verificado** (M5b/M7) | `apps/api/src/modules/auth/tests/auth.spec.ts` (registro, login, recuperación, lockout); `apps/web/tests/pre-m6-auth-and-settings.spec.tsx` (7/7) cubre registro, recuperación y ajustes (perfil, sesiones/dispositivos, exportar, eliminar cuenta).                                                                                                                                                                     |
| e   | Limpieza de salas por inactividad y semilla fija en E2E                                                  | **Verificado**          | `IDLE_ROOM_TTL_MS` 10 min + `IDLE_ROOM_SWEEP_MS` 60 s (`apps/game-server/tests/idle-room-ttl.spec.ts`); `E2E_DEAL_SEED_HEX` con reparto determinista (`apps/game-server/tests/deterministic-deal.spec.ts`, `apps/web/e2e/m5b-multiclient.spec.ts`).                                                                                                                                                                      |

## Confirmación previa a M7 (5 puntos pedidos)

| #   | Punto                                                        | Estado                                         | Evidencia                                                                                                                                                                                                                                                |
| --- | ------------------------------------------------------------ | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Registro de jugadores                                        | **Implementado y verificado**                  | `POST /v1/auth/register` (Argon2id, alias único, invitado sin email), pantalla `/registro` en `apps/web`; `apps/web/tests/pre-m6-auth-and-settings.spec.tsx`, capturas `m5b-registro-{360,1200}.png`.                                                    |
| 2   | Recuperación de contraseña                                   | **Implementado y verificado** (envío simulado) | `POST /v1/auth/password/forgot` + `/reset` con token de un solo uso y `ConsoleEmailProvider` (`STATE-10`); pantalla `/recuperar`, capturas `m5b-recuperar-{360,1200}.png`. En producción falta el proveedor real de email.                               |
| 3   | Ajustes: sesiones y dispositivos, exportar y eliminar cuenta | **Implementado y verificado**                  | `/v1/me/sessions` (listado y revocación por dispositivo), `/v1/me/export` y `DELETE /v1/me` con anonimización; UI en `/ajustes`; capturas `m5b-ajustes-{360,1200}.png` y tests `pre-m6-auth-and-settings.spec.tsx`.                                      |
| 4   | Limpieza de salas por inactividad                            | **Implementado y verificado**                  | `IDLE_ROOM_TTL_MS` 10 min + barrido `IDLE_ROOM_SWEEP_MS` 60 s, evento `room.expired` y tabla a `CLOSED`/`IDLE_TIMEOUT` (`a4ef32f`); `apps/game-server/tests/idle-room-ttl.spec.ts`, `apps/api/src/modules/lobby/tests/room-expired-consistency.spec.ts`. |
| 5   | Semilla fija en los E2E                                      | **Implementado y verificado**                  | `E2E_DEAL_SEED_HEX` en el stack de pruebas (`5f57b2a`); `apps/game-server/tests/deterministic-deal.spec.ts` y `apps/web/e2e/m5b-multiclient.spec.ts` reproducibles.                                                                                      |

---

## RBAC actual (M7–M9c)

`ADMIN_ROLE_PERMISSIONS` en `packages/shared/src/moderation/moderation.schema.ts` es la **única** fuente de verdad; el servidor la evalúa en cada endpoint con `@RequirePermission` (nunca se confía en la UI). La matriz actual contiene 14 permisos, incluidos revisión competitiva (M9b) y `gamification:configure` (M9c).

| Permiso                  | SOPORTE | MODERADOR | ADMIN |
| ------------------------ | :-----: | :-------: | :---: |
| `dashboard:read`         |   ✅    |    ✅     |  ✅   |
| `users:read`             |   ✅    |    ✅     |  ✅   |
| `reports:read`           |   ✅    |    ✅     |  ✅   |
| `reports:claim`          |   ✅    |    ✅     |  ✅   |
| `audit:read`             |   ✅    |    ✅     |  ✅   |
| `reports:resolve`        |    —    |    ✅     |  ✅   |
| `sanctions:issue`        |    —    |    ✅     |  ✅   |
| `nickname:force_change`  |    —    |    ✅     |  ✅   |
| `matches:replay`         |    —    |    ✅     |  ✅   |
| `competitive:review`     |    —    |    ✅     |  ✅   |
| `users:read_pii`         |    —    |     —     |  ✅   |
| `sanctions:issue_ban`    |    —    |     —     |  ✅   |
| `admins:manage`          |    —    |     —     |  ✅   |
| `gamification:configure` |    —    |     —     |  ✅   |

## M7 — endpoints nuevos

**Jugador** (`apps/api`, cookie de jugador):

| Método | Ruta                | Notas                                                                                                       |
| ------ | ------------------- | ----------------------------------------------------------------------------------------------------------- |
| `POST` | `/v1/me/reports`    | Motivo obligatorio, `matchId` y `eventLogRef` automáticos, dedupe, tope de abiertos y rate limit por cuenta |
| `GET`  | `/v1/me/moderation` | Estado propio (suspendido/bloqueado/silenciado) con motivo y vencimiento                                    |

**Administración** (`apps/api`, cookie `truco_admin_access`, `Path=/v1/admin`, TTL 30 min):

| Método | Ruta                                        | Permiso                                               |
| ------ | ------------------------------------------- | ----------------------------------------------------- |
| `POST` | `/v1/admin/auth/login`                      | público (email + contraseña + TOTP obligatorio)       |
| `POST` | `/v1/admin/auth/logout`                     | sesión admin                                          |
| `GET`  | `/v1/admin/auth/me`                         | sesión admin                                          |
| `GET`  | `/v1/admin/session/permissions`             | sesión admin                                          |
| `GET`  | `/v1/admin/dashboard`                       | `dashboard:read`                                      |
| `GET`  | `/v1/admin/users`                           | `users:read`                                          |
| `GET`  | `/v1/admin/users/:userId?reason=`           | `users:read` (motivo obligatorio, auditado)           |
| `POST` | `/v1/admin/users/:userId/sanctions`         | `sanctions:issue` (`BAN` exige `sanctions:issue_ban`) |
| `POST` | `/v1/admin/users/:userId/nickname-reset`    | `nickname:force_change`                               |
| `GET`  | `/v1/admin/reports`                         | `reports:read`                                        |
| `GET`  | `/v1/admin/reports/:reportId`               | `reports:read`                                        |
| `POST` | `/v1/admin/reports/:reportId/claim`         | `reports:claim` (versión optimista)                   |
| `POST` | `/v1/admin/reports/:reportId/resolve`       | `reports:resolve` (`409 REPORT_VERSION_CONFLICT`)     |
| `GET`  | `/v1/admin/matches/:matchId/replay?reason=` | `matches:replay` (motivo obligatorio, auditado)       |
| `GET`  | `/v1/admin/audit`                           | `audit:read`                                          |

**Interno** (sin cookie, secreto compartido `x-internal-secret`):

| Método | Ruta                              | Consumidor                                                    |
| ------ | --------------------------------- | ------------------------------------------------------------- |
| `GET`  | `/v1/internal/moderation/:userId` | `apps/game-server` (`createHttpModerationLookup`, cache 15 s) |

## M7 — verificación por ítem

| Ítem                                                    | Implementación                                                                                                                       | Verificación                                                                                                                       |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Botón "Reportar" en mesa, resultado y perfil            | `apps/web/src/features/moderation/{ReportButton,ReportDialog}.tsx`; asientos con enlace a `/jugador/:userId` (`PlayerProfileScreen`) | `apps/web/tests/report-flow.spec.tsx` (7/7: motivos, partida adjunta, selección de rival, rate limit, tope de abiertos, resultado) |
| Reportes con `matchId` y referencia al log              | `apps/api/src/modules/moderation/moderation.service.ts` (`ReportEventLogRef`)                                                        | `reports.spec.ts` › "crea un reporte con motivo…"                                                                                  |
| Rate limit + tope de abiertos + dedupe                  | `REPORT_LIMITS` en `@truco/shared`                                                                                                   | `reports.spec.ts` (5/5: 429 al cuarto envío, tope de abiertos, fusión de duplicados)                                               |
| Suspendido/bloqueado no inicia sesión y pierde sesiones | `resolveEffectiveAccountStatus` + revocación en `AdminService`                                                                       | `admin.spec.ts` › "suspende… revoca sesiones" (login `403 FORBIDDEN` con motivo y vencimiento en el mensaje)                       |
| Silenciado sin chat rápido ni emotes                    | Banner de silencio y `QuickChat` deshabilitado en `GameTableView`; `chat.quick`/`game.signal` rechazados                             | `apps/web/tests/report-flow.spec.tsx`, `apps/game-server/tests/moderation-enforcement.spec.ts`                                     |
| Sanciones aplicadas también en el juego                 | `apps/game-server/src/rooms/moderation.ts` + `RoomActor` (`table.join`, `game.rejoin`, `chat.quick`, `game.signal`)                  | `moderation-enforcement.spec.ts` (4/4)                                                                                             |
| 2FA TOTP obligatorio + códigos de recuperación          | `security/totp.ts` (RFC 6238), `bootstrapTwoFactor`, `admin-auth.service.ts`                                                         | `admin.spec.ts` › "exige 2FA"; vector `287082` @ t=59 s                                                                            |
| Alta del primer admin solo por CLI                      | `apps/api/scripts/admin-create.ts` (`pnpm --filter @truco/api admin:create`)                                                         | Comando documentado en `README.md`; ningún endpoint crea administradores                                                           |
| RBAC verificado por endpoint                            | `@RequirePermission` + `AdminAuthGuard`                                                                                              | `admin.spec.ts` › "un moderador no puede banear", "no puede sancionarse a sí mismo"                                                |
| Sesiones de admin separadas y cortas                    | Cookie `truco_admin_access` (`Path=/v1/admin`, `SameSite=Strict`, 30 min)                                                            | `admin.spec.ts` › logout deja 401; `me` devuelve `permissions`                                                                     |
| Concurrencia en reportes                                | `version` optimista en claim/resolve                                                                                                 | `admin.spec.ts` › `409 REPORT_VERSION_CONFLICT`                                                                                    |
| Replay solo de partidas terminadas y auditado           | `admin/replay.ts` (motor) + `audit_logs`                                                                                             | `admin.spec.ts` › replay 409 en curso, 400 sin motivo, `ADMIN_REPLAY_ACCESSED` con actor/motivo                                    |
| `audit_logs` inmutable                                  | Trigger `audit_logs_no_update`/`audit_logs_no_delete` (migración `0003`)                                                             | `apps/api/src/db/tests/audit-immutability.spec.ts` (3/3)                                                                           |
| Datos personales mínimos                                | `maskEmail` + permiso `users:read_pii`                                                                                               | `admin.spec.ts` › máscara por rol (`p***a@truco.ar`)                                                                               |
| El jugador nunca ve datos del panel                     | Rutas `/v1/admin/*` con cookie separada; el perfil público (`/v1/users/:id`) no expone email ni sanciones                            | `admin.spec.ts` › sin cookie admin → 401; `apps/admin/tests/admin.spec.tsx`                                                        |
| UI del panel                                            | `apps/admin/src/{AdminApp.tsx,components/*,lib/api.ts}`                                                                              | `apps/admin/tests/admin.spec.tsx` (11/11: login 2FA, dashboard, filtros, gating por rol, PII, auditoría)                           |

**Capturas M7:** `m7-panel-login-1200.png`, `m7-panel-dashboard-1200.png`, `m7-panel-reportes-1200.png`, `m7-panel-reporte-detalle-1200.png`, `m7-panel-usuarios-1200.png`, `m7-panel-usuario-detalle-1200.png`, `m7-panel-auditoria-1200.png` y `m7-panel-reporte-360.png` (pantalla de reporte a 360 px). Todas en `docs/screenshots/`.

## M7 — qué quedó simulado

| Elemento                                        | Por qué                                                                                 | Dónde                                                                          |
| ----------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Capturas del panel con datos de ejemplo         | No hay backend desplegado en el sandbox para generar meses de actividad                 | `apps/admin/src/lib/demo.ts` (`VITE_ADMIN_DEMO=1`, nunca activo en producción) |
| Notificación al jugador sancionado (email/push) | Depende del proveedor real de email (`STATE-10`)                                        | La sanción sí se aplica y se ve en `/v1/me/moderation`                         |
| Reconstrucción de replay desde `match_events`   | Verifica integridad y resume manos/puntajes; no es un reproductor cuadro a cuadro       | `apps/api/src/modules/admin/replay.ts` (`reconstructed.note`)                  |
| Recuperación de 2FA perdido                     | Sólo códigos de recuperación de un solo uso; no hay reset por soporte (evita backdoors) | `admin-auth.service.ts`                                                        |

---

## Próximos pasos inmediatos

Este recordatorio de M7/M9a quedó superado por las entregas documentadas al final. No describe los próximos pasos actuales; consultar allí el estado vigente de M9a, M9b y M9c.

## M8c — despliegue a staging (cerrado en código; infra real pendiente)

| Ítem                                 | Implementación                                                                                                                                                                                                                                                                      | Verificación                                                                                                                                                                                                                                  |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google ID tokens con `jose`          | `GoogleJwksOAuthVerifier` usa `createRemoteJWKSet` + `jwtVerify` (caché 6 h, cooldown 30 s, refetch ante rotación, `algorithms: ['RS256']`, `issuer`, `audience`, `clockTolerance`). Errores del cliente → 401; JWKS inalcanzable → 502.                                            | `apps/api/src/modules/auth/tests/external-providers.spec.ts` (12 tests, incluye set remoto por defecto).                                                                                                                                      |
| SMTP con `nodemailer`                | `SmtpEmailProvider` con `nodemailer` como dependencia directa tipada; `verify()` en el primer envío vía wrapper perezoso (un SMTP caído no impide arrancar la API).                                                                                                                 | Mismo spec: 3 tests de SMTP (payload, escape HTML, BAD_GATEWAY).                                                                                                                                                                              |
| Caddy perimetral                     | `infra/caddy/Caddyfile`: TLS ACME en 80/443, 4 subdominios, HSTS/COOP, `admin off`, timeouts anti-slowloris. Único servicio con `ports:`; ningún upstream publica puertos.                                                                                                          | `scripts/check-caddyfile.mjs` (estático, en CI) + `caddy validate` con la imagen oficial en CI.                                                                                                                                               |
| Firewall                             | `infra/firewall/docker-user-cloudflare.rules`: 80/443 TCP + 443 UDP sólo desde Cloudflare, resto DROP. `scripts/cloudflare-ufw.sh` regenera rangos en vivo, aplica atómico, persiste y verifica desde afuera.                                                                       | `iptables-restore --test` en CI; `verify <ip>` documentado. **Pendiente:** ejecutarlo contra el VPS real.                                                                                                                                     |
| IP real del cliente                  | Caddy `trusted_proxies static {$TRUSTED_PROXY_CIDRS}` + `trusted_proxies_strict` + `client_ip_headers CF-Connecting-IP` y `header_up X-Forwarded-For {client_ip}` en los 4 upstreams. API/game-server: `TRUSTED_PROXY_CIDRS=172.16.0.0/12`, `TRUSTED_PROXY_HEADER=x-forwarded-for`. | `scripts/verify-client-ip.mjs --caddyfile` (16 comprobaciones), `apps/api/.../client-ip-spoofing.spec.ts` (5), `cidr.spec.ts` (9), `game-server/tests/proxy-trust.spec.ts` (5), `scripts/test-client-ip-spoofing.mjs` contra el proceso real. |
| Parseo de XFF de derecha a izquierda | `resolveClientIp` se detiene en el primer salto no confiable (antes tomaba la primera IP: spoofeable prependeando). Alinea API, game-server, Fastify y Caddy.                                                                                                                       | Tests en `cidr.spec.ts` + `proxy-trust.spec.ts` + spoofing spec.                                                                                                                                                                              |
| Escáner de secretos con señuelos     | `scripts/test-scan-secrets.mjs`: 9 señuelos (uno por regla) y 7 placeholders legítimos que NO debe marcar.                                                                                                                                                                          | `node scripts/test-scan-secrets.mjs` → 18/18 en CI.                                                                                                                                                                                           |
| `docs/DEPLOY.md`                     | «Primer despliegue» en 7 fases, regiones con **São Paulo (`sa-east-1`)** recomendada y Hetzner `fsn1` como respaldo, checklist de 18 ítems propios del usuario, firewall e IP real.                                                                                                 | Documento.                                                                                                                                                                                                                                    |
| RUNBOOKS + ADR                       | `RUNBOOKS.md` §7 (perímetro, firewall, IP falsificable, ACME) y **ADR-022**.                                                                                                                                                                                                        | Documento.                                                                                                                                                                                                                                    |

**Pendiente de infra real (no verificable desde el sandbox):** emitir certificados con un dominio real, aplicar `DOCKER-USER` en el VPS y confirmar que la IP directa rechaza conexiones, y correr el smoke test del compose en GitHub Actions (`docker` no está disponible en el sandbox).

## M8b — rendimiento y carga (cerrado)

| Ítem                                                   | Implementación                                                                                                                                                                 | Verificación                                                                                                      |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Índices SQL críticos                                   | Migración `0005_m8b_performance_indexes.sql`: 10 índices nuevos (lobby, historial, replay, barridos, sanciones, sesiones, tokens, reportes, auditoría).                        | Tests API en verde (24 suites, PGlite ejecuta la migración); workflow `explain` en CI corre EXPLAIN ANALYZE real. |
| Caché de lobby (TTL 1 s) con invalidación por mutación | `LobbyService.lobbyListCache` (clave = JSON de filtros, invalidado en create/join/leave/delete/sweep).                                                                         | Tests `lobby-rules-and-ws-privacy.spec.ts` verificación sin errores.                                              |
| Límites por usuario/IP                                 | `maxConnectionsPerUser` (default 4, `WS_MAX_CONNECTIONS_PER_USER`) y `maxConnectionsPerIp` (default 20, `WS_MAX_CONNECTIONS_PER_IP`) en `game-server`, con conteo en `io.use`. | `tests/server.spec.ts` (conexión 3 rechazada; al liberar se reconecta).                                           |
| Guarda de bundle admin en CI                           | `pnpm --filter @truco/admin check:bundle` se ejecuta en `.github/workflows/ci.yml` después de `pnpm build`.                                                                    | Ya corría como test unitario; CI ahora lo ejecuta como paso separado antes de publicar artefactos.                |
| Workflow k6 manual (workflow_dispatch)                 | `.github/workflows/perf.yml` con escenarios `http-100`, `ws-load` y `explain`; artefactos subidos al finalizar.                                                                | Sintácticamente válido; se correrá desde GitHub Actions al lanzarlo manualmente.                                  |
| Benchmark WS sandbox 25 y 100 salas                    | `perf:actions` (25 salas/50 sockets, p95 0,54 ms) y `perf:load` (100 salas/200 sockets, p95 0,37 ms, 0 fallos).                                                                | Ejecutado en el sandbox y reportado en `docs/PERF.md`.                                                            |
| `docs/PERF.md` completo                                | Objetivos, metodología, resultados medidos (sandbox y próximamente CI/infra), ajustes aplicados, EXPLAIN esperados, cuellos conocidos y pasos de reproducción.                 | Documento actualizado.                                                                                            |

## M8a — observabilidad y endurecimiento (cerrado, verificado en CI)

| Ítem                                                                      | Implementación                                                                                                                                                                                             | Verificación                                                                                     |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Logs estructurados con correlación API↔game-server, sin PII ni cartas     | `packages/shared/src/observability/logging.ts` (`LOG_REDACT_PATHS`, `redactLogPayload`, `redactLogText`); hooks de Fastify en `apps/api/src/bootstrap.ts`; `logger` del game-server con `x-correlation-id` | `observability.spec.ts` (shared), `metrics.spec.ts` (API), `observability.spec.ts` (game-server) |
| Métricas Prometheus en `/metrics` protegido                               | `API_METRIC_DEFINITIONS`/`MetricsRegistry` + `modules/observability/metrics.controller.ts` (Bearer `METRICS_TOKEN`, comparación en tiempo constante, 503 si falta configuración)                           | `metrics.spec.ts` (401/503/200, formato, ruta normalizada, conteos)                              |
| Métricas del juego (WS, salas, latencia de acción, reconexiones, errores) | `apps/game-server/src/observability/game-metrics.ts` + `GET /internal/metrics` (Bearer `INTERNAL_RPC_SECRET`); la API las consume                                                                          | `apps/game-server/tests/observability.spec.ts` (3/3)                                             |
| Jobs y colas                                                              | `MetricsService` lee `stats()` del consumer BullMQ (pendientes/fallidos)                                                                                                                                   | `metrics.spec.ts` (métricas presentes)                                                           |
| Trazas OTel y Sentry por entorno                                          | `observability/tracing.ts` (`buildTracingConfig`, `initializeTracing` tolerante a paquetes ausentes)                                                                                                       | `observability.spec.ts` (4 casos); activación documentada en `RUNBOOKS.md#trazas`                |
| Cabeceras de seguridad (web, admin, API)                                  | `observability/security-headers.ts`; `infra/docker/nginx-web.conf` y `nginx-admin.conf`; previews de Vite con las mismas cabeceras                                                                         | `observability.spec.ts`, `deploy-headers.spec.ts`, `apps/web/e2e/m8-security-headers.spec.ts`    |
| Panel admin restringible por IP/red y en origen separado                  | `ADMIN_ALLOWED_NETWORKS` (IPv4/IPv6/CIDR) validado en `AdminAuthGuard` y en el login; `ADMIN_ORIGIN` para CORS; `apps/admin` se sirve desde su propio origen                                               | `network-policy.spec.ts` (7/7), `admin.spec.ts`                                                  |
| Escaneo de secretos y bundles                                             | `scripts/scan-secrets.mjs` y `scripts/check-bundles-no-secrets.mjs` en CI (después del build)                                                                                                              | CI en verde (`44164781692`)                                                                      |
| Respaldos y restauración                                                  | `infra/backups/{backup,restore}-postgres.sh`; job `backup-restore` que migra, siembra, respalda, restaura en base vacía y **compara conteos**                                                              | CI en verde (`44164781692`, 36 s)                                                                |
| SLO y dashboards                                                          | `infra/prometheus/{prometheus.yml,alerts.yml}` + `infra/grafana/dashboards/truco-mvp.json` (13 paneles)                                                                                                    | Parseo JSON/validación; **no** desplegado en infra real                                          |
| Modelo de amenazas revisado                                               | `docs/THREAT_MODEL.md` con matriz STRIDE y estado implementado/parcial/pendiente                                                                                                                           | Documento                                                                                        |

## Pre-M6 verificado (pedido explícito antes de M8)

| Ítem                                    | Estado       | Evidencia                                                                                                           |
| --------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------- |
| Registro de jugador                     | Implementado | `apps/api/src/modules/auth/tests/auth.spec.ts` (registro, duplicados, validaciones)                                 |
| Recuperación de contraseña              | Implementado | `auth.spec.ts` (token de un solo uso, expiración, revocación de sesiones)                                           |
| Ajustes de cuenta                       | Implementado | `apps/web` (pantalla de perfil/ajustes) + `/v1/me/*`; tests de web                                                  |
| Limpieza de salas por inactividad       | Implementado | `apps/game-server/tests/idle-room-ttl.spec.ts` (TTL 10 min, `room.expired`)                                         |
| Semilla fija en E2E                     | Implementado | `E2E_DEAL_SEED_HEX` en `apps/api/scripts/e2e-stack.ts` + reparto esperado en `apps/web/e2e/m5b-multiclient.spec.ts` |
| E2E del panel contra la API real        | Implementado | `apps/admin/e2e/admin-panel.spec.ts` (login 2FA, reporte, claim, replay auditado, sanción y bloqueo del jugador)    |
| Captura del diálogo de reporte a 360 px | Implementado | `docs/screenshots/m8-reporte-mesa-360.png` (`apps/web/e2e/m8-report-dialog.spec.ts`)                                |

## M8d — cierre legal y de producto (cerrado en código; infra real pendiente)

| Ítem                                                | Estado                                       | Evidencia                                                                                                                                                                                                                                     |
| --------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cuatro páginas legales en borrador                  | **Verificado**                               | `/legal/terminos`, `/privacidad`, `/cookies`, `/reglas-de-conducta` en `apps/web/src/features/legal/`. El aviso «BORRADOR, PENDIENTE DE REVISIÓN LEGAL» se renderiza siempre (índice, cada documento y pie) y un test lo exige en los cuatro. |
| Enlazadas desde el registro y el pie                | **Verificado**                               | Pie en `AppShell` (todas las páginas) + enlaces a Términos y Privacidad dentro del formulario de alta. Test `m8d-legal.spec.tsx`.                                                                                                             |
| Edad mínima configurable por entorno                | **Verificado en CI**                         | `LEGAL_MIN_AGE` (13–21, default 18). `GET /v1/legal` lo publica. Test con `LEGAL_MIN_AGE=21`: edad 20 → 403, edad 21 → 201.                                                                                                                   |
| Casilla de aceptación explícita                     | **Verificado en CI**                         | `legal.accepted` es `z.literal(true)`. Sin consentimiento: 400 y **la cuenta no se crea** (se verifica en base). 7 tests en `legal-acceptance.spec.ts`.                                                                                       |
| Se guarda versión de términos y fecha de aceptación | **Verificado en CI**                         | Columnas `terms_version`, `privacy_version`, `legal_accepted_at`, `legal_min_age` (migración `0006`) + evento de auditoría. Test que compara la fila con `LEGAL_DOCUMENT_VERSIONS` y el reloj inyectado.                                      |
| No se afirma nada como definitivo                   | **Verificado**                               | El copy marca lo pendiente en cada documento (responsabilidad, canal de contacto, plazos, escala de sanciones). `docs/LEGAL_CHECKLIST.md` lista lo abierto.                                                                                   |
| `docs/LEGAL_CHECKLIST.md` para el abogado           | **Verificado**                               | Marco normativo (Ley 25.326 y registro de bases arts. 21/24, CCyC 25/26/1117, Ley 24.240, Ley 26.043) y **inventario real de las 16 tablas** leído del esquema, con lo que NO se guarda y los plazos que hoy no existen.                      |
| Revisión de la regla 13 (código, UI y esquemas)     | **Verificado en CI**                         | Ver sección «M8d — revisión de la regla 13». Además `scripts/check-no-real-money.mjs` corre en CI y falla ante pasarelas, saldos, endpoints de dinero o copy que prometa dinero.                                                              |
| `scripts/smoke-staging.mjs`                         | **Verificado (script), pendiente (entorno)** | 23 comprobaciones. Corrido contra API + game-server + SPA **reales** levantados localmente: 23/23, exit 0. Con el game-server apagado: exit 1. Falta correrlo contra staging con DNS/TLS reales.                                              |
| Guía del smoke test en `docs/DEPLOY.md`             | **Verificado**                               | Sección «Smoke test de staging» con tabla de las 23 comprobaciones, la topología por subdominios y diagnóstico por síntoma.                                                                                                                   |

### M8d — revisión de la regla 13 (`docs/MASTER_PROMPT.md` § reglas, `CLAUDE.md` regla 13)

Barrido sobre código, copy de interfaz y esquema. Se buscaron **mecanismos**, no palabras.

| Qué se revisó                                 | Resultado                                                                                                                                                      |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pasarelas de pago en dependencias o código    | **Ninguna.** No hay `mercadopago`, `stripe`, `paypal`, `culqi`, `payu`, `webpay` ni equivalentes.                                                              |
| Columnas de saldo, billetera o libro contable | **Ninguna** en las 16 tablas. `wallet`/`ledger`/`balance` no aparecen en el esquema.                                                                           |
| Endpoints de depósito, retiro, cobro o compra | **Ninguno.** Los `@Post`/`@Patch` de usuarios son `PATCH /v1/me` y `PUT /v1/me/tutorial`.                                                                      |
| Transferencia de valor entre jugadores        | **Inexistente.** `rating_delta`, `xp` y `level` son personales y sólo cambian por resultado de partida. No hay endpoint que reciba un destinatario.            |
| Eventos WebSocket                             | 11 eventos, todos de juego: `table.join/leave/ready`, `game.playCard/call/respond/foldHand/rejoin/signal`, `chat.quick`, `practice.hint`. Ninguno mueve valor. |
| Acciones del panel administrativo             | Login, revocación de sesiones, moderación (sanciones), replay del `match_events` y consulta de auditoría. Ninguna acción financiera.                           |
| Copy de la interfaz                           | Coincidencias de «dinero/plata/premio/pago»: **0** fuera de los textos legales y del pie, donde se afirma que **no** hay dinero real.                          |
| Falsos positivos del vocabulario del juego    | «Real Envido», «apuesta» (canto), «gana la baza», «se lleva los puntos»: son reglas del truco, no mecanismos.                                                  |
| Regresión futura                              | `scripts/check-no-real-money.mjs` en CI, verificado fallando (exit 1) ante las cuatro clases de violación.                                                     |

> **Conclusión:** a la fecha de esta revisión **no existe ningún mecanismo de dinero real, apuesta, depósito, retiro, premio en dinero ni transferencia entre jugadores**, ni en el código, ni en la interfaz, ni en el esquema. La regla 13 deja de depender de disciplina humana: pasa a ser un control de CI.

---

## M8 — criterios de salida del MVP

Estado de cada criterio. Las tres etiquetas son deliberadamente distintas:
**verificado** (hay evidencia ejecutada y vista en CI), **parcialmente verificado**
(hay evidencia local o de sandbox, falta CI o infra real) y **pendiente de
infraestructura real** (no se puede cerrar sin un despliegue).

| Criterio del MVP                                                    | Estado                                            | Evidencia y qué falta                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Reglas del truco** (motor completo, 1v1/2v2, flor, envido, truco) | **Verificado**                                    | `packages/truco-engine` con `RuleSet` único, 100% de ramas en `view.ts` y handlers, 99,64% de líneas. Suite del motor 36 tests + slow tests en CI. `docs/RULES.md` documenta cada regla.                                                                                                                                                                                                                                                                                 |
| **100 partidas simultáneas**                                        | **Parcialmente verificado**                       | `perf:load` con `ROOMS=100`: 4.000 acciones, 0 fallos, todas las salas activas, p95 0,37 ms. Es **loopback sin Redis/Postgres**: cota inferior de CPU. Falta el escenario `ws-load` de `perf.yml` contra Postgres 16 + Redis 7 reales y, sobre todo, contra la infra real.                                                                                                                                                                                               |
| **p95 < 150 ms**                                                    | **Parcialmente verificado**                       | p95 0,54 ms (25 salas) y 0,37 ms (100 salas) en sandbox. El margen es holgado, pero **no es una medición con red**. Falta p95 desde clientes reales en la región, que es lo que mide el objetivo.                                                                                                                                                                                                                                                                        |
| **Reconexión**                                                      | **Verificado**                                    | `game.rejoin` con `lastSeq` + `game.resync`, tickets `ws-ticket` single-use por conexión, `resilience-and-timers.spec.ts` y `multiplayer-no-leak.spec.ts` en CI; cobertura de reconexión en la web (`use-live-game-room.spec.tsx`). Drenaje graceful del game-server (`/ready` 503) verificado en CI.                                                                                                                                                                    |
| **Seguridad**                                                       | **Verificado en CI, pendiente en el borde**       | Argon2id, sesiones rotativas con detección de reutilización, lockout por cuenta+IP, captcha, `ws-ticket` single-use, RBAC + 2FA del panel, `audit_logs` inmutable por trigger, `csp`/cabeceras, límites por usuario/IP, escaneo de secretos con señuelos. Perímetro: spoofing de IP probado contra el compose (11/11 y falla con `0.0.0.0/0`). **Pendiente:** ACME con dominio real, `DOCKER-USER` aplicado en el VPS y rechazo de la IP directa (requiere el servidor). |
| **Backups**                                                         | **Verificado en CI, pendiente en producción**     | Job `backup-restore` en CI: `pg_dump` → base vacía → restauración atómica → verificación. Scripts en `infra/backups/`. **Pendiente:** destino externo (S3), retención real y una restauración ensayada sobre el VPS.                                                                                                                                                                                                                                                     |
| **Producto sin dinero real (regla 13)**                             | **Verificado en CI**                              | Ver «M8d — revisión de la regla 13». Control automático en CI.                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Consentimiento y textos legales**                                 | **Verificado en CI (técnico), pendiente (legal)** | Aceptación explícita, constancia en base y borradores marcados. **Pendiente:** revisión profesional (`docs/LEGAL_CHECKLIST.md`) y quitar la marca de borrador.                                                                                                                                                                                                                                                                                                           |
| **Smoke test de staging**                                           | **Verificado (script), pendiente (entorno)**      | 23/23 contra servicios reales en local; exit 1 si algo falta. Falta correrlo contra el despliegue.                                                                                                                                                                                                                                                                                                                                                                       |

### Lo que falta y depende de infraestructura real (no de código)

1. Primer despliegue real (fases 1–7 de `docs/DEPLOY.md`) y `cloudflare-ufw.sh verify <ip>`.
2. ACME con dominio propio y verificación de TLS extremo a extremo.
3. Correr `scripts/smoke-staging.mjs` contra `app.<dominio>` → 23/23.
4. Escenarios `ws-load`, `http-100` y `explain` del workflow `perf.yml` contra la base real sembrada.
5. p95 < 150 ms medido desde clientes reales en la región.
6. Ensayo de restauración de backup sobre el VPS, con destino externo.
7. Carga de 1.000 usuarios simultáneos (requiere k6 y CPU que el sandbox no tiene).

---

## Pendiente (M8b, M8c, M8d)

| Bloque                             | Estado      | Qué falta                                                                                                                                                                                                                                                                             |
| ---------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M8b Rendimiento y carga**        | **Cerrado** | Índices, caché de lobby, límites por usuario/IP, workflow `perf.yml` (escenarios `http-100`, `ws-load`, `explain`) y `docs/PERF.md` completados en sandbox. Queda ejecutar los escenarios en CI contra Postgres/Redis reales y en infra real (M8c) para validar p95 < 150 ms con red. |
| **M8c Despliegue a staging**       | **Cerrado** | Ver sección «M8c — despliegue a staging» para el detalle y las filas marcadas como pendientes de infra real.                                                                                                                                                                          |
| **M8d Cierre legal y de producto** | **Cerrado** | Ver «M8d — cierre legal y de producto». Queda pendiente de revisión profesional de los textos y de correr el smoke test contra el despliegue real.                                                                                                                                    |

## Pendientes de infraestructura real de M8 (siguen abiertos)

1. **Revisión legal** de los cuatro documentos (`docs/LEGAL_CHECKLIST.md`) y, recién después, quitar la marca de borrador.
2. Ejecutar el primer despliegue real (fases 1–7 de `docs/DEPLOY.md`), confirmar `cloudflare-ufw.sh verify <ip>` y correr `node scripts/smoke-staging.mjs --app-url https://app.<dominio>`.
3. Ejecutar escenarios k6/WS en CI e infraestructura real para actualizar `docs/PERF.md` con p95 y capacidad sostenida reales.

---

## M9a — Social, historial y privacidad (sin rankings ni gamificación)

**Estado:** implementación completa en `arena/5de7b045-trucostart`; formato, lint, typecheck, suite completa, build y capturas responsive verificados. CI remoto run `45207482192`: cuatro jobs en verde (calidad/build, tests lentos del motor, perímetro y backup/restore).

| Criterio                                                       | Implementación                                                                                                                                               | Evidencia / estado                                                                                      |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Solicitudes cruzadas simultáneas y aceptación duplicada        | Canonicalización transaccional del par; aceptación idempotente                                                                                               | Verificado: suite API completa; `social-and-privacy.spec.ts` (5 tests)                                  |
| Dos clientes reales: amistad, invitación y partida completa    | API + game-server reales y PostgreSQL en el stack distribuido                                                                                                | Verificado: `full-match-e2e.spec.ts`                                                                    |
| Privacidad configurable de historial, estadísticas y presencia | Settings independientes `historyVisibility`, `statsVisibility`, `presenceVisibility`; default `FRIENDS`; control en `/perfil`; bloqueo prevalece sobre `ALL` | Verificado: suites API/web; `m9a-social-reporting.spec.tsx` (3 tests)                                   |
| Bloqueos en solicitudes, invitaciones, desafíos y presencia    | Bloqueo quita amistad, cancela pendientes, impide nueva aceptación y excluye presencia visible                                                               | Verificado: `social-and-privacy.spec.ts`, `lobby-rules-and-ws-privacy.spec.ts`                          |
| Sanciones en búsqueda y envío de solicitudes                   | Filtrado de usuarios sancionados y guard de elegibilidad del solicitante                                                                                     | Verificado: `social-and-privacy.spec.ts`                                                                |
| Reportar desde amigos e historial                              | `ReportButton` en lista de amigos; detalle de partida adjunta `matchId` al reporte                                                                           | Verificado: `apps/web/tests/m9a-social-reporting.spec.tsx`                                              |
| Capturas responsive                                            | Amigos, solicitudes, notificaciones, historial y estadísticas a 360/1200 CSS px                                                                              | 10 PNG generados e inspeccionados en `docs/screenshots/m9a-*.png` con `screenshots:m5b`                 |
| Contratos y riesgos documentados                               | API, eventos sociales WS, privacidad de bloqueos y datos personales actualizados                                                                             | `docs/API.md`, `docs/EVENTS.md`, `docs/THREAT_MODEL.md`, `docs/LEGAL_CHECKLIST.md`, `docs/DECISIONS.md` |

**Verificación local final:** `corepack pnpm format:check`, `corepack pnpm -r lint`, `corepack pnpm -r typecheck`, `PATH=/tmp/trucostart-bin:$PATH corepack pnpm -r --workspace-concurrency=2 test` (28 archivos API: 122 aprobados/6 omitidos; web 42/42; game-server 41 aprobados/3 omitidos; resto de paquetes en verde) y `corepack pnpm -r --workspace-concurrency=2 build` terminaron correctamente. El primer intento de suite recursiva sin wrapper falló porque `apps/admin` invoca `pnpm` como subproceso y el binario no está en PATH; el rerun con Corepack vía wrapper pasó. **CI 45207482192:** 4/4 jobs exitosos — Lint/Typecheck/Fast Tests/Build; Engine slow tests; Perímetro; Respaldo/restauración de PostgreSQL.

**Fuera de alcance:** no se iniciaron rankings, Glicko-2, XP, logros, misiones ni otras funciones de gamificación.

---

## M9b — Ratings competitivos, rankings y revisión humana

**Estado:** implementación comprometida y publicada en `arena/5de7b045-trucostart`. CI remoto `45463088742` terminó exitosamente (4/4 jobs); el job principal corrió las pruebas con PostgreSQL 16 y Redis 7 configurados como servicios reales.

| Criterio                           | Implementación                                                                                                                                            | Evidencia                                                                                        |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Ratings Glicko-2 por modalidad     | Rating, desviación y volatilidad por `1v1`/`2v2`; cálculo post-partida transaccional, `rating_delta` e idempotencia durable                               | `apps/api/src/modules/ratings/glicko-2.spec.ts`, `ratings.service.spec.ts`                       |
| Sólo partidas competitivas humanas | Separación de cola casual/competitiva; captura de temporada en `match.started`; práctica y partidas con bots registran el job excluido sin variar ratings | `ratings.matchmaking.integration.spec.ts`, `m6-practice-stats.spec.ts`                           |
| Ranking público y perfiles         | Global/semanal/mensual por modalidad, cursor, mínimos de partidas/oponentes, filtros de `statsVisibility`, tarjeta `/ranking` y perfiles                  | `ratings.matchmaking.integration.spec.ts`; `apps/web/src/features/ratings/`                      |
| E2E competitivo completo           | Encola humanos, juega una partida real en `apps/game-server`, persiste resultado y confirma ambos ratings y ranking público                               | `full-match-e2e.spec.ts` (3/3 local; CI 45463088742 verde con PG 16 y Redis 7)                   |
| Proyección Redis resiliente        | PostgreSQL es fuente de verdad; outbox durable e idempotente, proyecciones reconstruibles y fallback de lectura ante indisponibilidad                     | `ratings.service.ts`, `redis-leaderboard-store.integration.spec.ts` (CI 45463088742)             |
| Ciclo de temporadas                | Cierre idempotente, diferido ante mesas activas/jobs pendientes, snapshots elegibles, auditoría y reinicio suave                                          | `ratings.service.spec.ts`                                                                        |
| Señales de integridad para humanos | Rivalidades, partidos cortos, abandonos coordinados y posible feeding; caso versionado, reabrible con evidencia nueva y auditoría                         | `ratings.service.spec.ts`, `admin.spec.ts`                                                       |
| Sin sanciones automáticas          | Detectores sólo crean evidencia; el permiso `competitive:review` permite claim/resolución humana y no modifica sanciones ni rating por una señal          | `admin.spec.ts`, `ratings.service.spec.ts`                                                       |
| Migraciones y contratos            | Migraciones Drizzle `0008`/`0009`, tabla/captura de temporada, schemas compartidos y OpenAPI 3.1                                                          | `createAdaptiveTestDatabase` en suites API; `users-authz-and-privacy.spec.ts`                    |
| Capturas responsive                | Ranking, rating del perfil y revisión Fair Play en 360/1200 CSS px                                                                                        | 6 PNG inspeccionados en `docs/screenshots/m9b-*.png`; `pnpm --filter @truco/web screenshots:m9b` |

**Verificación local:** `corepack pnpm format:check`, lint, typecheck, suite completa, build, `git diff --check`, `admin check:bundle` y el escaneo de bundles pasaron. La suite local reportó 334 aprobados y 11 omitidos (API 146/8; game-server 41/3; web 42/42; admin 13/13; shared 48/48; engine 36/36; UI 8/8); las omisiones dependían de servicios Redis/BullMQ sin `REDIS_URL`. Las migraciones se aplicaron con PGlite, no con PostgreSQL externo. El job lento del motor pasó 7/7, incluida la simulación de 3.000 partidas. `screenshots:m9b` generó seis capturas responsive inspeccionadas.

**CI remota:** run `45463088742`, 4/4 jobs exitosos. El job principal pasó formato, lint, typecheck, tests, build, bundle admin y escaneo de secretos con PostgreSQL 16 y Redis 7 definidos como servicios. `DATABASE_URL` activa las bases aisladas con migraciones Drizzle reales; `REDIS_URL` activa la suite de integración del leaderboard y el E2E competitivo completo. El job de respaldo/restauración con cliente y servicio PostgreSQL 16 también pasó. Así queda verificada la integración real que el sandbox local no podía ejecutar.

**Alcance histórico:** M9b entregó ratings y revisión humana sin gamificación; la progresión y la moneda simbólica se implementan en §M9c.

---

## M9c — Progresión persistente y economía virtual simbólica

**Estado:** implementación completa y empujada en la rama activa. CI de código `45624786302`, commit `eb0bd85`, pasó 4/4 jobs; el job principal ejecutó formato, lint, typecheck, tests, build y escáneres con PostgreSQL 16/Redis 7 como servicios y `TRUCO_REQUIRE_REAL_SERVICES=1`. El commit documental posterior `722c8b2` también pasó CI `45625401705`, 4/4. El run previo `45624191990` falló sólo por una aserción web que consultaba antes de resolver la carga; se corrigió con `findByText` y los reruns quedaron verdes. La descarga de logs de Actions terminó en EOF; las anotaciones de check-runs de los runs verdes sólo muestran la advertencia de Node.js 20. En sandbox local, las suites DB sí usaron PGlite y los tests Redis/BullMQ sin `REDIS_URL` quedaron omitidos; eso no se presenta como validación de servicios reales.

| Criterio                             | Implementación                                                                                                                                                                                                                                         | Evidencia local                                                                                                                                                                                                                                         |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| XP, niveles e idempotencia           | XP server-side por `matchId`, curva configurable, recibos únicos y topes diarios separados para partidas humanas, partidas con bots/práctica y bonos.                                                                                                  | `progression.service.spec.ts` (7 tests), incluyendo reintentos, abandono y topes.                                                                                                                                                                       |
| Logros, misiones y notificaciones    | Condiciones calculadas en servidor; asignación determinística; reclamación concurrente protegida; logros integrados con partidas y tutorial persistido.                                                                                                | `progression.service.spec.ts`, `users-authz-and-privacy.spec.ts` (tutorial HTTP), `no-gameplay-coupling.spec.ts`; partida real completa en `full-match-e2e.spec.ts` verifica XP, `first_match` y avance de `daily_play_match` por `/v1/me/progression`. |
| Economía estrictamente simbólica     | `VIRTUAL_COIN` carece de valor económico; no se compra con dinero ni se transfiere. Libro mayor append-only, idempotencia, saldo no negativo y topes de emisión/gasto. Los canjes sólo entregan cosméticos que no cambian reglas ni matchmaking.       | Pruebas de canje concurrente, topes, suma de asientos y triggers inmutables en `progression.service.spec.ts`; `admin.spec.ts` comprueba asiento compensatorio `-5`; regla 13: `node scripts/check-no-real-money.mjs`.                                   |
| Administración auditada              | Configuración restringida a `ADMIN`/`gamification:configure`; motivo obligatorio; reversión compensatoria (sin borrar asientos) con actor, sesión, IP y motivo; SUPPORT y MODERATOR son denegados.                                                     | `apps/api/src/modules/admin/tests/admin.spec.ts` (11 tests) y `apps/admin/tests/admin.spec.tsx` (14 tests).                                                                                                                                             |
| Integraciones reales sin fallback    | Con `TRUCO_REQUIRE_REAL_SERVICES=1`, Vitest requiere `DATABASE_URL` y `REDIS_URL`; `createAdaptiveTestDatabase` rechaza PGlite. `globalEnv` de Turbo pasa el gate/hash y tests sin caché; las suites Redis dejan de ser `skip` con la URL configurada. | `scripts/testing/require-real-services.mjs`, `apps/api/vitest.config.ts`, `apps/game-server/vitest.config.ts`, `apps/api/src/db/tests/database.spec.ts`; rechazo local sin URLs verificado. CI final `45624786302` pasó el job de tests.                |
| Práctica/bots, rating y estadísticas | Práctica y partidas con bots usan `BOT_MATCH` y topes reducidos; nunca alteran rating ni estadísticas públicas. Los encuentros con bots pueden verse en historial; la práctica se excluye del historial.                                               | `m6-practice-stats.spec.ts` (2 tests), `users-authz-and-privacy.spec.ts` y tests de progresión.                                                                                                                                                         |
| UI, contratos y documentación        | `/progreso`, canjes, misiones, logros y notificaciones; panel de configuración admin; schemas compartidos, OpenAPI 3.1, guía API, checklist legal, amenazas y ADR-027.                                                                                 | `apps/web/tests/m9c-progression.spec.tsx` (2), `m8d-legal.spec.tsx` (11), prueba de paridad OpenAPI en `users-authz-and-privacy.spec.ts`; capturas `m9c-progression-{360,1200}.png`.                                                                    |

**Verificación local:** `PATH=/tmp/trucostart-bin:$PATH corepack pnpm test` terminó con exit 0 para los 8 paquetes; el resumen API fue 156 aprobados/8 omitidos. Tras corregir la carrera de UI, `corepack pnpm --filter @truco/web test` pasó 44/44. Las omisiones locales corresponden a integraciones Redis/BullMQ al no existir `REDIS_URL`; no se cuentan como evidencia real. Suites focalizadas: `progression.service.spec.ts` (7/7, PGlite), `ratings.service.spec.ts` (9/9, PGlite), `admin.spec.ts` (11/11), `full-match-e2e.spec.ts` (3/3, API/game-server con PGlite y bus en memoria), `database.spec.ts` (4/4) y `no-gameplay-coupling.spec.ts` (1/1). `format:check`, lint, typecheck y build recursivos pasaron. `drizzle-kit check` informó `Everything's fine`; la comprobación de OpenAPI comparó `GET /v1/openapi.json` con `docs/openapi.v1.json`; el escáner de dinero real revisó 457 archivos. `screenshots:m9c` generó e inspeccionó capturas a 360 y 1200 px. La revisión legal sigue pendiente y los documentos permanecen como borradores.

---

## Auditoría integral M0–M9c — verificación local completada; gates externos pendientes

**Alcance:** revisión de calidad sin funcionalidades nuevas; se trabajó en tandas. La verificación local está completa, pero no se cierra Etapa 2 ni se inicia Etapa 3 por esta auditoría. La revisión visual y sus prioridades están documentadas en [`docs/UX_AUDIT_M0-M9C.md`](./UX_AUDIT_M0-M9C.md).

### Tanda 1 — resultado observado

- `apps/web/e2e/m5b-multiclient.spec.ts` falló inicialmente en la revancha. El hallazgo reproducible fue que `startMatchIfAllReady` rechazaba cualquier estado `gameState` presente, incluso uno `FINISHED`; ambos jugadores quedaban en la pantalla de resultado tras pedir revancha.
- Corregido en `apps/game-server/src/rooms/room-actor.ts`: se permite iniciar una partida nueva si la anterior terminó. `provisioning-and-lifecycle.spec.ts` verifica dos identificadores distintos, nuevo reparto y evento de inicio para ambos clientes.
- `MatchResultModal` ahora traduce el motivo real `TARGET_SCORE` y reemplaza cualquier motivo desconocido por copy neutral, sin mostrar códigos internos.
- Se simplificaron mensajes visibles del jugador sobre reconexión, cantos, ranking y verificación de baraja; siguen pendientes el barrido íntegro de textos y la centralización completa.
- Verificaciones locales del lote: web 45/45 tests + lint/typecheck/build; game-server prueba focalizada 1 aprobada/1 omitida (Redis/BullMQ sin `REDIS_URL`) + lint/typecheck/build; Playwright de dos clientes, Desktop 1280×800 y Mobile 360×800, 2/2. El stack E2E local usa PGlite y `InMemoryMatchLifecycleBus`, aunque API, game-server y navegadores son procesos/clientes reales.
- `docs/screenshots/m8-reporte-mesa-360.png` fue regenerada por la prueba de mesa existente; la captura 1200 px de ese estado todavía falta.

### Tanda 2 — ranking responsive y capturas

- La captura `m9b-ranking-360.png` mostró que la tabla de 760 px quedaba recortada dentro de un contenedor con scroll horizontal y sin una señal clara. En menos de 768 px ahora se presenta una lista de tarjetas con puesto, jugador, rating, división y estadísticas; la tabla semántica se conserva desde tablet. En período global no se repite el rating como variación; semana/mes mantienen su variación independiente.
- La tabla de escritorio tiene `caption` accesible. `apps/web/tests/leaderboard-responsive.spec.tsx` prueba lista móvil, estadísticas, ausencia de duplicación global y variación semanal (2/2).
- `capture-m9b-screenshots.mjs` usa selectores accesibles y el texto actualizado “Puntaje competitivo”; para el ranking a 360 px también falla si detecta overflow horizontal de página. `screenshots:m9b` terminó en verde y regeneró los seis PNG de ranking, rating de perfil y Fair Play admin a 360/1200. Se inspeccionaron visualmente ranking a 360/1200 y perfil/Fair Play a 360.
- Verificación tras las dos tandas: suite web 47/47; `pnpm test` del monorepo terminó en verde (API 158 aprobados, 8 omitidos localmente por Redis/BullMQ/servicios externos no configurados); `format:check`, lint, typecheck y build recursivos pasaron. `check:bundle` de admin también pasó. Bundles observados en build: web principal 114.29 KB gzip y admin 94.29 KB gzip. Rollup deja advertencias no bloqueantes de comentarios `@__PURE__` en dependencias Zod.

### Tanda 3 — recorrido integrado y hallazgos cross-stack

- `apps/api/src/modules/lobby/tests/full-match-e2e.spec.ts` ahora cubre en una sola ruta con dos clientes Socket.IO: invitado→promoción de P1 conservando `user.id`→partida completa de práctica contra bot→amistad e invitación a mesa→partida humana completa→XP/misión→reporte con partida y log adjuntos→partida competitiva→ratings y ranking público.
- El E2E encontró que el `game-server` no emitía `match.completed` en práctica, así que el progreso reducido M9c no se entregaba desde partidas reales. Ahora se publica el resultado como práctica; el esquema permite un participante humano cuando el resto son bots y rechaza esa composición en partidas sin práctica/bots. Si el reemplazo deja todos los asientos en bots, no se genera un resultado humano.
- La persistencia ahora libera `table_seats.is_active` al completar práctica sin marcar la mesa `FINISHED`: la mesa sigue privada y apta para revancha, pero no mantiene un bloqueo de partida activa que impida crear otra mesa.
- El E2E detectó que `ReportEventLogRef.digest` devolvía MD5 de solo `seq:type` (32 hex), contra el contrato de 64 hex. Se reemplazó por SHA-256 estable de eventos ordenados con secuencia, tipo, timestamp y payload canonicalizado; la prueba integrada compara también `eventCount` y `lastSeq`.
- Verificación local focal: `full-match-e2e.spec.ts` 3/3 (flujo integrado: 52 s; suite: 61 s), `reports.spec.ts` 5/5, `practice-bots.spec.ts` 6/6 y `lobby-contracts.spec.ts` 4/4; lint/typecheck API y game-server, build game-server/shared y `git diff --check` pasaron.
- El stack local emplea PGlite y `InMemoryMatchLifecycleBus`; todavía no es evidencia de PostgreSQL/Redis reales. La confirmación de esos servicios queda a cargo del CI remoto del commit de esta tanda.

### Cierre local de auditoría — 2026-11-19

- Verificación integral: `pnpm build` (7 tareas), `pnpm lint` (12 tareas), `turbo run typecheck --concurrency=1` (12 tareas) y `turbo run test --concurrency=1` (12 tareas) terminaron en verde. API: 158 aprobados y 8 omitidos por integraciones Redis/BullMQ/servicios no configurados localmente; web: 48/48. El primer typecheck con concurrencia predeterminada fue terminado con código 137 por presión de recursos; la repetición serial pasó.
- `pnpm format:check` pasó. Report-flow pasó 9/9; el test específico Escape pasó 1/1 tras retirar los logs temporales de diagnóstico.
- Auditoría web: axe WCAG 2.2 A/AA con 0 hallazgos; responsive con 80 combinaciones ruta/viewport y 0 overflow. Admin: axe con 0 hallazgos, 42 combinaciones sección/viewport sin overflow y navegación por Tab/Enter hasta Reportes.
- Auditoría móvil fría 360×800 (CPU 4×, RTT 150 ms, 1.6 Mbps): Inicio FCP/LCP 2084 ms, CLS 0.0290 y 3 tareas largas/421 ms; Rankings 1260/1412 ms, CLS 0.0041 y 3/320 ms; Tutorial 1236/1632 ms, CLS 0.0078 y 2/240 ms. Reservar 37rem al fallback de Rankings redujo su CLS de 0.0709 a 0.0041; el residuo 0.0038 viene del párrafo de carga temporal en y=590→590 px, no del pie.
- Se completó la revisión visual transversal de las capturas disponibles en 360/1200 px para web, mesa y admin. Las 9 oportunidades UX, evidencia, criterios de aceptación y límites de alcance constan en [`docs/UX_AUDIT_M0-M9C.md`](./UX_AUDIT_M0-M9C.md); no se implementaron funcionalidades a partir de esa lista.

### Gates para cerrar Etapa 2

- Verificar que el CI remoto del SHA final empujado termine con los cuatro jobs obligatorios en verde, usando PostgreSQL 16 y Redis 7 reales en el job de calidad/pruebas. Los runs históricos de etapas anteriores no sustituyen esa verificación; la evidencia del cierre actual queda en el reporte de cierre.
- Revisión profesional pendiente de `docs/LEGAL_CHECKLIST.md`; los documentos legales siguen siendo borradores y el aviso visible no debe presentarse como aprobado.
- La auditoría local no cierra por sí sola Etapa 2. No iniciar Etapa 3 hasta resolver los pendientes M0–M9c y los gates anteriores.

---

## M10a — Torneos (Etapa 3, primer módulo)

**Estado:** implementado en la rama activa. API, web y panel administrativo con CI en verde por commit; el SHA final se anota en el reporte de cierre.

### Alcance entregado

| Criterio pedido                           | Implementación                                                                                                                                                                                                     | Evidencia                                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Formatos simple y doble, 1v1 y 2v2        | `buildTournamentTopology` en `packages/shared/src/tournaments/topology.ts`: función pura que arma la llave completa. Cupos 2–64, potencias de 2 y no potencias.                                                    | `packages/shared/tests/tournament-topology.spec.ts` (14 pruebas sobre 16 tamaños y ambos formatos)     |
| Byes bien repartidos                      | Pases libres a las mejores siembras, propagados en cadena. Un cruce con un lado vacío no se juega; un lado **pendiente** no da el triunfo a nadie.                                                                 | Prueba de 7 jugadores en `tournaments.spec.ts`; el caso de 64 verifica 63 cruces jugados               |
| Swiss                                     | Documentado como interfaz pendiente, no implementado. `TournamentFormatSchema` sólo admite los dos formatos de eliminación.                                                                                        | Sin código de Swiss: fuera de alcance por pedido explícito                                             |
| Ciclo de vida completo                    | `DRAFT` → `REGISTRATION` → `CHECK_IN` → `IN_PROGRESS` → `FINISHED`, más `CANCELLED`. Ventanas fijadas al crear y guardadas como instantes absolutos; barrido de mantenimiento avanza los estados vencidos.         | `tournaments.spec.ts` (arranque por barrido, no-show fuera del cuadro)                                 |
| Inscripción con plazo y cupo              | Cupo controlado dentro de la transacción con bloqueo del torneo; unicidad `(torneo, usuario)`. Dos inscripciones simultáneas no superan el cupo. Baja sólo antes del cierre; reinscribirse reactiva la misma fila. | Pruebas de concurrencia, cupo y baja/reinscripción                                                     |
| Check-in con ventana y no-show automático | Ventana propia; quien no se presenta queda `NO_SHOW` y no entra al cuadro. Un cruce sin presentación vence por `deadline_at` y se cierra con `forfeit_reason`.                                                     | Pruebas de check-in y de llave que no arranca con un solo jugador                                      |
| Siembra por Glicko-2 y avance idempotente | Siembra con el rating vigente (leer no modifica). Avance automático al terminar la partida, idempotente por `matchId`; un evento con otro `matchId` sobre un cruce cerrado tampoco avanza.                         | Torneo completo de 4, 7, 16 y 64 hasta el campeón                                                      |
| Partidas de torneo en salas reales        | Cada cruce `READY` aprovisiona su mesa `PRIVATE` con el `RuleSet` y el puntaje del torneo. `my-next-match` devuelve el cruce con su `roomId`. Nunca bots.                                                          | Prueba de sala aprovisionada + verificación contra el game-server real                                 |
| Sin impacto en el ranking                 | `is_competitive = false` en la mesa; los cruces no pasan por Glicko-2 ni por el leaderboard.                                                                                                                       | ADR-030; aserción de `tables.is_competitive = false`                                                   |
| Premios simbólicos idempotentes           | Monedas virtuales o cosméticos por el libro mayor de M9c, `kind = MISSION_REWARD`, asiento con `idempotencyKey` y único `(tournament, position)`. Sin entrada paga ni reintegro.                                   | Prueba de pago único y de reintento que no acredita de nuevo; regla 13 en verde                        |
| Creación oficial vs privada               | Oficiales sólo por staff (`403` para jugadores); privados con código para cualquier jugador, con topes por cuenta e IP. El código de 6 caracteres evita 0/O y 1/I para poder dictarse.                             | Pruebas de `403` y de límites                                                                          |
| Web: listado, detalle, cuadro, mi partida | `/torneos` y `/torneos/:id` con filtros, entrada por código, acciones según `canRegister`/`canCheckIn`, cuadro legible a 320 px y "Mi próxima partida" hacia `/mesa/:roomId`.                                      | `apps/web/tests/m10a-tournaments.spec.tsx`; capturas a 360 y 1200 px; medición de ancho a 320/360/1200 |
| Notificaciones de ronda y partida lista   | `TOURNAMENT_ROUND_STARTED` y `TOURNAMENT_MATCH_READY` por el libro de M9a, con deduplicación por torneo/ronda/cruce.                                                                                               | Prueba de eventos de ronda para los cuatro jugadores                                                   |
| Panel administrativo                      | Sección Torneos con filtros, creación de oficiales con motivo, cancelación con motivo obligatorio, avance manual y resolución de incidentes cruce por cruce, todo auditado.                                        | `apps/admin/tests/admin.spec.tsx` (18 pruebas) + recorrido en navegador contra la API real             |
| Documentación                             | `API.md` §10, `EVENTS.md` §9.3, `THREAT_MODEL.md` (11 amenazas), `LEGAL_CHECKLIST.md` §2.8.1, `RULES.md` §12 (equipos), ADR-029, ADR-030 y ADR-032, este apartado.                                                 | —                                                                                                      |

### Torneos con equipos (2v2), hueco 1

| Criterio pedido               | Implementación                                                                                                                                                                              | Evidencia                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Inscripción de equipos        | `POST /v1/tournaments/:id/teams` `{name, teammateUserIds:[1]}`; el capitán anota a los dos juntos, `TEAM_SIZE = 2`, nadie en dos equipos (409) y el cupo cuenta equipos.                    | `tournament-teams.spec.ts` (13), `tournaments.spec.ts` (cupo 4/4 y quinto equipo 409), E2E 2v2. |
| El equipo ocupa el lado       | `home_team_id`/`away_team_id` en el cruce, `home_user_id`/`away_user_id` nulos; sembrado por rating medio; mesa de 4 asientos intercalados (`seatForTeamMember`).                           | `tournament-teams-bracket.spec.ts` (3), prueba de 2v2 con 4 equipos y 3 cruces.                 |
| Compañero ausente en check-in | El equipo entra sólo completo; el incompleto queda fuera **entero** (los dos `NO_SHOW`, también el que se presentó) y **no gana por walkover**.                                             | `tournaments.spec.ts` con reloj controlado; E2E 2v2 con siete de ocho presentados.              |
| Abandono de un integrante     | Irse al mazo es por mano y el compañero sigue; **abandonar la partida** es de la partida entera: gana el rival, el cruce se cierra y la llave avanza.                                       | E2E `m10a-tournament-2v2.spec.ts` (caso "abandono", navegador + WebSocket + motor real).        |
| Campeón y premios por equipo  | `finalWinnerTeam` + `finishIfDecided` marca `WINNER` a los dos integrantes; premio por persona con `team_id` y único `(torneo, posición, persona)`; tabla por equipo con "Campeón — A y B". | Prueba de 2v2 (estado `WINNER` de los dos, 4 premios: 2 del primero y 2 del segundo), E2E.      |
| Web para equipos              | Formulario "Inscribir mi equipo" (nombre + compañero buscado por apodo), sección de equipos con sus integrantes y cuadro con el nombre del equipo en cada lado.                             | `apps/web/tests/m10a-tournaments.spec.tsx` (2 casos nuevos, 74 en total).                       |

**E2E 2v2 y la decisión de los clientes.** El torneo real de 8 personas en 4 equipos se
juega de punta a punta: inscripción por equipo, check-in de los ocho, llave de 3 cruces,
tres partidas y campeón. Los cuatro asientos de cada cruce juegan por **WebSocket** contra
el game-server real y el navegador (390 px) queda para la inscripción, la llave y el
resultado, más el caso de abandono que hace falta ver en la mesa. Se midió primero con
cuatro navegadores por cruce: **15 minutos sin terminar la primera semifinal**, con el DOM
de cuatro pestañas como cuello de botella y no el producto; con clientes WebSocket el mismo
torneo tarda **2.7 min**. La partida va a 15 puntos, sin flor y con `ar-corto-15-v1`, el
RuleSet más corto.

**Check-in vencido y no-show.** `tournament-noshow.spec.ts` recorre con reloj inyectado
(`nowFn`) el barrido real que corre el planificador: ventana vencida, ausentes fuera,
cruce cerrado por incomparecencia y llave que no queda trabada; más idempotencia del
barrido y cancelación sin llave. No espera tiempo real en ningún paso y corre sobre
PostgreSQL 16 en CI.

### Errores reales encontrados y corregidos

Los nueve aparecieron al ejercitar el sistema, no al escribir pruebas unitarias:

1. **`withdraw` prohibido por la regla 13.** La ruta de baja se llamaba `POST /:id/withdraw` y `check-no-real-money` la marcó como endpoint de retiro de dinero. CI lo detectó. La ruta pasó a `/:id/unregister`; el guard no se tocó ni se le agregó una excepción.
2. **El pase libre regalaba una ronda.** Al jugar un torneo de 7 contra el servicio, la ronda 2 se daba por ganada por un solo jugador. La causa era tratar "lado vacío" (bye) y "lado pendiente" (ronda anterior sin jugar) como lo mismo. Ahora sólo se resuelve el pase libre real.
3. **El resultado de la mesa no cerraba el cruce.** `completeMatchByGame` estaba implementado, probado e **inalcanzable**: nadie lo llamaba. La partida se persistía con sus premios y su rating, pero el cruce seguía `READY` y la final no se armaba nunca; por eso el E2E de 4 jugadores se quedaba mirando una final `SCHEDULED` para siempre. Lo encontró el E2E, no una prueba de servicio: cada pieza pasaba sola. Ahora el lobby avisa cada partida terminada por un puente (`MatchCompletionBridge`) y torneos cierra su cruce, idempotente por `matchId`.
4. **Los cruces nunca tenían sala.** `GAME_ROOM_PROVISIONER` estaba inyectado y nunca se llamaba: el cruce quedaba `READY` con `roomId: null` y "mi próxima partida" devolvía `null`. Un torneo no se podía jugar. Ahora se aprovisiona la mesa del cruce, fuera de la transacción del torneo (el repositorio del lobby escribe por el pool y usarlo dentro produciría deadlock).
5. **Un torneo sin campeón pagaba premios.** En un cuadro que se cerraba sin ganador (doble incomparecencia) el reparto recorría la tabla y acreditaba el premio del puesto 1 igual. Ahora se paga sólo si hay campeón real; el caso está en `tournaments.spec.ts` y en `tournament-noshow.spec.ts` (sin premios tras una final sin ganador).
6. **El reintento de un premio chocaba con el índice equivocado.** `insertAward` usa `onConflictDoNothing` y apuntaba al índice de dos columnas, mientras el único real pasó a ser `(torneo, posición, persona)`: el reintento no era idempotente y fallaba con `Failed query`. Corregido el `target` del `onConflict`, con la prueba de pago único.

Con el modelo 2v2 (M10a, hueco 1) el E2E encontró tres bugs más, todos de producto:

7. **El cupo contaba personas.** Un torneo de cuatro equipos de dos mostraba `8/4 inscriptos` y el resumen decía "completo" con la mitad de los equipos anotados. Ahora el cupo, el contador y la razón de cierre cuentan **equipos** en un torneo por equipos.
8. **La tabla de un torneo 2v2 se armaba con la versión 1v1.** Un torneo terminado mostraba a los cuatro equipos como "Sigue en carrera" y sin campeón, porque el detalle usaba `buildStandings` (por persona) en vez de `standingsFor` (por equipo). La prueba de servicio no lo veía porque llamaba a `standingsFor` directamente; ahora también verifica el detalle.
9. **"Mi próxima partida" no encontraba el cruce en 2v2.** Buscaba al jugador en los lados del cruce, y en equipos el lado es un equipo: la pantalla no ofrecía entrar a la mesa y el torneo por equipos era injugable desde la web. Ahora busca también los cruces del equipo del jugador.

Además, en el panel: el cliente mandaba `content-type: application/json` en POST sin cuerpo (Fastify lo rechazaba y abrir un cuadro fallaba), el formulario de incidencia quedaba abierto sobre un cruce ya resuelto, cancelación e incidencia compartían el campo de motivo, y un torneo cancelado ofrecía "forzar avance de ronda". En el jugador, la tabla de posiciones decía "Cayó en la ronda —" a los cuatro antes de jugar.

Además, en el panel: el cliente mandaba `content-type: application/json` en POST sin cuerpo (Fastify lo rechazaba y abrir un cuadro fallaba), el formulario de incidencia quedaba abierto sobre un cruce ya resuelto, cancelación e incidencia compartían el campo de motivo, y un torneo cancelado ofrecía "forzar avance de ronda". En el jugador, la tabla de posiciones decía "Cayó en la ronda —" a los cuatro antes de jugar.

### Verificación

- **E2E de torneo real 1v1 (Playwright):** un torneo privado de 4 se crea por HTTP, los 4 jugadores se inscriben y hacen check-in, la llave se lee en pantalla, cada semifinal se juega turno a turno con dos navegadores entrando por el botón de la mesa y marcando el asiento listo, y la final se arma sola con el resultado; el test cierra verificando al campeón. `apps/web/e2e/m10a-tournament.spec.ts`, **verde en local (5.3 min)**.
- **E2E de torneo real 2v2 (Playwright + WebSocket):** 8 personas, 4 equipos, inscripción por equipo, check-in de los ocho, llave de 3 cruces, tres partidas en mesas de cuatro asientos y campeón con sus dos integrantes premiados; más el caso de abandono de un integrante. `apps/web/e2e/m10a-tournament-2v2.spec.ts`, **2/2 en verde en local (5.0 min)**; los dos specs juntos, como los corre el job, **3/3 en 10.3 min**.
- `tournament-noshow.spec.ts`: **3 pruebas** con reloj inyectado sobre el barrido real (check-in vencido, ausentes, incomparecencia, idempotencia y cancelación sin llave), sobre PostgreSQL 16 en CI.
- `tournament-teams.spec.ts` (13) y `tournament-teams-bracket.spec.ts` (3): reglas puras de equipos, presencia, walkover, asientos intercalados y mesa de 2v2.
- `tournaments.spec.ts`: **21 pruebas** (PGlite en el sandbox, PostgreSQL 16 en CI), incluyendo torneo completo de 4, 7, 16 y 64 participantes, concurrencia de inscripciones, no-show, sala aprovisionada, cierre del cruce desde el resultado de la mesa (con idempotencia y sala ajena), tabla sin eliminaciones inventadas, acceso de staff a torneos privados y los tres casos 2v2 (ciclo completo con equipos, ausente en el check-in y cupo por equipos).
- `packages/shared`: 157 pruebas, entre ellas 14 de topología que verifican todos colocados una vez, byes a las mejores siembras, nadie contra sí mismo, N−1 y 2N−2 cruces para cada tamaño de 2 a 64, y campeón que nunca perdió.
- Web: **74 pruebas**; admin: 18.
- `format:check`, lint, typecheck y `check-no-real-money` en verde. Migraciones desde cero verificadas sobre PGlite.
- Medición en navegador: `/torneos` a 320, 360 y 1200 px sin desborde del documento.
- Recorrido real: torneo de 4 creado por HTTP, arrancado por el barrido, cuadro armado con salas, incidencia resuelta desde el panel y torneo cancelado con motivo auditado.
- **PostgreSQL 16 y Redis 7 reales:** verificados sólo por CI remoto (el sandbox no tiene Docker). El job de calidad, el de Playwright y el de `Tournament E2E` pasaron en verde para cada commit de M10a.
- El detalle de torneo se refresca cada 5 s mientras el torneo está vivo (sin solapar pedidos y sin borrar lo visible si un refresco falla): sin eso la llave avanzaba en el servidor y no en la pantalla.

### Lo que queda fuera de alcance (explícito)

- Swiss: documentado como interfaz, no implementado.
- M10b entrega 2 (ligas) y espectadores: fuera de M10a por pedido explícito. El truco de 6 se entregó en M10b entrega 1 (apartado siguiente).
- _Bracket reset_ en eliminación doble: decisión registrada en ADR-029.
- Torneos en el ranking competitivo: decisión registrada en ADR-030.
- Revisión legal: los documentos siguen siendo borradores; el aviso visible no se presenta como aprobado.

---

## M10b — Truco de 6 (Etapa 3, entrega 1: `3v3`)

**Estado:** implementado en la rama activa. El SHA final y su CI se anotan en el reporte de cierre.

### Alcance entregado

| Criterio pedido                         | Implementación                                                                                                                                                                                                  | Evidencia                                                                                                    |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Nuevo `GameMode` `3v3` de punta a punta | `GameModeSchema` amplía el enum; `SEATS_BY_MODE`/`TEAMS_BY_MODE` con 6 asientos y 3 equipos en `@truco/shared`. Ninguna capa compara `mode === '2v2'` para deducir geometría.                                   | `packages/shared/tests/game-mode.spec.ts` (15) y `apps/api/.../m10b-six-seat.spec.ts` (9)                    |
| Motor con tres equipos                  | Asientos `0,1,2,0,1,2`: compañeros 0–3, 1–4 y 2–5, y turnos que alternan los tres equipos. `resolveRespondingTeam` con `teamResponderMode` (`NEXT_IN_TURN` por omisión, `HIGHEST_SCORE` configurable).          | `packages/truco-engine/tests/six-seat-teams.spec.ts` (16), `view.spec.ts` (+6), simulación de 1 000 partidas |
| Envido y flor con tres equipos          | El envido se resuelve entre los tres equipos; el empate va al equipo más cercano al mano. La flor la contesta el primero en orden desde quien cantó.                                                            | `six-seat-teams.spec.ts`; `docs/RULES.md` §13.4                                                              |
| Mesas, asientos y emparejamiento        | Crear mesa `3v3` siembra seis asientos con equipos alternados; `join`/`join-by-code` aceptan `preferredSeat` 0–5; la cola casual arma grupos de 6 con `teamForSeat`. La cola competitiva rechaza `3v3`.         | `m10b-six-seat.spec.ts` (siete joins, `TABLE_FULL`, matchmaking de 6, `COMPETITIVE_MODE_NOT_ALLOWED`)        |
| Social, fuera del ranking               | `COMPETITIVE_MODES`/`CompetitiveModeSchema` sólo 1v1 y 2v2: `/v1/rankings?mode=3v3` responde 400. Torneos y ligas tampoco ofrecen el modo (`TournamentMode`).                                                   | `m10b-six-seat.spec.ts`; ADR-033                                                                             |
| Estadísticas del perfil                 | `byMode` siempre publica las tres claves y suma la partida jugada; el perfil filtra el historial por `3v3` y `GET /v1/users/:id/ratings` sigue con dos perfiles.                                                | `m10b-six-seat.spec.ts`; `apps/web/tests/m10b-match-result.spec.tsx`                                         |
| Web: mesa, lobby, inicio y práctica     | La mesa dibuja seis asientos (compañero arriba, rival a la izquierda y los otros dos en la tira extra), tanteador de tres equipos y cartel de fin con una columna por equipo. Lobby y práctica ofrecen el modo. | Capturas `docs/screenshots/m10b-mesa-seis-*.png`; `mesa-view-and-prod-guard.spec.tsx` (5)                    |
| Partida real de seis                    | E2E: seis invitados, mesa privada `3v3` a 15, seis WebSocket jugando la partida completa y la mesa del dueño en un navegador de 390 px verificando asientos, tanteador y resultado leído de la API.             | `apps/web/e2e/m10b-six-seat.spec.ts` (paso propio `six-seat-e2e` en CI)                                      |
| OpenAPI y documentación                 | `docs/openapi.v1.json` con `3v3` en mesas, historial y `byMode`, en paridad exacta con el endpoint vivo; `RULES.md` §13, ADR-033.                                                                               | `users-authz-and-privacy.spec.ts` (paridad)                                                                  |

### Lo que el E2E y la auditoría visual encontraron

0. **El actor de sala guardaba un solo socket por asiento.** Con dos conexiones del mismo jugador (la mesa en el navegador y un cliente de juego, o dos pestañas) el segundo `join` reemplazaba al primero y ese cliente dejaba de recibir eventos sin desconectarse: la mesa se le congelaba. Ahora cada asiento tiene un conjunto de sockets; el E2E del truco de 6 lo destapó y `apps/game-server/tests/multi-socket-seat.spec.ts` lo fija (falla contra el código anterior).
1. **El paño de la mesa no podía encogerse.** `Table` usaba `flex: 1 1 600px` sin `minWidth: 0`: en la mesa de seis el documento medía 385 px en una pantalla de 360. Corregido en `packages/ui`, junto con la fila de bazas que no envolvía las cartas.
2. **El tanteador recortaba el nombre del equipo** en el anotador angosto del panel lateral ("Nosotr…"). Pasa a etiquetas cortas con el nombre completo en el `aria-label`.
3. **El historial de la mesa no era enfocable** con teclado (lista con scroll propio). Ahora es `tabIndex=0` con foco visible.
4. **El E2E de seis no podía terminar:** cinco asientos jugaban por WebSocket y el sexto miraba la mesa. Ahora juegan los seis y el navegador del dueño valida lo que hay que ver (asientos, tanteador y resultado) sin necesidad de jugar.

> Nota sobre la práctica: una mesa de práctica o con bots **no** entra al historial ni a las estadísticas (filtro `isPractice = false` / `hasBots = false` en el repositorio de usuarios). Por eso el E2E de la mesa de seis usa seis personas reales y no bots: es la única forma de verificar que la partida de seis queda registrada en la API.

5. **Con tres equipos el cartel de resultado resumía la mesa a "nosotros contra ellos"**, mostrando un rival arbitrario. Ahora lleva el tanteador completo.

### Verificación

- API: **208 pruebas | 8 omitidas**; `m10b-six-seat.spec.ts` 9, paridad OpenAPI 3.
- shared **172** (15 nuevas de geometría), web **79** (8 nuevas de la mesa de seis), admin 18, game-server **44 | 3** (2 nuevas de sockets por asiento), engine 54 y slow 7 (incluye 1 000 partidas de tres equipos).
- E2E corridos en local contra el stack real (PGlite): mesa de seis **1/1 en 8,5 s**, multicliente y práctica **4/4 en 2,7 min**, torneo 2v2 **2/2 en 4,7 min**.
- `pnpm lint`, `typecheck`, `format:check`, `build`, `check-no-real-money` en verde.
- axe WCAG 2.2 A/AA sin hallazgos nuevos en las tres escenas de la mesa de seis a 360 y 1200 px, y sin overflow horizontal.
- E2E de la mesa de seis en CI (PostgreSQL 16 + Redis 7 reales).

### Fuera de alcance (explícito)

- Ligas y espectadores: entrega 2 de M10b.
- Torneos de seis: el modo es social por ADR-033; los torneos siguen siendo 1v1 y 2v2.
- Ranking y rating de `3v3`.

---

## M10b — Ligas por temporada (Etapa 3, entrega 2)

Temporadas por división con ascensos y descensos, en modos `1v1` y `2v2`. El truco de 6 queda
afuera (ADR-033). Reglas completas en `docs/RULES.md` §14; decisiones en ADR-034 y ADR-035;
contrato en `docs/API.md` §11; avisos en `docs/EVENTS.md` §9.4.

### Qué se entregó

- **Compartido** (`packages/shared/src/competition/`): contratos de liga, calendario puro
  (`league-schedule`) y tabla de posiciones pura con los siete desempates (`standings`). La web, el
  cierre y los tests usan la **misma** función de tabla: no hay dos verdades sobre quién está arriba.
- **Base de datos**: `leagues`, `league_participants`, `league_rounds`, `league_matches`,
  `league_reschedules`, `league_closures`, `league_movements`, `league_prizes`, `league_prize_awards`
  (migraciones `0014_m10b_leagues`, `0015_m10b_league_notification_types`), con únicos que sostienen
  las reglas: una liga por división y temporada, un movimiento por persona y temporada, un premio por
  posición y persona, un cierre por liga.
- **API**: servicio, repositorio, controlador de jugador y de panel, permiso `leagues:manage`.
  El cierre de temporada es una transacción con `FOR UPDATE`, congela la tabla, aplica movimientos,
  paga premios por el libro mayor e Idempotente en las tres capas (bloqueo, cierre guardado,
  `idempotencyKey`).
- **Web**: `/ligas` y `/ligas/:id` con tabla accesible, «mi próxima partida de liga», jornadas,
  premios y reprogramación con motivo.
- **Panel**: vista de ligas con auditoría (cierre, movimientos, jornada abierta con su plazo),
  iniciar liga, cerrar jornada y cerrar temporada, todo con motivo obligatorio.
- **Notificaciones M9a**: `LEAGUE_ROUND_OPEN`, `LEAGUE_MATCH_PENDING` y `LEAGUE_SEASON_FINISHED`,
  deduplicadas por `(usuario, tipo, referencia)`.

### Defectos reales encontrados y corregidos en esta entrega

Todos salieron de la verificación contra el sistema entero, no de los tests unitarios:

1. **La API no arrancaba con el módulo de ligas.** `LeaguesService` inyectaba cinco dependencias sin
   `@Inject`: Nest las resolvía por la metadata que emite `tsc` pero no `tsx`/esbuild, así que en el
   stack E2E y en `pnpm dev` el proceso moría al construir el módulo. Las 45 pruebas del servicio no
   lo veían porque lo construyen a mano. Ahora todos los parámetros llevan token y
   `leagues-boot.spec.ts` levanta la app completa y comprueba que cada ruta existe.
2. **La liga nunca pasaba a `ACTIVE` sola.** El barrido abría jornadas `SCHEDULED`, pero el
   calendario sólo se crea al arrancar y nadie arrancaba: sin el botón del organizador, una liga con
   fecha quedaba en inscripción para siempre.
3. **Cerrar la jornada a mano dejaba partidas imposibles de jugar.** El cierre definía sólo lo
   vencido; si el staff cerraba antes del plazo, esas partidas quedaban `READY` dentro de una jornada
   cerrada. Ahora el cierre manual define todo lo pendiente.
4. **Una liga donde todos faltaron proclamaba campeón.** `played` cuenta las definiciones por
   ausencia, así que `played > 0` no distingue «jugó» de «fue definido por ausencia»: el primero de
   una tabla de ceros era campeón y cobraba el premio, y `eligibleToMove` era `played >= 0`, o sea
   siempre `true`. Se agregó `playedReal` (partidas con resultado) y con eso se deciden campeón,
   premios, ascensos y descensos.
5. **Abrir la jornada no marcaba las partidas `READY`** (corregido antes de esta entrega): no se
   aprovisionaba ninguna sala.
6. **El `CHECK` de resultados rechazaba la doble ausencia** y el error se perdía: el cierre dejaba
   partidas sin definir con la tabla mintiendo.
7. **`createdByNickname` era `''` e `isOrganizer` siempre `false`**; el nombre de un premio cosmético
   siempre `null`. La pantalla no podía decir quién organiza ni nombrar un premio.
8. **El presupuesto de JS inicial sumaba todos los chunks** (incluidas las pantallas diferidas) y
   fallaba con 208 KB cuando el inicial real era 119,8 KB. Ahora mide el entrypoint y corre en CI
   después del build, que es cuando `dist` existe.
9. **`LEAGUE_MATCH_PENDING` estaba en el contrato y en la migración pero no se emitía:** el jugador
   sólo se enteraba de su partida si entraba a mirar.

### Verificación

- API: **50 pruebas del módulo de ligas** (servicio sobre PostgreSQL/PGlite, arranque, límites de
  producción) en verde; `tsc --noEmit` y ESLint sin errores.
- Web: **97**; panel: **25**; shared: build y pruebas en verde.
- Recorrido completo por REST contra API + game-server reales (`apps/api/scripts/verify-league-rest.mjs`):
  alta, inscripciones, arranque automático, dos salas aprovisionadas, «mi próxima partida» de cada
  jugador, rechazo de reprogramación sobre el plazo, cierre de jornada desde el panel con 2FA, doble
  ausencia sin ganador y cierre de temporada idempotente → **TODO OK**.
- E2E de Playwright en `apps/web/e2e/m10b-league.spec.ts`, con job propio `league-e2e` (20 min de
  tope) para no pasar el umbral de 15 minutos junto al torneo y al 3v3.

### CI y cierre

**CI en verde**: corrida `46442580929`, 7/7 jobs, incluido el job propio `league-e2e` (4m53s) y la
auditoría de accesibilidad de ligas (`m10b-league-a11y.spec.ts`, 360 y 1200). El detalle completo
está en `docs/REPORTE-M10B-ENTREGA2.md`.

### Pendiente de esta entrega

- **Capturas 360/1200 de ligas**: el script (`screenshots:m10b`) está escrito y pasa lint, pero no
  se ejecutó en este entorno por falta de Chromium.
- ~~**OpenAPI**: ni torneos ni ligas están en `docs/openapi.v1.json`~~ — **resuelto** en `7e4d668`
  (ISSUE-008): 25 rutas nuevas, versión `0.8.0`, y un test de cobertura que compara el router real
  contra el documento en los dos sentidos.
- **Espectadores**: no se empezaron (decisión de alcance, ADR-034).

---

## Cierres de la Etapa 3

- **M10b**: `docs/REPORTE-M10B-CIERRE.md` — los cinco pendientes (topes de producción,
  equivalencia de respondedor en 2v2, el «listo» en la interfaz, espera del E2E de ligas e
  ISSUE-008), con CI en verde y lo que quedó sin verificar dicho como tal.
- **M10c**: `docs/REPORTE-M10C-CIERRE.md` — espectadores, señales de colusión, accesibilidad
  medida en CI y el costo de la audiencia medido.

---

## Etapa 3 · M10c — Espectadores (2026-11-30)

Último módulo de la Etapa 3. Cierra el alcance que ADR-034 había pospuesto y **no** abre la Etapa 4.

### Qué se construyó

1. **Contrato (`@truco/shared`)**: `spectator.schema.ts` con todo lo que un espectador puede ver
   (`SpectatorSnapshotSchema`, `.strict()`: asientos sin cartas, cantidad de cartas en mano, sólo
   cartas **ya jugadas** y cantos sin puntaje de envido), el retraso por defecto (60 s, rango
   30–300), los topes (50 por mesa, 3 por usuario), la lista de frases del chat de audiencia y los
   dos detectores de fuga (`isEventAllowedForSpectator`, `findForbiddenSpectatorField`) que usan el
   servidor y los tests. `RoomIdSchema` se movió a `ws/room-id.ts`: importarlo desde los eventos y
   desde el contrato de espectador creaba un ciclo que rompía el arranque.
2. **`game-server`**: proyección (`spectators/spectator-projection.ts`) y registro con retraso por
   cola de snapshots (`spectators/spectator-registry.ts`); el espectador vive **fuera** de
   `socketsBySeat`, así que ningún evento de asiento o de equipo tiene camino hasta él. Ruta interna
   firmada `POST /internal/rooms/:id/spectators` para abrir/cerrar la ventana y `GET` con Bearer para
   la presencia. `spectator.chat` es el único evento de cliente que un socket de audiencia puede
   emitir; cualquier otro se rechaza antes de tocar la sala.
3. **API**: `SpectatorPolicyService` decide (pública, cruce de torneo oficial, partida de liga
   oficial, permiso del dueño, enlace firmado con vencimiento), con sanciones y bloqueos encima y la
   regla de que un jugador de la mesa no se mira a sí mismo. Cinco rutas nuevas (`spectator-access`,
   `spectator-ticket`, política, enlace y presencia) y cuotas propias por IP y por cuenta.
4. **Web**: ruta `/mesa/:id/mirar` con la vista de espectador (una columna, legible a 360 px, el
   retraso siempre en texto) y «Mirar» en el lobby, en el cuadro de torneos y en la jornada de liga.
5. **Colusión**: `CompetitionSignalsService` amplía M9b a torneos y ligas con
   `REPEATED_TOURNAMENT_PAIR`, `REPEATED_LEAGUE_PAIR`, `BENEFITS_THIRD_PARTY` y
   `ANOMALOUS_PERFORMANCE`, todas a la cola de revisión humana del panel (ADR-037). Ninguna sanciona.

### Verificación

- `game-server`: **51 pruebas** (54 contando las omitidas), entre ellas `tests/spectators.spec.ts`
  con 7 casos: el recorrido de **todos** los mensajes de un espectador en una partida real (falla
  ante cualquier carta no jugada, seña o campo privado), el retraso medido, la inyección de acciones,
  la reconexión que no saltea el retraso, los topes y el chat.
- `api`: suite completa **47 archivos / 283 pruebas** en verde, incluidas las de política de
  espectadores (7), señales de colusión (4) y cobertura de OpenAPI (3).
- `web`: **102 pruebas** (17 archivos), incluida la vista de espectador (5), donde el árbol del DOM
  no puede nombrar ninguna carta que no se haya jugado.
- **Costo medido** (`apps/game-server/scripts/perf/load-ws.mjs`, 10 salas 1v1, 3 acciones por socket,
  retraso 1 s, dos corridas el mismo día): p95 sin espectadores **3,84 / 3,64 ms**, con 100
  espectadores **3,05 / 2,46 ms** y con 300 **3,34 / 2,31 ms**; 3 900 y 11 760 snapshots emitidos.
  La audiencia no degrada el p95 de las acciones de los jugadores. El detalle y la advertencia sobre
  la memoria (no citable al KB) están en `docs/PERF.md`.
- **OpenAPI**: 0.9.0, **97 paths / 110 operaciones / 159 esquemas**, con paridad verificada contra el
  router real.

- **Accesibilidad de la vista nueva, verificada en CI**: `apps/web/e2e/m10c-espectador-a11y.spec.ts`
  arma una mesa pública con dos invitados jugando por WebSocket, abre `/mesa/:id/mirar` con un
  tercer invitado y audita axe WCAG 2.2 A/AA a **360 y 1200 px**, además de comprobar en el DOM el
  aviso de retraso, que la única carta nombrada sea una ya jugada y que el chat no tenga campo de
  texto libre. Corre como paso propio del job de auditorías. En la corrida **`46498806784`**
  (commit `f455242`) el paso **«Spectator accessibility audit»** pasó: **0 infracciones y 0
  desborde horizontal**.

### Pendiente

- Capturas 360/1200 de la vista de espectador: el script es reutilizable
  (`screenshots:m10b`), pero el sandbox no puede bajar Chromium (falta `libnss3.so`) ni tiene salida
  al CDN de Playwright, así que no se ejecutaron. La auditoría axe equivalente **sí** está en CI.
- Historial de audiencia (quién miró qué): riesgo abierto, no implementado.

---

## Etapa 4 · M11a — Comunidades, tablón, salas y equipos (2026-11-26)

Primer módulo de la Etapa 4. Entrega **social de permanencia**: un grupo al que se pertenece y se
vuelve, en contraste con la mesa (M1–M6), la cola (M4/M9b) y la competencia organizada (M10a–M10c).

### Qué se construyó

1. **Contrato (`@truco/shared`)** — `community/community.schema.ts` (roles, permisos por rol,
   `outranksCommunityRole`, límites y `TEAM_ROSTER_SIZE`) y `community/community.rest.ts`
   (contratos estrictos de todas las rutas, incluida la unión discriminada de ingreso por
   `method: 'public' | 'code' | 'link' | 'request'`). Torneos dejó de tener su copia de la
   constante de plantel: ahora reexporta `TEAM_ROSTER_SIZE` como `TEAM_SIZE`.
2. **Base (migraciones `0016`/`0017`)**: 12 tablas (`communities`, `community_members`,
   `community_bulletin_posts`, `community_rooms`, `community_room_waitlist`, `community_reports`,
   `community_audit_log`, `teams`, `team_members`, `team_invitations`, `team_stats`,
   `team_stats_jobs`), el trigger `community_members_counter_trg` como única autoridad de
   `member_count`, los chequeos de tablón (`community_bulletin_event_chk`) y los índices parciales
   de nombre activo y de equipo único por modo. `0017` reemplaza el CHECK de tipos de notificación.
3. **API**: `communities` (descubrimiento, alta, detalle, ingreso por cuatro métodos, salida,
   padrón, decisiones de solicitud, expulsión, cambio de rol, transferencia, disolución, código y
   rotación, enlace firmado, tablón, clasificación, salas con espera y equipos) más los equipos
   (creación, invitaciones, respuesta, salida, capitanía y disolución).
4. **Moderación del staff**: permiso nuevo `communities:moderate` (MODERATOR y ADMIN) con seis rutas
   de panel (listar incluyendo suspendidas y disueltas, auditoría, suspender, levantar, disolver y
   ocultar publicación), todas con **motivo obligatorio de 5–300 caracteres** y registro doble en la
   bitácora de la comunidad y en `audit_logs`.
5. **Web**: pantalla de comunidades (descubrimiento y mis comunidades), detalle con pestañas de
   tablón, miembros, clasificación, salas y equipos, y las acciones de dueño y moderador.
6. **Panel de administración**: vista «Comunidades» con filtro por estado, suspensión con motivo,
   levantamiento, disolución con confirmación por nombre, ocultamiento de publicaciones y bitácora.

### Defectos reales encontrados y corregidos en esta entrega

Los cinco se encontraron con tests, no en revisión a ojo:

1. **Cupo contado dos veces.** El servicio sumaba el lugar con `UPDATE` y el trigger
   `community_members_counter_trg` lo sumaba de nuevo: una comunidad de cupo 2 rechazaba al segundo
   miembro. Ahora el contador lo mueve **sólo** el trigger (ADR-038).
2. **Deadlock por segunda conexión.** La verificación del cupo abría otra conexión mientras la
   transacción tenía un `FOR UPDATE` sobre la misma fila. Los conteos ahora aceptan el `tx` de la
   transacción en curso.
3. **Espera de sala comprobada tarde.** El tope de la espera se miraba **después** del `INSERT`; ahora
   se mira antes y dentro de la transacción con el cerrojo de fila.
4. **Ingreso silencioso a una comunidad privada.** `method: 'public'` sobre una privada creaba una
   solicitud sin decírselo al jugador; ahora devuelve **403** y sólo `request` pide aprobación.
5. **Nombre de tabla inexistente.** El servicio referenciaba `communityAuditLogTable`; el export real
   es `communityAuditTable`. Lo detectó el arranque de la app, no el typecheck.

Además, el arranque de la API falló por dos motivos encadenados que conviene registrar porque
volverán a aparecer: importar `AdminModule` desde otro módulo **duplica los controladores** y Fastify
rechaza las rutas repetidas; y el módulo nuevo tiene que proveer explícitamente `ADMIN_RUNTIME_CONFIG`,
`AdminRepository`, `PasswordHasher`, `AdminAuthService` y `AuditRepository` (este último **no** lo
exporta `AuditModule`). Y `audit_logs.actor_id` tiene clave foránea a `users`: el actor se registra
con `admin.userId`, no con `admin.adminId`.

### Verificación

| Comprobación                                                 | Resultado                                      |
| ------------------------------------------------------------ | ---------------------------------------------- |
| `@truco/shared` (esquemas, permisos, contratos)              | **213 / 213**                                  |
| API comunidades                                              | **27 / 27** (`communities.spec`, `teams.spec`) |
| Política de contenido                                        | **10 / 10** (`content-policy.spec`)            |
| Administración de comunidades                                | **9 / 9** (`communities-admin.spec`)           |
| OpenAPI (paridad con el router y con `docs/openapi.v1.json`) | **3 / 3** + spec de paridad de M3              |
| Arranque de la app con ligas (`leagues-boot`)                | **5 / 5**                                      |
| Web (pantallas de comunidad)                                 | **107 / 107**                                  |
| `tsc` de web y de admin                                      | limpio                                         |
| `pnpm --filter @truco/web run build`                         | OK                                             |

| `pnpm typecheck` (monorepo) | **12 / 12** |
| `pnpm build` (monorepo) | **7 / 7** |
| Suite completa de la API | **333 passed, 8 skipped, 0 failed** |
| `pnpm lint`, `pnpm format:check`, escaneo de secretos, regla 13 | limpios |

**OpenAPI**: 0.9.0, **130 paths / 149 operaciones / 206 esquemas**.

Dos defectos de **proceso** que costaron una corrida de CI cada uno y están anotados como ISSUE-013 y
ISSUE-014:

- El commit de la API agregó rutas y esquemas sin regenerar `docs/openapi.v1.json`, y lo detectó el
  spec de paridad de M3 (no el de OpenAPI, que valida el router). La regeneración es
  `npx tsx scripts/generate-openapi.mjs` dentro de `apps/api`, **después de compilar**, porque el
  script lee `dist/`.
- La moderación registraba al actor con `admin.adminId`, un campo que `AdminPrincipal` no tiene. Los
  **9** tests pasaban porque Vitest no chequea tipos y el valor quedaba en `undefined` dentro del
  JSON; lo que falló fue `tsc` dentro de `pnpm build`, y con él **cinco** jobs de CI. Se corrigió a
  `adminUserId: admin.userId`. **`vitest run` no reemplaza a `pnpm typecheck`.**

### Pendiente de esta entrega

- **Reportes dentro de la comunidad**: la tabla `community_reports` existe con su deduplicación, pero
  no hay ruta que la conecte con la cola del panel desde la web. Es la pieza que falta para que la
  moderación del UGC sea completa.
- **Las salas no abren mesa**: la espera se gestiona con tope y cerrojo, pero «entrar a jugar» todavía
  no llama a `LobbyService.createTable`; la integración queda para la próxima entrega.
- **Precálculo de estadísticas de equipo**: hoy `team_stats` se recalcula al consultar; la tabla
  `team_stats_jobs` está creada para el job que lo precalcule.
- **Capturas 360/1200** de las pantallas nuevas: mismo límite del sandbox que en M10c (sin Chromium).
- **Sin prueba de carga** de las comunidades: no hay escenario en `load-ws.mjs` para muchas
  comunidades activas con tablón.
