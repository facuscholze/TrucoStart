# Protocolo de Eventos WebSocket (`Socket.IO`) — `@truco/game-server`

> **Estado:** eventos de juego implementados y verificados en **M2** (`@truco/shared` + `@truco/game-server`); canal social aislado implementado en **M9a** (§8.1); ciclo durable de rating competitivo M9b (§9.1); proyección de progresión persistente M9c (§9.2), sin broadcasts públicos nuevos.

## 1. Transporte y Autenticación de Handshake

- **Canal único Socket.IO:** evento de transporte `"envelope"` en ambos sentidos (`client -> server` y `server -> client`).
- **Autenticación obligatoria en middleware (`io.use`):**
  - El cliente envía un ticket firmado HMAC-SHA256 (`WsAuthTicketClaims`) en `socket.handshake.auth.token` o cookie HttpOnly `truco_ws_ticket`.
  - Estructura firmada (`verifyWsAuthTicket(token, SESSION_SECRET)`):
    ```json
    {
      "userId": "u-2v2-facu",
      "sessionId": "sess-2v2-facu-000",
      "nickname": "Facu",
      "isGuest": false,
      "exp": 1794603600000
    }
    ```
  - Si falta el token, la firma no coincide o `exp <= now`, el handshake se rechaza con `Error("UNAUTHORIZED")` antes de abrir la sesión WS.

---

## 2. Envelope Obligatorio (`WsEnvelopeSchema`)

Todo mensaje entrante y saliente se valida con Zod contra `WsEnvelopeSchema`:

```json
{
  "eventId": "019a7e40-0000-7000-8000-000000000001",
  "seq": 14,
  "ts": 1794600000000,
  "type": "game.cardPlayed",
  "payload": {}
}
```

- `eventId`: identificador único (`8..128` caracteres) usado para **idempotencia** en comandos de cliente (un `eventId` ya procesado por la sala se ignora sin duplicar efectos) y trazabilidad en errores (`refEventId`).
- `seq`: entero monótono creciente asignado por `RoomActor` para todos los eventos persistidos de una sala (`1, 2, 3, ...`).
- `ts`: marca de tiempo Unix en milisegundos.
- `type`: nombre tipado del evento (`ClientEventType` o `ServerEventType`).
- `payload`: objeto validado estrictamente contra el esquema Zod específico del `type`.

---

## 3. Rate Limiting por Conexión y Categoría (`WsConnectionRateLimiter`)

Cada socket autenticado posee ventanas deslizantes independientes (`windowMs` por defecto `10_000 ms`):

| Categoría      | Eventos incluidos                                                            | Límite por ventana (por defecto)  | Variable de entorno          |
| -------------- | ---------------------------------------------------------------------------- | --------------------------------- | ---------------------------- |
| `action`       | `game.playCard`, `game.call`, `game.respond`, `game.foldHand`, `game.signal` | `30`                              | `RATE_LIMIT_WS_ACTION_MAX`   |
| `chat`         | `chat.quick`                                                                 | `8`                               | `RATE_LIMIT_WS_CHAT_MAX`     |
| `table`        | `table.join`, `table.leave`, `table.ready`, `game.rejoin`                    | `15`                              | `DEFAULT_WS_TABLE_EVENT_MAX` |
| Total conexión | Suma de todas las categorías                                                 | `max(action + chat + table, ...)` | —                            |

Cuando se supera cualquier límite, el servidor responde `type: "error"` con `code: "RATE_LIMITED"` sin invocar al `RoomActor`.

---

## 4. Eventos Cliente → Servidor (`ClientMessageSchema`)

### `table.join`

Une al usuario autenticado a una sala (o la inicializa si es el primer ocupante). Verifica que el usuario no tenga otra sala activa (`CONFLICT` en caso contrario).

```json
{
  "roomId": "mesa-2v2-amigos",
  "mode": "2v2",
  "rulesetCode": "ar-corto-15-v1",
  "turnTimeoutMs": 30000,
  "preferredSeat": 0
}
```

### `table.leave`

Retira al jugador de la sala. Si la sala está `WAITING`, libera el asiento; si está `IN_GAME`, aplica abandono inmediato (`SYSTEM_ABANDON`) otorgando la partida al equipo rival.

```json
{ "roomId": "mesa-2v2-amigos" }
```

### `table.ready`

Marca o desmarca el estado de listo (`ready`) del asiento. Cuando **todos** los asientos requeridos (`2` en `1v1`, `4` en `2v2`) están ocupados y con `ready: true`, la sala transiciona atómicamente a `IN_GAME`, genera la semilla CSPRNG y emite `table.state`, `game.started`, `game.dealt` y `game.turn`.

```json
{ "roomId": "mesa-2v2-amigos", "ready": true }
```

### `game.playCard`

Juega una carta de la mano propia identificada por `CardId` (`"${rank}-${suit}"`).

```json
{ "roomId": "mesa-2v2-amigos", "cardId": "1-espadas" }
```

### `game.call`

Realiza un canto de Envido (`ENVIDO`, `REAL_ENVIDO`, `FALTA_ENVIDO`), Flor (`FLOR`, `CONTRAFLOR`, `CONTRAFLOR_AL_RESTO`) o Truco (`TRUCO`, `RETRUCO`, `VALE_CUATRO`).

```json
{ "roomId": "mesa-2v2-amigos", "type": "ENVIDO" }
```

### `game.respond`

Responde a un canto pendiente (`QUIERO`, `NO_QUIERO`, `SUBIR`, `CON_FLOR_QUIERO`, `ACHICO`). En 2v2 por defecto (`responderSelectionMode: "NEXT_IN_TURN"`), solo el rival que juega inmediatamente después en el orden de turno está habilitado para responder.

```json
{
  "roomId": "mesa-2v2-amigos",
  "call": "TRUCO",
  "answer": "SUBIR",
  "raiseTo": "RETRUCO"
}
```

### `game.foldHand`

El jugador en turno se va al mazo (`FOLD_HAND`).

```json
{ "roomId": "mesa-2v2-amigos" }
```

### `game.signal`

Envía una seña del catálogo oficial (`signals.json`, p. ej. `guino_ojo`, `cejas_arriba`, `morder_labio`) visible **únicamente** para su propio equipo.

```json
{ "roomId": "mesa-2v2-amigos", "signalId": "guino_ojo" }
```

### `chat.quick`

Envía una frase rápida predefinida del catálogo rioplatense (`QUICK_CHAT_PHRASES`, p. ej. `buenas`, `quiero_vale_cuatro`, `bien_jugado`). No existe texto libre en MVP para prevenir abuso.

```json
{ "roomId": "mesa-2v2-amigos", "phraseId": "buenas" }
```

### `game.rejoin`

Reconecta a un jugador desconectado validando su `sessionId` y sincronizando desde `lastSeq`.

```json
{
  "roomId": "mesa-2v2-amigos",
  "sessionId": "sess-2v2-nico-002",
  "lastSeq": 12
}
```

---

## 5. Eventos Servidor → Cliente (`ServerEnvelopeSchema`) y Audiencia

Cada evento persistido incluye una audiencia estricta (`ALL`, `SEAT(i)` o `TEAM(t)`). **Jamás** se transmite `GameState` crudo ni `internalPrngState`: toda vista proviene de `viewFor(state, seat)` y las señas pasan por `projectEventsForSeat`.

| Evento                | Audiencia                  | Descripción y campos clave                                                                                                                                                                        |
| --------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `table.state`         | `ALL`                      | Estado público de sala (`WAITING` / `IN_GAME` / `FINISHED`), `mode`, `rulesetCode`, `turnTimeoutMs`, asientos (`seat`, `team`, `userId`, `nickname`, `ready`, `connected`) y `matchId`.           |
| `game.started`        | `ALL`                      | Inicio de partida: `matchId`, `rulesetCode`, `targetScore`, `seats` y compromiso criptográfico `seedCommitment` (`SHA-256` hex de 64 chars). **No** incluye `seedReveal`.                         |
| `game.dealt`          | `SEAT(i)`                  | Reparto privado al inicio de cada mano: `handNumber`, `manoSeat`, `mySeat`, `myCards` (solo las 3 cartas de `i`) y `view: viewFor(state, i)`.                                                     |
| `game.turn`           | `SEAT(i)` / `ALL`          | Cambio de turno activo (`seat`, `responderTeam`, `deadline`, `warningAt`, `view: viewFor(state, i)`). Cuando resta ~30 % del tiempo se emite aviso previo (`isWarning: true`, audiencia `ALL`).   |
| `game.cardPlayed`     | `ALL`                      | Carta jugada en la mesa (`handNumber`, `roundIndex`, `seat`, `team`, `card`) y `roundEnded` opcional (`winnerTeam`, `winningSeat`, `isParda`).                                                    |
| `game.callMade`       | `ALL`                      | Canto anunciado (`family`: `ENVIDO` \| `FLOR` \| `TRUCO`, `bid`, `seat`, `team`, `cancelledPendingTruco`).                                                                                        |
| `game.callResolved`   | `ALL`                      | Resolución de canto (`family`, `accepted`, `winningTeam`, `winningSeat`, `winningScore`, `pointsAwarded`, `responderSeat`).                                                                       |
| `game.signalSent`     | `SEAT(i)` del mismo `team` | Seña de equipo (`handNumber`, `seat`, `team`, `signalId`). Verificada con `projectEventsForSeat`; **jamás** se envía ni se reenvía en replay al equipo rival.                                     |
| `game.scoreUpdated`   | `ALL`                      | Actualización del marcador (`team`, `delta`, `newScore`, `reason`).                                                                                                                               |
| `game.handEnded`      | `ALL`                      | Cierre de mano (`handNumber`, `winnerTeam`, `pointsAwarded`, `reason`).                                                                                                                           |
| `game.ended`          | `ALL`                      | Fin de partida (`matchId`, `winnerTeam`, `scoresByTeam`, `reason`, `seedCommitment` y revelación `seedReveal`).                                                                                   |
| `game.resync`         | `SEAT(i)` (directo)        | Sincronización completa al reconectar con `lastSeq = 0` o fuera de ventana (`matchId`, `seedCommitment`, `turnDeadline`, `view: viewFor(state, i)`).                                              |
| `player.disconnected` | `ALL`                      | Notifica desconexión de un asiento durante `IN_GAME` e informa `graceDeadline` (`now + RECONNECT_GRACE_MS`, 45 s por defecto).                                                                    |
| `player.reconnected`  | `ALL`                      | Confirma que el asiento reconectó dentro de la ventana de gracia y cancela su temporizador de abandono.                                                                                           |
| `chat.quickMessage`   | `ALL`                      | Mensaje rápido validado (`seat`, `nickname`, `phraseId`, `text`).                                                                                                                                 |
| `error`               | Socket emisor              | Error estructurado (`code`: `UNAUTHORIZED` \| `FORBIDDEN` \| `VALIDATION_ERROR` \| `RULE_VIOLATION` \| `INVALID_STATE` \| `ROOM_FULL` \| `CONFLICT` \| `RATE_LIMITED`, `message`, `refEventId?`). |

---

## 6. Temporizadores, Reconexión y Recuperación ante Crash

1. **Temporizador de turno (`TURN_TIMEOUT_MS`, 30 s por defecto):**
   - Al 70 % del tiempo transcurrido emite `game.turn` con `isWarning: true`.
   - Al vencer `deadline`, ejecuta `SYSTEM_TIMEOUT` en el motor (`FOLD_HAND` o `PLAY_LOWEST_CARD` según `RuleSet.system.timeoutOnTurn`).
2. **Desconexión y ventana de gracia (`RECONNECT_GRACE_MS`, 45 s por defecto):**
   - Al desconectarse un socket durante `IN_GAME`, la sala emite `player.disconnected` con `graceDeadline` y agenda un temporizador de gracia.
   - Si el jugador envía `game.rejoin` con el `sessionId` original antes de `graceDeadline`:
     - Si `lastSeq > 0` y existen eventos en el log (`loadRoomEventsAfter(roomId, lastSeq)`), el servidor filtra únicamente los eventos cuya `EventAudience` sea visible para su asiento/equipo y los reproduce en orden de `seq`.
     - Si `lastSeq === 0` (p. ej. recarga completa de pestaña), envía `game.resync` con `viewFor(state, seat)`.
     - Cancela el temporizador de gracia y difunde `player.reconnected`.
   - Si vence `graceDeadline` sin reconexión, aplica `SYSTEM_ABANDON`, adjudica la partida al equipo rival y libera los bloqueos de sala activa.
3. **Persistencia tras cada acción y recuperación tras caída del proceso:**
   - Antes de emitir sobres por socket, `RoomActor` ejecuta `store.saveRoomStateAndEvents(snapshot, events)` guardando la semilla cifrada con **AES-256-GCM** (`encryptedSeed`).
   - Si el proceso cae abruptamente, al expirar el lease (`claimRoomOwner`) cualquier instancia saludable de `game-server` recupera `RoomActor.recoverFromSnapshot`, descifra la semilla en memoria, rearma temporizadores y atiende `game.rejoin` sin perder la mano en curso.

---

## 7. Verificación Pública de Commit-Reveal (Fair Play)

Cualquier cliente o auditor externo puede verificar al finalizar la partida (`game.ended`):

1. **Integridad del compromiso:**
   $$\operatorname{SHA-256}(\text{"truco-v1:"} \parallel \text{seedReveal}) \stackrel{?}{=} \text{seedCommitment}$$
2. **Reproducibilidad determinista del mazo:**
   Inicializando `createRngFromSeedHex(seedReveal)` (`HMAC-SHA256` en modo contador big-endian de 64 bits proyectado a precisión IEEE-754 de 53 bits) y llamando a `createGame(ruleset, seats, rng)`, se obtiene exactamente el mismo reparto inicial de cartas de la partida.

---

## 8. Namespace WebSocket de Lobby (`/lobby` en `apps/api`) — Módulo M4

El tráfico en tiempo real del lobby corre en un namespace Socket.IO **estrictamente separado** (`/lobby`, servido por `apps/api`) respecto del servidor de partidas (`apps/game-server`):

- **Autenticación de handshake:** acepta `auth.token` (ticket efímero single-use emitido por `POST /v1/auth/ws-ticket` con verificación de `jti` único) o cookie `truco_access` válida. Conexiones anónimas o al namespace raíz `/` de `apps/api` son rechazadas (`UNAUTHORIZED` / `NAMESPACE_FORBIDDEN`).
- **Garantía de cero filtraciones:** todos los broadcasts públicos pasan por `PublicLobbyTableSummarySchema` (`.strict()`). **Jamás** se emite evento alguno sobre mesas `PRIVATE` ni campos privados del jugador (`userId`, `ownerId`, `email`, `sessionId`, `joinCode`, `inviteToken`).

| Evento Servidor → Cliente | Destinatario                                        | Payload ejemplar                                                                                                                                                                                                                                                                                 |
| ------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lobby.snapshot`          | Socket recién conectado                             | `{ "tables": [ /* PublicLobbyTableSummary[] */ ] }`                                                                                                                                                                                                                                              |
| `lobby.tableUpsert`       | Todos en `/lobby` (solo mesas `PUBLIC`)             | `{ "table": { "id": "019a8d80-...", "mode": "2v2", "rulesetCode": "ar-sin-flor-v1", "targetScore": 30, "flor": false, "turnTimeoutMs": 25000, "status": "WAITING", "ownerNickname": "ManoBrava", "occupiedSeats": 2, "maxSeats": 4, "seats": [...], "createdAt": "2026-11-13T16:12:00.000Z" } }` |
| `lobby.tableRemoved`      | Todos en `/lobby` (solo mesas `PUBLIC`)             | `{ "tableId": "019a8d80-..." }`                                                                                                                                                                                                                                                                  |
| `matchmaking.matched`     | Sala privada `user:<userId>` del jugador emparejado | `{ "tableId": "019a8d85-...", "roomId": "019a8d85-...", "mode": "1v1", "rulesetCode": "ar-standard-v1", "seat": 0, "team": 0 }`                                                                                                                                                                  |

---

### 8.1 Canal social aislado de `/lobby` — M9a

La PWA puede solicitar el mismo namespace con el ticket single-use `POST /v1/auth/ws-ticket` y `auth: { token, purpose: 'social' }`. El socket se une únicamente a la sala privada `user:<userId>`: no recibe `lobby.snapshot`, `lobby.tableUpsert` ni `lobby.tableRemoved`. Estos eventos sociales son eventos Socket.IO tipados directamente (no el envelope de juego) y no contienen estado de mesa ni datos de cartas.

| Evento                | Dirección / audiencia                            | Payload y garantía                                                                                                                                                                                                                                                        |
| --------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `social.notification` | API → sockets de `user:<recipientId>` únicamente | `SocialNotificationItem` validado: `id`, `type`, actor opcional, referencia, mesa y fechas de lectura. Tipos: solicitudes, invitaciones a mesa/desafíos y sus resultados. Nunca se emite al namespace público.                                                            |
| `social.presence`     | API → amigos elegibles o audiencia `ALL`         | `{ userId, status: ONLINE\|IN_GAME\|OFFLINE, visible, observedAt }`. `ALL` excluye al propio usuario y a cualquier usuario bloqueado por cualquiera de las dos partes; `FRIENDS` se limita a amistades aceptadas y `NOBODY` limpia el estado previo con `visible: false`. |
| `social.ping`         | API → cada socket conectado                      | Señal cada 15 s para sostener la presencia.                                                                                                                                                                                                                               |
| `social.heartbeat`    | Cliente → API                                    | Renueva el lease del socket autenticado; la presencia expira tras 45 s sin heartbeat.                                                                                                                                                                                     |
| `social.pong`         | API → socket emisor                              | Confirma conexión/heartbeat con `serverAt`.                                                                                                                                                                                                                               |

Las notificaciones se guardan por usuario y se leen con `/v1/social/notifications`; la emisión WebSocket es sólo una señal de actualización. Cambiar la visibilidad de presencia limpia de inmediato la caché de los destinatarios previos. Los bloqueos prevalecen incluso cuando la persona elige presencia `ALL`.

## 9. Eventos Asíncronos de Ciclo de Vida (`apps/game-server -> BullMQ -> apps/api`)

`apps/game-server` **nunca escribe en PostgreSQL** (`ADR-017`). Publica eventos validados con `MatchLifecycleEventSchema` en la cola BullMQ `truco-match-lifecycle` consumidos por `MatchPersistenceService` en `apps/api`:

1. `match.started` (mesas normales): marca `tables.status = 'IN_GAME'` y actualiza `/lobby` si la mesa es pública. La práctica no emite este evento y conserva la mesa privada fuera del lobby.
2. `table.seatVacated`: libera asiento inactivo en `WAITING` (transfiriendo propiedad o cerrando mesa huérfana).
3. `match.completed`: ejecuta una **única transacción PostgreSQL** idempotente por `matchId` que inserta `matches`, `match_players` y `match_events` y desactiva `table_seats.is_active`. En mesas normales también marca `tables.status = 'FINISHED'`; en práctica conserva el estado privado/efímero para permitir revancha, pero libera el candado de mesa activa.
4. `room.expired`: el `game-server` destruyó la sala por inactividad (`IDLE_ROOM_TTL_MS`, `10 min` por defecto, barrido cada `IDLE_ROOM_SWEEP_MS`). `apps/api` deja la fila consistente: `WAITING`/`IN_GAME` -> `CLOSED` y `FINISHED` se conserva, ambos con `closedReason = 'IDLE_TIMEOUT'`, desactivando además todos los asientos y removiendo la mesa del `/lobby`. Una sala con al menos un socket conectado nunca se barre.

Una partida de práctica finalizada sí emite `match.completed` con `practice: true` y `hasBots: true` para persistir el resultado y procesar progresión reducida. Como los asientos bot no se incluyen en `players`, el contrato admite un humano en una práctica; si todos los asientos son bots al terminar, no se emite un resultado sin participantes humanos.

### 9.1 Ciclo post-partida de ratings competitivos — M9b

M9b no agrega eventos WebSocket públicos: el cálculo usa el mismo ciclo de vida durable `match.completed` y la API REST documentada en `API.md`.

1. `match.started` fija `tables.competitive_season_id` bajo bloqueo transaccional. Si `match.completed` llega primero, la API captura la temporada activa dentro de la transacción de persistencia; un `match.started` atrasado no reabre una partida ya finalizada.
2. Después de confirmar `matches` y `match_players`, `MatchPersistenceService` llama `RatingsService.processMatch(matchId)`. El trabajo vuelve a leer la partida desde PostgreSQL y sólo califica encuentros terminados de una mesa competitiva, con composición humana válida y sin bots. Casuales, práctica, partidas con bots o asientos inválidos quedan excluidos.
3. El trabajo bloquea los perfiles en orden canónico y calcula Glicko-2 por `(seasonId, mode, userId)`. En 2v2 cada jugador compara por separado con los dos rivales; no se divide ni se copia un delta de equipo. Un abandono se registra como derrota.
4. Una transacción escribe perfiles, deltas por jugador, agregados semanales/mensuales, contadores de rivales, evidencia antiabuso, `rating_jobs(match_id)` y `rating_redis_outbox(match_id)` juntos. La clave primaria de `rating_jobs` hace idempotente el procesamiento por partida.
5. El outbox proyecta puntuaciones absolutas a los sorted sets Redis global/semanal/mensual. Si Redis no está disponible, el outbox queda pendiente; el mantenimiento de la API vuelve a intentar proyectarlo cada 30 segundos. PostgreSQL conserva la fuente de verdad y el ranking puede reconstruirse; las lecturas también tienen fallback a PostgreSQL.

Los reintentos del consumidor de `match.completed` son seguros: primero se confirma la partida; un fallo posterior no duplica la actualización de rating y la proyección pendiente se reintenta desde el outbox durable.

### 9.2 Progresión y economía simbólica — M9c

M9c no agrega tipos de envelope ni broadcasts WebSocket públicos. La progresión se proyecta del lado de `apps/api` a partir de datos durables:

1. `match.completed` persiste primero `matches`, `match_players` y `match_events`; `MatchPersistenceService` llama después a `ProgressionService.processCompletedMatch(matchId)`. El servicio vuelve a leer la partida y los participantes desde PostgreSQL, por lo que ignora progreso enviado por clientes.
2. Un recibo único `(user_id, idempotency_key)` en `progression_xp_entries`, junto con las claves únicas del libro mayor, logros, misiones y notificaciones, hace seguros los reintentos at-least-once. XP, perfil y recompensas se aplican en transacción.
3. `game.cardPlayed` ya persistido alimenta los contadores de cartas. El guardado de `tutorial_progress` sincroniza los logros tutoriales a partir de IDs de lecciones permitidos por el esquema compartido.
4. Los topes diarios separan partidas humanas, bots/práctica y bonos; las asignaciones de misión son deterministas por usuario y período UTC. Las misiones se reclaman por REST y sólo se conceden una vez.
5. Notificaciones y saldos se leen por `GET /v1/me/progression`; leer una notificación usa `POST /v1/me/progression/notifications/:id/read`. La conexión social existente no envía XP, saldo ni payload de progresión a salas públicas.
6. Práctica y partidas con bots pueden dar recompensas reducidas mediante `botMatchXp`, `botDailyXpCap`, `botMatchCoins` y `botDailyCoinCap`. `matches.is_practice` excluye la práctica del historial/estadísticas públicas, y ni la práctica ni los bots califican en Glicko-2.

`VIRTUAL_COIN` sólo desbloquea cosméticos visuales; las restricciones de PostgreSQL fuerzan `has_economic_value=false`, `player_transfers_enabled=false` y `money_purchases_enabled=false`. El saldo es la suma del libro mayor inmutable: correcciones administrativas agregan un asiento compensatorio con motivo, actor, sesión, IP y auditoría, nunca editan/eliminan el original. Los cosméticos tampoco afectan reglas ni matchmaking.

### 9.3 Torneos — M10a

M10a tampoco agrega envelopes WebSocket públicos. El ciclo del torneo vive en `apps/api` y se apoya en tres piezas durables: el barrido de mantenimiento, el `match.completed` que ya existe y el libro de notificaciones de M9a.

1. **Barrido de mantenimiento.** Periódicamente, dentro de la API, cada torneo vencido avanza de estado: cierra la inscripción al llegar `registration_closes_at`, abre el check-in, arranca el torneo cuando vence `check_in_closes_at` (armando el cuadro con quienes hicieron check-in y marcando ausentes a los demás) y cierra cruces cuyo `deadline_at` pasó sin que ambos se presentaran. El barrido es idempotente: sólo actúa sobre torneos cuyo estado y plazos lo habilitan.
2. **`match.completed`.** Si la partida pertenece a un torneo, la API resuelve el cruce con el ganador del resultado, avanza la llave y cierra el torneo si ya no quedan cruces pendientes. El avance es idempotente por `matchId`: un reintento del consumidor no duplica el avance ni vuelve a pagar premios.
3. **Byes.** Al armar el cuadro, los cruces cuyos dos lados se conocen sin jugar (bye y sus consecuencias) se escriben ya resueltos. Después se propaga lo que quedó `READY`; nadie espera un resultado que no existe.
4. **Sala de juego.** Cada cruce `READY` tiene `room_id` de una sala aprovisionada por el flujo existente (M4/M5a). El jugador entra por `/mesa/:roomId`. Los cruces de torneo nunca se completan con bots.
5. **Rating.** Las partidas de torneo se persisten con la marca de no competitivas: no pasan por Glicko-2 ni por rankings (ADR-030).
6. **Premios.** Al terminar el torneo se pagan una sola vez por posición, con asiento inmutable en `wallet_transactions` e `idempotencyKey = "tournament:<id>:prize:<posición>"`. Un torneo cancelado no paga nada.

#### Notificaciones M9a

Dos tipos nuevos, que se entregan por el mismo libro de notificaciones y respetan su regla de un aviso por `(usuario, tipo, referencia)`:

| Tipo                       | Cuándo                                           | `payload`                                             |
| -------------------------- | ------------------------------------------------ | ----------------------------------------------------- |
| `TOURNAMENT_ROUND_STARTED` | El torneo arranca y la primera ronda queda lista | `{ tournamentId, round }`                             |
| `TOURNAMENT_MATCH_READY`   | Un cruce pasa a `READY` con sala aprovisionada   | `{ tournamentId, tournamentMatchId, bracket, round }` |

`referenceId` es el `tournamentId` en ambos casos. La deduplicación usa la clave del torneo, la ronda o el cruce, así que un reintento del barrido no genera un segundo aviso. Un cruce que se resuelve por incomparecencia no genera `TOURNAMENT_MATCH_READY`.

### 9.4 Ligas por temporada — M10b (entrega 2)

Las ligas tampoco agregan envelopes WebSocket públicos: el ciclo vive en `apps/api` y se apoya en
las mismas tres piezas que los torneos —barrido de mantenimiento, `match.completed` y el libro de
notificaciones de M9a—. Lo que cambia es qué dispara cada paso.

1. **Arranque.** Cuando vence la inscripción (`registration_closes_at`), el barrido pasa la liga a
   `ACTIVE` y arma el calendario. Es el mismo camino que el arranque manual del organizador, así que
   no hay dos implementaciones del calendario.
2. **Apertura de jornada.** La jornada `SCHEDULED` cuyo `starts_at` llegó pasa a `OPEN` y sus
   partidas pasan de `SCHEDULED` a `READY` en la **misma transacción**. Después del commit —y sólo
   si el commit salió bien— se aprovisionan las salas y se avisa: si el aprovisionamiento falla, la
   partida queda `READY` sin sala y el siguiente barrido la reintenta.
3. **Cierre de jornada.** La jornada `OPEN` cuyo `deadline_at` venció se cierra y sus partidas sin
   arrancar quedan `FORFEITED` con `DOUBLE_NO_SHOW`, sin ganador. El cierre manual del panel define
   también lo que no venció: después de cerrar, esa jornada ya no se juega.
4. **Cierre de temporada.** `leagues_to_close` incluye las ligas `ACTIVE` cuya temporada venció; el
   cierre automático usa el mismo `closeSeason` que el panel, con la liga bloqueada y todo en una
   transacción (ADR-035).
5. **`match.completed`.** Si la partida es de liga, la API resuelve el cruce con el resultado de la
   mesa y actualiza la tabla. Las partidas de liga se persisten con `is_competitive = false`: no
   pasan por Glicko-2 ni por rankings (ADR-034).
6. **Premios.** Al cerrar la temporada se acreditan una sola vez por posición con asiento inmutable
   en `wallet_transactions` e `idempotencyKey = "league:<liga>:prize:<posición>:<usuario>"`. No se
   premia a quien no jugó (`playedReal = 0`).

#### Notificaciones M9a

Los tres tipos ya estaban definidos en el esquema y en la migración de tipos; la entrega 2 agregó la
emisión de `LEAGUE_MATCH_PENDING`, que faltaba.

| Tipo                     | Cuándo                                        | `referenceId` | Clave de deduplicación             |
| ------------------------ | --------------------------------------------- | ------------- | ---------------------------------- |
| `LEAGUE_ROUND_OPEN`      | La jornada abre y sus partidas quedan `READY` | `leagueId`    | `league-round:<liga>:<jornada>`    |
| `LEAGUE_MATCH_PENDING`   | La partida tiene sala aprovisionada           | `leagueId`    | `league-match:<partida>:<usuario>` |
| `LEAGUE_SEASON_FINISHED` | La temporada cierra (con o sin campeón)       | `leagueId`    | `league-season:<liga>`             |

El aviso de partida pendiente sale **después** de que la sala existe: avisar antes mandaría al
jugador a una mesa que todavía no se puede abrir. Un barrido repetido no duplica ninguno de los tres
avisos, porque `social_notifications` tiene único por `(usuario, tipo, reference_id)` y la inserción
usa `onConflictDoNothing`.

---

## Comunidades y equipos (M11a)

Las comunidades no introducen un bus de eventos ni un worker propio: **reutilizan la cola de
notificaciones sociales de M9a** (`social_notifications` + `lobby.social.notification`). Eso evita
dos bandejas para el jugador y dos formas de marcar leído.

### Tipos nuevos

| Tipo                         | Cuándo                               | `referenceId`  | Payload                                  |
| ---------------------------- | ------------------------------------ | -------------- | ---------------------------------------- |
| `COMMUNITY_REQUEST_APPROVED` | Un moderador aprueba una solicitud   | `communityId`  | `communityId`, `communityName`           |
| `COMMUNITY_REQUEST_REJECTED` | Un moderador rechaza una solicitud   | `communityId`  | `communityId`, `communityName`, `reason` |
| `COMMUNITY_ROLE_CHANGED`     | El dueño cambia el rol de un miembro | `communityId`  | `communityId`, `communityName`, `role`   |
| `TEAM_INVITATION_RECEIVED`   | El capitán invita a un jugador       | `invitationId` | `teamId`, `teamName`, `mode`             |
| `TEAM_INVITATION_ACCEPTED`   | El invitado acepta                   | `invitationId` | `teamId`, `teamName`, `userId`           |

Migración de tipos: `apps/api/drizzle/0017_m11a_community_notification_types.sql` (reemplaza el
CHECK igual que 0012 y 0015).

### Por qué el rol va en el `payload` y no en la referencia

`social_notifications.reference_id` es `uuid` y tiene clave foránea lógica con el recurso. El rol
(`MODERATOR`/`MEMBER`) **no es un uuid**: va en el `payload`. La referencia es la comunidad, así que
la deduplicación `(usuario, tipo, referencia)` evita avisar dos veces la misma aprobación, pero sí
permite avisar un cambio de rol posterior (el tipo es distinto).

### Emisión en vivo, sin perder el aviso

La notificación se **persiste** y después se emite por WebSocket, en ese orden:

1. `INSERT … ON CONFLICT DO NOTHING` en `social_notifications`. Si ya existía, no se emite nada.
2. `lobby.emitSocialNotification(usuario, evento)`.

Si el jugador está desconectado, el evento en vivo se pierde pero la fila queda: al abrir la bandeja
aparece. Es la misma garantía que usan torneos y ligas.

### Eventos que **no** se emiten

- **Ingreso a la comunidad**: no se avisa al dueño. Un grupo de 50 personas generaría 50 avisos por
  día y la bandeja dejaría de ser útil; el padrón y el contador ya lo muestran.
- **Publicación en el tablón**: se consulta al abrir la comunidad, no se empuja. Evita que una
  comunidad activa sature la bandeja de todos sus miembros.
- **Salida de un miembro**: visible en el padrón, sin aviso.

Estas tres decisiones están en ADR-039 con su motivo; si más adelante se quiere un «resumen diario»,
va por otro camino (push por lote), no por esta cola.

### Efectos en las estadísticas

No hay evento de «resultado» para la clasificación interna ni para las estadísticas de equipo: ambas
se **derivan** de `matches`/`match_players` al consultarlas. Un evento de resultado sería una segunda
fuente de verdad que puede desincronizarse (y una puerta para que un cliente «declare» un resultado).
