# Contratos API REST (`/v1`)

> **Especificación OpenAPI 3.1.0:** servida en vivo en `GET /v1/openapi.json` y versionada en `docs/openapi.v1.json` (verificada automáticamente contra deriva en Vitest).

---

## 1. Convenciones globales

- **Prefijo base:** `/v1`
- **Modelo de autenticación HTTP:** cookies `HttpOnly; Secure; SameSite=Lax`:
  - `truco_access` (`Path=/`, TTL `900 s` / 15 min): cookie de acceso firmada con HMAC-SHA256 (`access-v1:<SESSION_SECRET>`) y verificada contra estado vivo de sesión y cuenta en PostgreSQL.
  - `truco_refresh` (`Path=/v1/auth`, TTL `2592000 s` / 30 días): token opaco CSPRNG (32 bytes base64url; solo su hash `SHA-256` se almacena en `sessions.refresh_hash`). Rota en cada `POST /v1/auth/refresh` dentro de `family_id`; si se reutiliza un token ya rotado, se revoca **toda la familia de sesiones** (`REUSE_DETECTED`) y se registra en `audit_logs`.
  - **Requisito de despliegue (`SameSite=Lax`):** `apps/web`, `apps/admin` y `apps/api` deben compartir el mismo **sitio registrable (`eTLD+1`)** —por ejemplo `app.truco.ar`, `admin.truco.ar` y `api.truco.ar` con `COOKIE_DOMAIN=.truco.ar`, o enrutar `/v1` por reverse-proxy en el mismo origen— para que el navegador adjunte cookies `SameSite=Lax` en peticiones `fetch(..., { credentials: 'include' })` (véase `ADR-016` en `docs/DECISIONS.md`).
- **Puente HTTP → WebSocket (`apps/game-server`):** el cliente autenticado solicita un ticket efímero de **un solo uso** (`jti` único + TTL `60 s`) en `POST /v1/auth/ws-ticket` y lo presenta en el handshake Socket.IO (`auth: { token }`). `apps/game-server` consume atómicamente `jti` en `GameStore` rechazando cualquier reúso. La firma del ticket y la firma de `truco_access` están criptográficamente separadas por dominio.
- **Formato uniforme de error** (`@truco/shared` -> `ApiErrorResponseSchema`):
  ```json
  {
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Los datos enviados no son válidos",
      "details": {
        "issues": [
          { "path": "password", "message": "La contraseña debe tener al menos 8 caracteres" }
        ]
      }
    }
  }
  ```
- **Rate limiting en Auth:** doble ventana deslizante independiente **por dirección IP** y **por cuenta** (`email` normalizado o `userId`), devolviendo `429 RATE_LIMITED` + cabecera `Retry-After`.
- **Paginación:** basada en cursor (`cursor`, `limit`, `nextCursor`) ordenada por UUIDv7 descendente, salvo rankings (cursor numérico de posición).

---

## 2. Salud y Especificación

| Método | Ruta               | Auth | Descripción                                                      |
| ------ | ------------------ | ---- | ---------------------------------------------------------------- |
| `GET`  | `/v1/health`       | No   | Liveness probe del proceso HTTP.                                 |
| `GET`  | `/v1/ready`        | No   | Readiness probe (`SELECT 1` contra PostgreSQL 16 / PGlite).      |
| `GET`  | `/v1/openapi.json` | No   | Documento OpenAPI 3.1.0 completo de todos los endpoints activos. |

---

## 3. Autenticación y Sesiones (`/v1/auth/*`)

| Método   | Ruta                           | Auth            | Código OK | Descripción                                                                                          |
| -------- | ------------------------------ | --------------- | --------- | ---------------------------------------------------------------------------------------------------- |
| `POST`   | `/v1/auth/guest`               | No              | `201`     | Crea cuenta invitada efímera con apodo criollo autogenerado y emite cookies `HttpOnly`.              |
| `POST`   | `/v1/auth/promote-guest`       | `truco_access`  | `200`     | Convierte cuenta invitada en registrada **conservando el mismo `user.id`, nivel/XP y partidas**.     |
| `POST`   | `/v1/auth/register`            | No              | `201`     | Registra cuenta con Argon2id, unicidad case-insensitive de apodo, filtro ofensivo y email verify.    |
| `POST`   | `/v1/auth/login`               | No              | `200`     | Inicia sesión con Argon2id, lockout progresivo por `(cuenta + IP)` y Captcha tras umbral por cuenta. |
| `POST`   | `/v1/auth/google`              | No              | `200`     | Inicia sesión o vincula cuenta existente mediante Google ID Token (`GoogleOAuthVerifier`).           |
| `POST`   | `/v1/auth/refresh`             | `truco_refresh` | `200`     | Rota refresh token; revoca toda la familia si detecta reutilización de token ya rotado.              |
| `POST`   | `/v1/auth/logout`              | Cookie opcional | `200`     | Revoca sesión actual (o todas si `allDevices: true`) y limpia cookies.                               |
| `GET`    | `/v1/auth/sessions`            | `truco_access`  | `200`     | Lista dispositivos/sesiones activas marcando `isCurrent`.                                            |
| `DELETE` | `/v1/auth/sessions/:sessionId` | `truco_access`  | `200`     | Revoca una sesión propia (`403 FORBIDDEN` si pertenece a otro usuario).                              |
| `POST`   | `/v1/auth/forgot`              | No              | `200`     | Solicita reseteo de clave con respuesta idéntica exista o no el correo (anti-enumeración).           |
| `POST`   | `/v1/auth/reset`               | No              | `200`     | Consume token de un solo uso, actualiza clave Argon2id y revoca todas las sesiones previas.          |
| `POST`   | `/v1/auth/verify-email`        | No              | `200`     | Confirma correo electrónico mediante token de verificación de un solo uso.                           |
| `POST`   | `/v1/auth/resend-verification` | No              | `200`     | Reenvía enlace de verificación con respuesta uniforme anti-enumeración.                              |
| `POST`   | `/v1/auth/ws-ticket`           | `truco_access`  | `200`     | Emite ticket firmado efímero (`60 s`) para conectar a `apps/game-server` vía Socket.IO.              |

### Ejemplos de Request / Response — Auth

#### `POST /v1/auth/register` (`201 Created`)

```json
// Request
{
  "email": "lucia@truco.ar",
  "password": "ClaveFuerte123",
  "nickname": "LuciaCriolla",
  "deviceName": "Celular Lucia"
}

// Response (Set-Cookie: truco_access=...; HttpOnly; Secure; SameSite=Lax; Path=/, truco_refresh=...; HttpOnly; Secure; SameSite=Lax; Path=/v1/auth)
{
  "user": {
    "id": "019a8d2c-4f10-7b12-9a31-08c42b19e101",
    "email": "lucia@truco.ar",
    "emailVerified": false,
    "nickname": "LuciaCriolla",
    "isGuest": false,
    "role": "PLAYER",
    "status": "ACTIVE",
    "createdAt": "2026-11-13T14:00:00.000Z"
  },
  "sessionId": "019a8d2c-4f10-7b13-8c10-91a03c774202",
  "expiresAt": "2026-12-13T14:00:00.000Z"
}
```

#### `POST /v1/auth/promote-guest` (`200 OK`)

```json
// Request (autenticado como invitado)
{
  "email": "invitado.promovido@truco.ar",
  "password": "ClavePromovida2026",
  "nickname": "GauchoPromovido"
}

// Response (preserva exactamente el user.id previo del invitado)
{
  "user": {
    "id": "019a8d2c-1100-7a01-8b22-44d19f002311",
    "email": "invitado.promovido@truco.ar",
    "emailVerified": false,
    "nickname": "GauchoPromovido",
    "isGuest": false,
    "role": "PLAYER",
    "status": "ACTIVE",
    "createdAt": "2026-11-13T13:45:00.000Z"
  },
  "sessionId": "019a8d2c-5500-7d40-9011-77e81b220901",
  "expiresAt": "2026-12-13T14:05:00.000Z"
}
```

#### `POST /v1/auth/ws-ticket` (`200 OK`)

```json
// Response
{
  "ticket": "eyJ1c2VySWQiOiIwMTlhOGQyYy00ZjEwLTdiMTItOWEzMS0wOGM0MmIxOWUxMDEiLCJzZXNzaW9uSWQiOi...",
  "expiresAt": 1794578460000
}
```

---

## 4. Cuenta Propia y Usuarios (`/v1/me` y `/v1/users/:id`)

| Método   | Ruta                             | Auth           | Código OK     | Descripción                                                                                         |
| -------- | -------------------------------- | -------------- | ------------- | --------------------------------------------------------------------------------------------------- |
| `GET`    | `/v1/me`                         | `truco_access` | `200`         | Cuenta y perfil privados del usuario autenticado (`email`, `settings`, `bio`, `xp`, `level`).       |
| `PATCH`  | `/v1/me`                         | `truco_access` | `200`         | Actualiza `nickname`, `avatarId`, `bio` o `settings` propios.                                       |
| `POST`   | `/v1/me/reports`                 | `truco_access` | `201`         | Reporta a otro jugador; acepta motivo, detalles opcionales y una partida propia opcional.           |
| `GET`    | `/v1/me/moderation`              | `truco_access` | `200`         | Estado de moderación propio y cantidad de reportes abiertos contra la cuenta.                       |
| `GET`    | `/v1/me/export`                  | `truco_access` | `200`         | Exportación portátil JSON de datos personales, estadísticas y partidas recientes (Ley 25.326).      |
| `DELETE` | `/v1/me`                         | `truco_access` | `200`         | Elimina cuenta propia (exige `password` si aplica), anonimiza PII y revoca todas las sesiones.      |
| `GET`    | `/v1/users/:id`                  | No             | `200`         | Perfil estrictamente público (`id`, `nickname`, `isGuest`, `avatarId`, `level`, `xp`, `bio`).       |
| `GET`    | `/v1/users/:id/stats`            | `truco_access` | `200` / `404` | Estadísticas agregadas, condicionadas por `statsVisibility` (independiente del historial).          |
| `GET`    | `/v1/users/:id/matches`          | `truco_access` | `200` / `404` | Historial paginado por cursor, condicionado por `historyVisibility` (`?limit=20&cursor=<matchId>`). |
| `GET`    | `/v1/users/:id/matches/:matchId` | `truco_access` | `200` / `404` | Detalle público filtrado de una partida visible; nunca devuelve cartas ni señas privadas.           |

### Ejemplos de Request / Response — Users

#### `GET /v1/users/:id` (`200 OK` — sin PII)

```json
{
  "id": "019a8d2c-4f10-7b12-9a31-08c42b19e101",
  "nickname": "LuciaCriolla",
  "isGuest": false,
  "avatarId": "mate-classic",
  "level": 3,
  "xp": 320,
  "bio": "Juego sin flor los domingos",
  "createdAt": "2026-11-13T14:00:00.000Z"
}
```

#### `GET /v1/me/export` (`200 OK`)

```json
{
  "exportedAt": "2026-11-13T16:10:00.000Z",
  "user": {
    "id": "019a8d2c-4f10-7b12-9a31-08c42b19e101",
    "email": "lucia@truco.ar",
    "emailVerified": true,
    "nickname": "LuciaCriolla",
    "isGuest": false,
    "role": "PLAYER",
    "status": "ACTIVE",
    "createdAt": "2026-11-13T14:00:00.000Z"
  },
  "profile": {
    "avatarId": "mate-classic",
    "level": 3,
    "xp": 320,
    "bio": "Juego sin flor los domingos",
    "settings": {
      "soundEnabled": true,
      "animationsReduced": false,
      "confirmCalls": true,
      "historyVisibility": "FRIENDS",
      "statsVisibility": "FRIENDS",
      "presenceVisibility": "FRIENDS"
    }
  },
  "activeSessionsCount": 1,
  "stats": {
    "userId": "019a8d2c-4f10-7b12-9a31-08c42b19e101",
    "matchesPlayed": 3,
    "wins": 2,
    "losses": 1,
    "abandons": 0,
    "winRate": 0.6667
  },
  "recentMatches": []
}
```

---

## 4. Lobby y Mesas (`/v1/tables`) — Módulo M4

`apps/api` es la única fuente de verdad de las mesas en PostgreSQL (`tables` + `table_seats`) y aprovisiona de forma síncrona cada sala en `apps/game-server` vía RPC interno firmado con HMAC-SHA256 (`POST /internal/rooms` y `DELETE /internal/rooms/:id`, documentado en `ADR-017`).

| Método   | Ruta                      | Auth                  | Descripción                                                                                                                                                                                                              |
| -------- | ------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`    | `/v1/tables`              | Pública               | Lista únicamente mesas con `visibility = 'PUBLIC'` filtradas por `mode` (`1v1` \| `2v2` \| `3v3`), `targetScore` (`15` \| `30`), `flor` (`true` \| `false`), `rulesetCode`, `status` (`WAITING` \| `IN_GAME`) y `limit`. |
| `POST`   | `/v1/tables`              | Cookie `truco_access` | Crea mesa `PUBLIC` o `PRIVATE`, asigna asiento `0` al anfitrión, genera `joinCode` de 6 caracteres sin ambigüedad (`23456789ABCDEFGHJKLMNPQRSTUVWXYZ`) y aprovisiona la sala en `game-server`.                           |
| `GET`    | `/v1/tables/:id`          | Cookie `truco_access` | Devuelve detalle de mesa. Si es `PRIVATE` y el solicitante no la integra, responde `404 NOT_FOUND` para impedir enumeración.                                                                                             |
| `POST`   | `/v1/tables/:id/join`     | Cookie `truco_access` | Reserva atómicamente (`SELECT ... FOR UPDATE`) un asiento libre en una mesa `PUBLIC`. Rechaza mesas `PRIVATE` con `403 FORBIDDEN`.                                                                                       |
| `POST`   | `/v1/tables/join-by-code` | Cookie `truco_access` | Ingresa por `code` de 6 caracteres (protegido con rate limit independiente por IP y por cuenta) o por `inviteToken` firmado con HMAC y expiración.                                                                       |
| `POST`   | `/v1/tables/:id/invite`   | Cookie `truco_access` | Genera un enlace de invitación firmado (`table-invite-v1`) con expiración acotada al TTL de la mesa (solo integrantes mientras `status = 'WAITING'`).                                                                    |
| `POST`   | `/v1/tables/:id/leave`    | Cookie `truco_access` | Abandona mesa en espera (`WAITING`). Si sale el dueño, transfiere la propiedad determinísticamente al integrante más antiguo o cierra la mesa si queda vacía.                                                            |
| `DELETE` | `/v1/tables/:id`          | Cookie `truco_access` | Cierra la mesa y elimina la sala en `game-server` (exclusivo para el dueño y únicamente antes de que comience la partida).                                                                                               |

### Ejemplos de Lobby REST

#### `POST /v1/tables` (`201 Created`)

Solicitud:

```json
{
  "mode": "1v1",
  "visibility": "PRIVATE",
  "targetScore": 15,
  "flor": true,
  "turnTimeoutMs": 20000
}
```

Respuesta:

```json
{
  "id": "019a8d80-2100-7a10-8b20-112233445566",
  "roomId": "019a8d80-2100-7a10-8b20-112233445566",
  "mode": "1v1",
  "visibility": "PRIVATE",
  "rulesetCode": "ar-corto-15-flor-v1",
  "targetScore": 15,
  "flor": true,
  "turnTimeoutMs": 20000,
  "status": "WAITING",
  "ownerNickname": "LuciaCriolla",
  "isOwner": true,
  "mySeat": 0,
  "occupiedSeats": 1,
  "maxSeats": 2,
  "seats": [
    {
      "seat": 0,
      "team": 0,
      "occupied": true,
      "nickname": "LuciaCriolla",
      "isOwner": true,
      "isSelf": true
    },
    { "seat": 1, "team": 1, "occupied": false, "nickname": null, "isOwner": false, "isSelf": false }
  ],
  "joinCode": "K7M4P9",
  "inviteToken": "eyJ0YWJsZUlkIjoiMDE5YThkODAtMjEwMC03YTEwLThiMjAtMTEyMjMzNDQ1NTY2IiwiZXhwIjoxNzYzMDUwOTAwMDAwfQ.abc123...",
  "inviteExpiresAt": "2026-11-13T16:25:00.000Z",
  "expiresAt": "2026-11-13T16:20:00.000Z",
  "createdAt": "2026-11-13T16:10:00.000Z"
}
```

#### `POST /v1/tables/join-by-code` (`200 OK`)

```json
{
  "code": "K7M4P9"
}
```

---

## 5. Matchmaking Rápido (`/v1/matchmaking/queue`) — Módulo M4 / M9b

| Método   | Ruta                    | Auth                  | Descripción                                                                                                                                                                                                                                  |
| -------- | ----------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/v1/matchmaking/queue` | Cookie `truco_access` | Encola por `(mode, rulesetCode, competitive)`: `1v1` cupo 2, `2v2` cupo 4, `3v3` cupo 6. `competitive:false` (default) conserva cola casual; `true` usa ventana Glicko-2, equipos balanceados y límite de rematches. Responde `200` o `201`. |
| `GET`    | `/v1/matchmaking/queue` | Cookie `truco_access` | Devuelve `IDLE`, `QUEUED` (incluye modo competitivo y posición) o `MATCHED` (`tableId`, `roomId`, `mySeat`, `myTeam`).                                                                                                                       |
| `DELETE` | `/v1/matchmaking/queue` | Cookie `truco_access` | Cancela la búsqueda en cola de manera atómica e idempotente (`{ "cancelled": true }`).                                                                                                                                                       |

La cola competitiva no mezcla modalidades, reglas ni solicitudes casuales. Su ventana inicial usa `COMPETITIVE_RATING_WINDOW_BASE` (150 puntos por omisión), crece `COMPETITIVE_RATING_WINDOW_GROWTH` (50 puntos) cada diez segundos y se limita por `COMPETITIVE_RATING_WINDOW_MAX` (800). En 1v1 se compara la diferencia individual; en 2v2, la diferencia de rating medio entre equipos. Un jugador que alcanzó `COMPETITIVE_REPEAT_RIVAL_LIMIT` (5 por omisión) partidas contra el mismo rival no vuelve a emparejar con esa persona en la temporada. Práctica y partidas con bots no entran a la cola ni puntúan.

#### Ejemplo de cola competitiva

```json
// POST /v1/matchmaking/queue
{ "mode": "2v2", "rulesetCode": "ar-standard-v1", "competitive": true }

// Respuesta posible al completar el cupo (201 Created)
{
  "status": "MATCHED",
  "tableId": "019a8d85-9900-7c41-9d10-aabbccddeeff",
  "roomId": "019a8d85-9900-7c41-9d10-aabbccddeeff",
  "mode": "2v2",
  "rulesetCode": "ar-standard-v1",
  "competitive": true,
  "mySeat": 1,
  "myTeam": 1
}
```

---

## 6. Social, presencia e historial — M9a

Todas las rutas de `/v1/social/*` requieren cookie de sesión `truco_access` y una cuenta elegible (sin sanción social activa). Las entradas se validan con esquemas estrictos de `@truco/shared`; búsqueda y mutaciones tienen límites por cuenta/IP.

### Grafo social e invitaciones

| Método            | Ruta                                                  | Descripción y garantías                                                                                                                                                                 |
| ----------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`             | `/v1/social/search?nickname=<prefijo>`                | Busca apodos activos; no enumera al propio usuario, jugadores bloqueados ni cuentas con sanción activa.                                                                                 |
| `GET`             | `/v1/social/friends`                                  | Lista amistades aceptadas y presencia que el amigo permite mostrar.                                                                                                                     |
| `GET` / `POST`    | `/v1/social/friend-requests`                          | Lista solicitudes entrantes/salientes o crea `{ "targetUserId": "<uuid>" }`. Solicitudes cruzadas se resuelven como una amistad aceptada y las aceptaciones repetidas son idempotentes. |
| `POST`            | `/v1/social/friend-requests/:requestId/accept`        | Sólo el destinatario puede aceptar.                                                                                                                                                     |
| `POST`            | `/v1/social/friend-requests/:requestId/decline`       | Sólo el destinatario puede rechazar.                                                                                                                                                    |
| `POST`            | `/v1/social/friend-requests/:requestId/cancel`        | Sólo quien inició puede cancelar.                                                                                                                                                       |
| `DELETE`          | `/v1/social/friends/:userId`                          | Quita la amistad y cancela invitaciones sociales pendientes entre ambas cuentas.                                                                                                        |
| `GET`             | `/v1/social/blocks`                                   | Lista los bloqueos propios.                                                                                                                                                             |
| `POST` / `DELETE` | `/v1/social/blocks/:userId`                           | Bloquea/desbloquea; un bloqueo también quita la amistad, cancela invitaciones pendientes y limpia presencia visible para ambas cuentas.                                                 |
| `POST`            | `/v1/social/table-invitations`                        | Crea una invitación dirigida a una amistad para una mesa propia/en espera. Body: `{ "recipientUserId": "<uuid>", "tableId": "<uuid>" }`.                                                |
| `POST`            | `/v1/social/challenges`                               | Desafío directo 1v1 a una amistad. Body: `{ "recipientUserId": "<uuid>", "mode": "1v1", "rulesetCode": "ar-standard-v1" }`.                                                             |
| `GET`             | `/v1/social/invitations?direction=INCOMING\|OUTGOING` | Lista invitaciones pendientes por dirección. La omisión de `direction` equivale a `INCOMING`.                                                                                           |
| `POST`            | `/v1/social/invitations/:invitationId/accept`         | Acepta una invitación/desafío una sola vez y crea/abre la mesa. Se vuelve a validar amistad, bloqueo, sanción y expiración en servidor.                                                 |
| `POST`            | `/v1/social/invitations/:invitationId/decline`        | Rechaza una invitación recibida.                                                                                                                                                        |
| `POST`            | `/v1/social/invitations/:invitationId/cancel`         | Cancela una invitación propia pendiente.                                                                                                                                                |

Un bloqueo prevalece sobre visibilidad pública, solicitudes, invitaciones, desafíos y aceptación. Las respuestas `404` para pares bloqueados evitan confirmar la existencia de una relación. Las cuentas sancionadas no aparecen en búsqueda y no pueden enviar solicitudes ni invitaciones.

### Notificaciones

| Método | Ruta                                                  | Descripción                                                          |
| ------ | ----------------------------------------------------- | -------------------------------------------------------------------- |
| `GET`  | `/v1/social/notifications?cursor=&limit=&unreadOnly=` | Lista notificaciones propias (`limit` 1–50; cursor UUIDv7 opcional). |
| `GET`  | `/v1/social/notifications/unread-count`               | Cuenta notificaciones propias no leídas.                             |
| `POST` | `/v1/social/notifications/:notificationId/read`       | Marca una notificación propia como leída.                            |
| `POST` | `/v1/social/notifications/read-all`                   | Marca todas las propias como leídas.                                 |

### Privacidad de presencia, historial y estadísticas

`PATCH /v1/me` acepta por separado en `settings`:

```json
{
  "settings": {
    "historyVisibility": "FRIENDS",
    "statsVisibility": "NOBODY",
    "presenceVisibility": "FRIENDS"
  }
}
```

Cada valor admite `ALL`, `FRIENDS` o `NOBODY`; el default es `FRIENDS`. La propia cuenta siempre puede consultar sus datos. Bloquear a alguien invalida la visibilidad entre ese par aun si una de las partes eligió `ALL`. El historial y las estadísticas se autorizan de forma independiente; el endpoint devuelve `404` si la política no permite el acceso.

- `GET /v1/users/:id/stats`: estadísticas derivadas en servidor desde partidas/eventos finalizados; práctica y partidas con bots quedan fuera y no se mantienen contadores editables.
- `GET /v1/users/:id/matches`: historial paginado, filtrable por modalidad, resultado y presencia de bots; la inclusión en el historial no suma a estadísticas públicas.
- `GET /v1/users/:id/matches/:matchId`: detalle resumido y timeline de eventos permitidos. Nunca incluye cartas, señas privadas ni semilla antes de la revelación.

---

## 7. Ratings competitivos, rankings y revisión humana — M9b

### Ratings y clasificación pública

| Método | Ruta                                                    | Auth                  | Descripción                                                                                                                         |
| ------ | ------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/v1/rankings?period=GLOBAL&mode=1v1&cursor=0&limit=20` | Pública               | Ranking `GLOBAL`, `WEEKLY` o `MONTHLY` por modo `1v1`/`2v2`, con paginación por posición y cuenta regresiva de temporada.           |
| `GET`  | `/v1/users/:id/ratings`                                 | Cookie `truco_access` | Ratings 1v1/2v2 de la temporada activa, sujeto a la misma política de `statsVisibility` y bloqueos que las estadísticas del perfil. |
| `POST` | `/v1/matchmaking/queue`                                 | Cookie `truco_access` | `competitive: true` opta por cola separada con matching por rating y equipos balanceados; falso/omitido mantiene la cola casual.    |

El ranking global ordena por rating Glicko-2; los rankings semanal y mensual ordenan por variación acumulada del rating dentro del período UTC. El cursor es un offset decimal (`"0"`, `"20"`, …), el límite admitido es 1–50 y las posiciones de ranking empiezan en 1. Para figurar se deben cumplir los mínimos configurados de partidas y rivales distintos. Sólo se publican perfiles activos con `statsVisibility=ALL`; el endpoint de perfil requiere sesión y aplica además la política de amigos/bloqueos.

```json
// GET /v1/rankings?period=GLOBAL&mode=1v1&limit=20
{
  "period": "GLOBAL",
  "mode": "1v1",
  "season": {
    "id": "019a8d85-9900-7c41-9d10-aabbccddeeff",
    "label": "Temporada 1",
    "startsAt": "2026-11-19T00:00:00.000Z",
    "endsAt": "2027-02-17T00:00:00.000Z",
    "secondsUntilReset": 7776000
  },
  "minimumMatches": 5,
  "minimumOpponents": 3,
  "items": [
    {
      "position": 1,
      "userId": "019a8d2c-4f10-7b12-9a31-08c42b19e101",
      "nickname": "LuciaCriolla",
      "score": 1732.4,
      "rating": 1732.4,
      "division": "Oro",
      "matchesPlayed": 28,
      "opponentsCount": 14,
      "wins": 19
    }
  ],
  "nextCursor": null,
  "generatedAt": "2026-11-19T14:00:00.000Z"
}
```

El ciclo durable es: persistir la partida y sus participantes; procesar una sola vez el resultado competitivo dentro de una transacción (ratings, `rating_delta`, agregados, rivalidades, evidencia, marcador idempotente y outbox); proyectar en Redis. PostgreSQL es la fuente de verdad; el outbox reintenta fallos y la proyección puede reconstruirse. Una partida sólo puntúa si terminó, pertenece a una mesa competitiva y todos sus asientos son humanos. Partidas de práctica y partidas con bots nunca afectan el rating. En 2v2 se aplica el resultado del equipo a dos observaciones Glicko-2 por jugador (una por rival); no se reparte un delta de equipo. Un abandono cuenta como derrota para el rating y como abandono en las estadísticas.

El cierre de temporada congela puestos elegibles, cierra la temporada anterior, crea la siguiente, reinicia suavemente los perfiles y registra una auditoría en una sola transacción PostgreSQL. Si falla cualquier paso, se revierte todo y el mismo cierre puede reintentarse sin snapshots, temporadas ni perfiles duplicados. Se difiere mientras existan partidas competitivas en juego o resultados pendientes.

### Cola de revisión de integridad (Admin)

Estos endpoints usan la cookie separada `truco_admin_access` (2FA obligatorio) y exigen `competitive:review` en cada request. La cola sirve para revisar indicios, no para decidir automáticamente culpabilidad ni aplicar sanciones.

| Método | Ruta                                                          | Body / filtros                                                                            | Resultado                                                                                                |
| ------ | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `GET`  | `/v1/admin/competitive-reviews?status=OPEN&cursor=0&limit=25` | `status`: `OPEN`, `IN_REVIEW`, `RESOLVED` u omitido; `cursor`: entero >=0; `limit`: 1–100 | Casos paginados con señales, cuentas, partidas y evidencia registrada.                                   |
| `POST` | `/v1/admin/competitive-reviews/:caseId/claim`                 | `{ "expectedVersion": 0 }`                                                                | Toma el caso atómicamente y devuelve `status`/`version`; conflicto 409 si cambió o lo tomó otra persona. |
| `POST` | `/v1/admin/competitive-reviews/:caseId/resolve`               | `{ "expectedVersion": 1, "resolutionNote": "Se revisó la evidencia…" }`                   | Registra la decisión humana y auditoría; sólo quien tomó el caso puede resolverlo. No aplica sanciones.  |

Las señales actuales son `REPEATED_OPPONENTS`, `SHORT_MATCH`, `COORDINATED_ABANDONS` y `NEW_ACCOUNT_FEEDING`. Un caso resuelto se reabre ante evidencia nueva del mismo patrón; el cambio de versión invalida vistas administrativas obsoletas. Toda señal queda asociada a partidas y evidencia concreta para revisión humana. Las sanciones sólo pueden aplicarse por el flujo de moderación existente, mediante una acción humana separada y auditada.

El esquema OpenAPI 3.1 vivo/versionado describe estos endpoints y la cookie administrativa.

---

## 8. Progresión, misiones y moneda simbólica — M9c

Los datos de progresión son propios de la cuenta autenticada y se calculan/persisten en el servidor. El cliente nunca envía XP, progreso, resultados de partida ni saldos: sólo referencia el ID de una misión, notificación o cosmético del catálogo.

| Método  | Ruta                                                               | Auth                                            | Resultado                                                                                                       |
| ------- | ------------------------------------------------------------------ | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `GET`   | `/v1/me/progression`                                               | `truco_access`                                  | Nivel, XP, logros, misiones asignadas, cosméticos disponibles, saldo derivado y últimas notificaciones propias. |
| `POST`  | `/v1/me/progression/missions/:id/claim`                            | `truco_access`                                  | Reclama una misión completada según partidas/eventos persistidos; reintentos no duplican XP ni monedas.         |
| `POST`  | `/v1/me/progression/cosmetics/:cosmeticId/redeem`                  | `truco_access`                                  | Canjea el cosmético visual si hay saldo y no excede el tope diario.                                             |
| `POST`  | `/v1/me/progression/notifications/:notificationId/read`            | `truco_access`                                  | Marca como leída una notificación propia; operación idempotente.                                                |
| `GET`   | `/v1/admin/progression/config`                                     | `truco_admin_access` + `gamification:configure` | Consulta topes y recompensas configurables.                                                                     |
| `PATCH` | `/v1/admin/progression/config`                                     | `truco_admin_access` + `gamification:configure` | Cambia configuración con motivo obligatorio, versión y auditoría del estado anterior/nuevo.                     |
| `POST`  | `/v1/admin/progression/wallet-transactions/:transactionId/reverse` | `truco_admin_access` + `gamification:configure` | Crea un asiento compensatorio, nunca borra ni modifica el libro mayor.                                          |

### Resumen del jugador

`GET /v1/me/progression` devuelve `ProgressionSummary` (`level`, `xpTotal`, progreso de nivel, `wallet`, `achievements`, `missions`, `cosmetics` y `notifications`). Cada misión conserva el snapshot de recompensa al ser asignada y sólo puede reclamarse una vez. Los catálogos admiten condiciones verificables por servidor: partidas completas, victorias, partidas sin abandono, cartas jugadas y lecciones de tutorial.

```json
{
  "level": 4,
  "xpTotal": 735,
  "xpInLevel": 35,
  "xpForNextLevel": 250,
  "levelProgress": 0.14,
  "wallet": {
    "balance": 26,
    "currencyType": "VIRTUAL_COIN",
    "hasEconomicValue": false,
    "playerTransfersEnabled": false,
    "moneyPurchasesEnabled": false
  },
  "achievements": [],
  "missions": [],
  "cosmetics": [],
  "notifications": []
}
```

Las claves de texto (`titleKey`, `descriptionKey`) se localizan en la PWA. Las recompensas se limitan por día y clase de origen (`HUMAN_MATCH`, `BOT_MATCH`, `BONUS`); también hay topes diarios independientes para XP de práctica/bots, emisión de moneda y gasto en canjes. La entrega por partida se procesa dentro de una transacción posterior a `match.completed` y se protege con claves únicas por `(userId, idempotencyKey)`. Reintentar el consumidor no vuelve a entregar recompensas.

Las partidas de práctica y las partidas con bots pueden otorgar progreso reducido, con topes separados. Ambas quedan fuera del rating competitivo y de las estadísticas públicas. La práctica también se excluye del historial; los encuentros con bots pueden aparecer en el historial, donde se identifican mediante `hasBots`, sin alterar estadísticas. Tutoriales completados sincronizan el logro correspondiente al guardar el progreso validado.

### Moneda y cosméticos

`VIRTUAL_COIN` es una unidad simbólica interna: **no tiene valor económico, no se transfiere entre jugadores, no se compra con dinero y no se deposita ni retira**. El saldo no es una columna mutable: se deriva de la suma del libro mayor `wallet_transactions`. Restricciones de base de datos fuerzan la moneda virtual, impiden saldos negativos y bloquean `UPDATE`/`DELETE`; un canje agrega un débito y una reversión administrativa agrega un crédito compensatorio separado. Los cosméticos no modifican reglas, cartas válidas, matchmaking ni rating.

### Operaciones administrativas auditadas

El `PATCH` de configuración requiere `{ "reason": "... (10–500 caracteres)", "config": { ...campos tipados... } }`; el servidor incrementa una versión y registra actor, sesión admin, IP, motivo y estados anterior/nuevo en `audit_logs` dentro de la transacción. La reversión requiere un motivo, sólo permite revertir un crédito positivo una vez y falla si dejaría saldo negativo. El permiso `gamification:configure` se valida en cada ruta; la UI del panel sólo ofrece el acceso correspondiente, nunca sustituye la autorización del servidor.

---

## 9. Reportes y moderación — M7

Las rutas del jugador requieren `truco_access`. El reporte no aplica sanciones automáticamente: crea evidencia para revisión humana y registra la acción en `audit_logs`.

| Método | Ruta                | Auth           | Código OK | Descripción                                                                                                               |
| ------ | ------------------- | -------------- | --------- | ------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/v1/me/reports`    | `truco_access` | `201`     | Crea o fusiona un reporte abierto contra otro jugador.                                                                    |
| `GET`  | `/v1/me/moderation` | `truco_access` | `200`     | Consulta estado vigente de cuenta/silencio y cantidad de reportes abiertos recibidos; no lista el historial de sanciones. |

### Crear un reporte

`POST /v1/me/reports` acepta un objeto estricto. `targetUserId` es UUID obligatorio; `reasonCode` admite `ABANDONMENT`, `COLLUSION`, `OFFENSIVE_NICKNAME`, `ABUSIVE_BEHAVIOR` u `OTHER`; `details` es opcional (hasta 500 caracteres); `matchId` es opcional y sólo puede señalar una partida en la que participó quien reporta.

```json
// Request
{
  "targetUserId": "019a8d2c-4f10-7b12-9a31-08c42b19e102",
  "reasonCode": "COLLUSION",
  "details": "Coordinación sospechosa durante la segunda mano.",
  "matchId": "019a8d85-9900-7c41-9d10-aabbccddeeff"
}

// Response (201 Created)
{
  "id": "019a8d90-1000-7c41-9d10-aabbccddeeff",
  "status": "OPEN",
  "createdAt": "2026-11-19T14:00:00.000Z",
  "mergedWithExisting": false,
  "eventLogRef": {
    "matchId": "019a8d85-9900-7c41-9d10-aabbccddeeff",
    "eventCount": 42,
    "lastSeq": 42,
    "digest": "<64 caracteres hexadecimales en minúscula>"
  }
}
```

Si no se adjunta una partida, o ésta todavía no tiene eventos persistidos, `eventLogRef` es `null`. Para una partida con eventos, la referencia incluye el conteo y la última secuencia persistida, además de un digest SHA-256 de 64 caracteres hexadecimales. El digest está separado por dominio con `truco-match-event-log-v1`, incorpora el `matchId` y se calcula sobre los eventos ordenados por `seq`, incluyendo `seq`, tipo, `createdAt` ISO-8601 y payload JSON con claves ordenadas recursivamente. Es una huella para detectar cambios en el tramo capturado; no es una firma del cliente ni reemplaza la auditoría del servidor. El reporte conserva esa referencia aunque se registren eventos posteriores.

La API rechaza el autorreporte (`400 VALIDATION_ERROR`), un objetivo inexistente (`404 NOT_FOUND`) o una partida ajena (`403 FORBIDDEN`). Tras validar el cuerpo y rechazar el autorreporte, cada solicitud consume la ventana de rate limit antes de validar el objetivo/partida y antes de buscar duplicados. El valor predeterminado es 5 solicitudes por cuenta en una ventana deslizante de 1 hora (`429 RATE_LIMITED` al excederla); también se permiten hasta 10 reportes propios activos (`OPEN` o `IN_REVIEW`) y un reporte nuevo que supere ese tope responde `409 CONFLICT`.

La deduplicación se hace por denunciante, denunciado, motivo y partida (incluida la ausencia de partida); `details` no forma parte de la clave. Si existe un reporte con esa clave aún `OPEN` o `IN_REVIEW`, devuelve su mismo `id`, estado, fecha y `eventLogRef` con `mergedWithExisting: true`, sin modificar el detalle ni la evidencia originales. La fusión no tiene una ventana temporal: se mantiene mientras el caso siga activo. Se busca el duplicado antes de aplicar el tope de 10 casos, así que un reintento idéntico puede fusionarse aunque la cuenta ya esté en el máximo; aun así, consume cuota del rate limit. Una vez resuelto el reporte, el mismo denunciante puede crear un nuevo caso con esos datos.

`GET /v1/me/moderation` devuelve `accountStatus`, `statusReason`, `statusExpiresAt`, `mutedUntil` y `openReportsAgainstMe`. El conteo de reportes no determina por sí solo una sanción.

### Revisión administrativa

Estas rutas usan la sesión separada `truco_admin_access` (2FA) y autorizan cada operación por permiso. La lista admite `status`, `reasonCode`, cursor temporal ISO-8601 y `limit` (1–100, default 20); los estados son `OPEN`, `IN_REVIEW`, `RESOLVED_ACTIONED` y `RESOLVED_DISMISSED`.

| Método | Ruta                                           | Permiso           | Resultado                                                                                        |
| ------ | ---------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------ |
| `GET`  | `/v1/admin/reports`                            | `reports:read`    | Cola paginada, filtros y totales globales por estado.                                            |
| `GET`  | `/v1/admin/reports/:reportId`                  | `reports:read`    | Detalle, estado del denunciado, referencia de eventos y disponibilidad real de replay.           |
| `POST` | `/v1/admin/reports/:reportId/claim`            | `reports:claim`   | Requiere `{ "expectedVersion": 0 }`; cambia a `IN_REVIEW` y responde `{ "version": 1 }`.         |
| `POST` | `/v1/admin/reports/:reportId/resolve`          | `reports:resolve` | Requiere `outcome`, nota de 10–500 caracteres y `expectedVersion`; cierra con decisión auditada. |
| `GET`  | `/v1/admin/matches/:matchId/replay?reason=...` | `matches:replay`  | Requiere motivo de 10–500 caracteres; sólo partidas terminadas. Cada consulta queda auditada.    |

El cursor de `/v1/admin/reports` es el `createdAt` ISO-8601 de la última fila recibida; `limit` admite 1–100 (default 20). Los totales por estado son globales y no cambian con los filtros de la página. `replayAvailable` sólo es `true` si la partida asociada terminó y tiene eventos persistidos.

Claim y resolución usan compare-and-swap de versión; si el reporte dejó de estar abierto/en revisión o la versión cambió, responden `409 CONFLICT` (`REPORT_VERSION_CONFLICT`) y el panel debe volver a cargar el detalle. Resolver requiere `outcome: RESOLVED_ACTIONED` o `RESOLVED_DISMISSED`, más `note` de 10–500 caracteres. Las acciones y notas se escriben en `audit_logs`. `RESOLVED_ACTIONED` registra que la revisión concluyó con acción, pero la imposición de una sanción sigue siendo una operación administrativa separada.

El replay administrativo requiere un motivo (`reason`) de 10–500 caracteres, sólo permite partidas terminadas y deja una entrada de auditoría por acceso. El replay incluye eventos ordenados y un resumen reconstruido; el endpoint responde `409 CONFLICT` si la partida sigue en curso.

---

## 10. Torneos — M10a

Los torneos no manejan dinero: la entrada es libre y los premios son cosméticos o monedas virtuales simbólicas con el mismo libro mayor `wallet_transactions` de M9c. Los cruces se juegan en salas aprovisionadas por el flujo existente, con el `RuleSet` y el puntaje que define el torneo, siempre entre personas y nunca contra bots. Por decisión registrada en ADR-030, **los cruces de torneo no cuentan para el rating competitivo**.

### Rutas del jugador

Todas requieren `truco_access`.

| Método | Ruta                             | Código OK | Descripción                                                                   |
| ------ | -------------------------------- | --------- | ----------------------------------------------------------------------------- |
| `GET`  | `/v1/tournaments`                | `200`     | Listado paginado y filtrable por estado.                                      |
| `GET`  | `/v1/tournaments/mine`           | `200`     | Torneos donde el jugador está inscripto, ordenados por cierre de inscripción. |
| `GET`  | `/v1/tournaments/my-next-match`  | `200`     | Cruce pendiente más urgente y su torneo, para “mi próxima partida”.           |
| `GET`  | `/v1/tournaments/:id`            | `200`     | Detalle con participantes, cuadro, posiciones y qué puede hacer el jugador.   |
| `POST` | `/v1/tournaments`                | `201`     | Crea un torneo. Oficial sólo para el equipo; privado, para cualquier jugador. |
| `POST` | `/v1/tournaments/join-by-code`   | `200`     | Resuelve un código de invitación a `tournamentId`.                            |
| `POST` | `/v1/tournaments/:id/register`   | `201`     | Inscribe al jugador mientras la inscripción esté abierta y haya cupo.         |
| `POST` | `/v1/tournaments/:id/unregister` | `200`     | Da de baja al jugador antes del cierre de inscripción.                        |
| `POST` | `/v1/tournaments/:id/check-in`   | `200`     | Confirma presencia dentro de la ventana de check-in.                          |
| `POST` | `/v1/tournaments/:id/teams`      | `201`     | **Sólo 2v2**: inscribe un equipo completo (capitán + compañero).              |

`GET /v1/tournaments` admite `status` (uno o varios), `limit` (1–50, default 20) y `cursor`. El cursor es opaco. Un torneo privado sólo aparece en el listado del organizador, de sus participantes y del staff; para cualquier otro jugador responde `404 NOT_FOUND` con `details.reason = "TOURNAMENT_NOT_VISIBLE"`, igual que si no existiera.

`GET /v1/tournaments/:id` devuelve además `canRegister`, `canCheckIn` y `registrationClosedReason`, que son la única fuente de verdad para decidir qué botones mostrar. La pantalla no deduce el estado por su cuenta: si `canRegister` es `false`, el motivo ya viene explicado.

### Ciclo de vida

`DRAFT` → `REGISTRATION` → `CHECK_IN` → `IN_PROGRESS` → `FINISHED`, con `CANCELLED` alcanzable desde cualquier estado no terminado. Las ventanas se fijan al crear (`registrationMinutes`, `checkInMinutes`) y se guardan como instantes absolutos: el cliente no puede moverlas después. Un barrido del servidor avanza los estados vencidos, arma el cuadro con quienes hicieron check-in y elimina por incomparecencia a quien no se presentó.

### Torneos por equipos (2v2)

En un torneo `mode: "2v2"` el inscripto es el **equipo**: el cupo cuenta equipos y cada lado del
cuadro es un equipo (`homeTeamId` / `awayTeamId`; los `*UserId` del cruce quedan `null`).

`POST /v1/tournaments/:id/teams` con `{ "name": "Los Pibes", "teammateUserIds": ["<uuid>"] }`
inscribe a las dos personas juntas y responde `201 { "teamId": "...", "participants": 2 }`.
Un equipo de 2v2 necesita exactamente dos integrantes (`400 TEAM_SIZE_MISMATCH`), nadie puede
estar en dos equipos del mismo torneo (`409`), y el cuerpo no admite más de un compañero.

`GET /v1/tournaments/:id` agrega `teams: TournamentTeamView[]` (vacío en 1v1), con el nombre,
la siembra, el capitán y los integrantes con su estado de check-in. La tabla de posiciones y los
premios siguen la misma unidad: una fila por equipo y un premio por integrante. El check-in se
hace **por persona**, pero el equipo entra al cuadro sólo si se presentaron los dos
(`docs/RULES.md` § 12).

Inscribirse dos veces responde `409 CONFLICT`. Superar el cupo también: el control es transaccional, así que dos inserciones simultáneas no sobrepasan el máximo. La baja sólo se acepta mientras el torneo siga en `REGISTRATION` y el plazo no haya vencido; una vez que empieza el check-in ya no se puede abandonar por la API (quien no va a jugar simplemente no se presenta). Volver a inscribirse después de una baja reactiva la misma fila, así que el par `(torneo, jugador)` sigue siendo único.

### Cuerpo de creación

```json
{
  "name": "Copa de Otoño",
  "format": "SINGLE_ELIMINATION",
  "visibility": "PRIVATE",
  "capacity": 8,
  "rules": {
    "mode": "1v1",
    "rulesetCode": "ar-corto-15-flor-v1",
    "targetScore": 15,
    "florEnabled": true,
    "turnTimeoutMs": 25000
  },
  "registrationMinutes": 1440,
  "checkInMinutes": 15,
  "noShowMinutes": 10,
  "prizes": [{ "position": 1, "coins": 100, "cosmeticId": null }],
  "official": false
}
```

`capacity` va de 2 a 64. Con cupos que no son potencia de 2 se reparten byes a las mejores siembras. `prizes` admite hasta 8 posiciones y sólo monedas simbólicas o cosméticos existentes. `official: true` responde `403 FORBIDDEN` si quien llama no es del equipo.

### Cuadro, siembra y avance

La siembra usa el rating Glicko-2 vigente de cada participante; quien no tiene rating va al final. La llave se arma con byes repartidos para que nadie juegue dos veces antes de que todos hayan jugado una. El avance es automático al terminar la partida y es idempotente por `matchId`: procesar dos veces el mismo resultado no duplica el avance. En eliminación doble, la final se juega a partido único —no hay _bracket reset_—, decisión registrada en ADR-029.

Los cruces tienen estados `SCHEDULED`, `READY`, `IN_PROGRESS`, `COMPLETED` y `FORFEITED`. Un cruce pasa a `READY` cuando ambos jugadores están definidos y hay sala aprovisionada; `roomId` lleva a `/mesa/:roomId`. Pasado `deadlineAt` sin que ambos se presenten, el cruce se cierra por incomparecencia con `forfeitReason`.

Desempate de posiciones, en orden: campeón, subcampeón, y después quien cayó en una ronda más avanzada; a igual ronda, mejor siembra. Quien todavía no perdió figura como “sigue en carrera”, nunca como eliminado.

### Premios

Los premios se pagan una sola vez por torneo y posición. Cada asiento del libro mayor usa `kind = "MISSION_REWARD"`, `referenceType = "tournament"`, `referenceId` del torneo e `idempotencyKey = "tournament:<id>:prize:<posición>"`. Reintentar el pago no acredita de nuevo; la tabla `tournament_awards` tiene un único por `(tournament, position)`. No existe entrada paga ni reintegro: si el torneo se cancela, no se paga nada.

### Acciones administrativas

Sesión `truco_admin_access`, permiso `tournaments:manage`, y auditoría con estado anterior y posterior.

| Método | Ruta                                         | Cuerpo                                                  | Resultado                                                |
| ------ | -------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------- |
| `GET`  | `/v1/admin/tournaments`                      | —                                                       | Listado con los privados de cualquier jugador.           |
| `POST` | `/v1/admin/tournaments`                      | Cuerpo de creación + `reason`                           | Crea el torneo como oficial y audita el motivo.          |
| `POST` | `/v1/admin/tournaments/:id/detail`           | —                                                       | Cuadro completo para staff. La lectura se audita.        |
| `POST` | `/v1/admin/tournaments/:id/cancel`           | `{ "reason": "10–500 caracteres" }`                     | Cancela; los premios no se pagan.                        |
| `POST` | `/v1/admin/tournaments/:id/advance`          | `{ "reason": "..." }`                                   | Empuja la ronda y cierra si ya terminó.                  |
| `POST` | `/v1/admin/tournaments/:id/resolve-incident` | `{ "matchId", "winnerUserId": uuid \| null, "reason" }` | Define el ganador a mano, o cierra el cruce sin ganador. |

El detalle de staff incluye los torneos privados aunque el operador no participe, pero no expone el código de invitación: el código sigue siendo del organizador. `resolve-incident` acepta `winnerUserId: null` para cerrar un cruce que no se jugó, y responde `409 CONFLICT` (`MATCH_ALREADY_RESOLVED`) si el cruce ya estaba cerrado.

### Errores esperables

| Situación                       | Respuesta                                                    |
| ------------------------------- | ------------------------------------------------------------ |
| Inscripción cerrada             | `409 CONFLICT`, `details.reason = "REGISTRATION_CLOSED"`     |
| Cupo lleno                      | `409 CONFLICT`, `details.reason = "TOURNAMENT_FULL"`         |
| Ya inscripto                    | `409 CONFLICT`, `details.reason = "ALREADY_REGISTERED"`      |
| Check-in fuera de ventana       | `409 CONFLICT`, `details.reason = "CHECK_IN_CLOSED"`         |
| Torneo privado ajeno            | `404 NOT_FOUND`, `details.reason = "TOURNAMENT_NOT_VISIBLE"` |
| Tope de torneos por cuenta o IP | `429 RATE_LIMITED`                                           |

Los límites de creación por cuenta e IP son configurables; cada creación consume la ventana correspondiente antes de validar el cuerpo del torneo.

## 11. Ligas por temporada — M10b (entrega 2)

Una liga es una temporada de una división (`BRONCE`, `PLATA`, `ORO`, `PLATINO`) en un modo (`1v1`
o `2v2`). Las partidas usan el aprovisionamiento de salas del lobby, son privadas, **no mueven el
rating** (`isCompetitive = false`) y nunca son contra bots. La inscripción es gratuita: no hay
cuerpo con precio en ningún contrato. Reglas completas en `docs/RULES.md` §14 y decisiones en los
ADR-034 y ADR-035.

### Jugador

| Método | Ruta                                      | Cuerpo                                    | Resultado                                                   |
| ------ | ----------------------------------------- | ----------------------------------------- | ----------------------------------------------------------- |
| `GET`  | `/v1/leagues`                             | — (`mode`, `division`, `status`, `limit`) | Listado con cupo, jornada actual y premios.                 |
| `POST` | `/v1/leagues`                             | `CreateLeagueRequest`                     | Crea la liga en `REGISTRATION`.                             |
| `GET`  | `/v1/leagues/:id`                         | —                                         | Detalle con tabla, jornadas, partidas y `myNextMatch`.      |
| `POST` | `/v1/leagues/:id/join`                    | `{}`                                      | Inscribe al jugador. Sin precio.                            |
| `POST` | `/v1/leagues/:id/leave`                   | `{}`                                      | Da de baja antes de que la liga arranque.                   |
| `POST` | `/v1/leagues/:id/start`                   | `{}`                                      | Arranca la liga y arma el calendario (organizador o staff). |
| `POST` | `/v1/leagues/matches/:matchId/reschedule` | `{ "reason": "5–300 caracteres" }`        | Reprograma la partida y extiende el plazo de la sala.       |

El calendario pide la temporada completa al crear (`season.label`, `startsAt`, `endsAt`), las
reglas de juego (las mismas del torneo), los plazos y las reglas de ascenso. `prizes` sólo admite
monedas virtuales y cosméticos; `official` lo resuelve el servidor según quién llama.

### Panel

Sesión `truco_admin_access`, permiso `leagues:manage` (MODERATOR y ADMIN) y motivo obligatorio en
cada acción. El cierre de temporada desde el panel es **el mismo camino** que el automático:
idempotente y transaccional, sin una segunda implementación.

| Método | Ruta                                      | Cuerpo                | Resultado                                                   |
| ------ | ----------------------------------------- | --------------------- | ----------------------------------------------------------- |
| `GET`  | `/v1/admin/leagues`                       | — (`status`)          | Listado con organizador y contadores.                       |
| `GET`  | `/v1/admin/leagues/:id/audit`             | —                     | Cierre, movimientos y jornada abierta (`currentRound`).     |
| `POST` | `/v1/admin/leagues/:id/start`             | `{}`                  | Arranca la liga; queda auditado.                            |
| `POST` | `/v1/admin/leagues/rounds/:roundId/close` | `{ "reason": "..." }` | Cierra la jornada y define lo que quedó sin jugar.          |
| `POST` | `/v1/admin/leagues/:id/close`             | `{ "reason": "..." }` | Cierra la temporada: tabla congelada, movimientos, premios. |

`GET /admin/leagues/:id/audit` devuelve `currentRound` con su `deadlineAt` porque es lo que el panel
necesita para cerrar la jornada correcta; sin ese dato tendría que adivinarla.

### Cierre de temporada

`POST /v1/leagues/:id/close` devuelve `LeagueCloseResult`:

```json
{
  "leagueId": "…",
  "finishedAt": "2027-03-01T12:00:00.000Z",
  "championUserId": "…",
  "promoted": ["…"],
  "relegated": ["…"],
  "awardedPrizes": 1,
  "forfeitedMatches": 4
}
```

- **Idempotente:** un reintento sobre una liga ya cerrada devuelve el resultado guardado con
  `awardedPrizes: 0` y los mismos ascensos y descensos.
- **Atómico:** si falla a mitad no queda tabla congelada, ni movimiento, ni premio; el reintento
  parte de cero.
- **Premios por el libro mayor inmutable:** `kind = "MISSION_REWARD"`, `referenceType = "league"`,
  `idempotencyKey = "league:<liga>:prize:<posición>:<usuario>"`, y `league_prize_awards` tiene único
  por `(liga, posición, usuario)`. **No se premia a quien no jugó** (`playedReal = 0`).
- `championUserId` es el primero de la tabla **que jugó de verdad**; si nadie jugó, es `null` y no
  se paga ningún premio.

### Errores esperables

| Situación                                       | Respuesta                                                            |
| ----------------------------------------------- | -------------------------------------------------------------------- |
| Inscripción cerrada o liga arrancada            | `409 CONFLICT`, `details.reason = "REGISTRATION_CLOSED"`             |
| Cupo lleno                                      | `409 CONFLICT`, `details.reason = "LEAGUE_FULL"`                     |
| Ya inscripto                                    | `409 CONFLICT`, `details.reason = "ALREADY_JOINED"`                  |
| División ya usada en la temporada               | `409 CONFLICT`, `details.reason = "DIVISION_ALREADY_EXISTS"`         |
| Liga en división sin escalón para subir o bajar | `400 VALIDATION_ERROR`, `details.reason = "INVALID_PROMOTION_RULES"` |
| Menos de dos jugadores al arrancar              | `409 CONFLICT`, `details.reason = "NOT_ENOUGH_PARTICIPANTS"`         |
| Reprogramación sobre el plazo                   | `409 CONFLICT`, `details.reason = "TOO_LATE_TO_RESCHEDULE"`          |
| Reprogramaciones agotadas                       | `409 CONFLICT`, `details.reason = "RESCHEDULE_LIMIT_REACHED"`        |
| Cerrar una liga que no está en juego            | `409 CONFLICT`, `details.reason = "LEAGUE_NOT_ACTIVE"`               |
| Tope de ligas por cuenta o IP                   | `429 RATE_LIMITED`                                                   |

Los topes anti-abuso (ligas activas por creador, altas por cuenta y por IP, inscripciones,
reprogramaciones y premio total) tienen valores de producción fijados y verificados en
`apps/api/src/modules/competition-limits/production-limits.spec.ts`; el stack E2E los eleva a
propósito para no medir sus propios límites.

> Los torneos (M10a), las ligas (M10b) y los espectadores (M10c) están en `docs/openapi.v1.json`
> (versión 0.9.0) y la paridad se verifica contra el router real en
> `apps/api/src/modules/openapi/tests/openapi-coverage.spec.ts`: cada ruta registrada tiene su
> entrada y ninguna entrada inventa una ruta.

## 12. Espectadores — M10c

Mirar una mesa es **sólo lectura y con retraso**. El retraso por defecto es de **60 s**
(configurable por el dueño entre 30 y 300 s) y existe porque un espectador en tiempo real es una
segunda pantalla para soplarle al compañero. Lo que el espectador recibe es una foto de la partida
con `delaySeconds` de antigüedad: **nunca** incluye cartas no jugadas de ningún asiento, ni señas,
ni el puntaje del envido antes de resolverse. Reglas y decisiones en ADR-036; amenazas cubiertas en
`docs/THREAT_MODEL.md`.

### Quién puede mirar (política)

| Origen de la mesa            | Se puede mirar                 | Motivo             |
| ---------------------------- | ------------------------------ | ------------------ |
| Mesa pública del lobby       | Sí                             | `PUBLIC_TABLE`     |
| Cruce de torneo oficial      | Sí                             | `TOURNAMENT`       |
| Partida de liga oficial      | Sí                             | `LEAGUE`           |
| Mesa privada: el dueño       | Sí                             | `OWNER_PERMISSION` |
| Mesa privada: enlace firmado | Sí, mientras no venció         | `SIGNED_LINK`      |
| Cruce de torneo privado      | No (sólo con enlace del dueño) | —                  |
| Partida de liga privada      | No                             | —                  |

Encima de eso, siempre: una cuenta con sanción vigente (`SUSPEND`/`BAN`) no mira, una mesa con la
que hay un bloqueo cruzado no se mira, un jugador de la mesa no se mira a sí mismo y una mesa llena
no admite más. Todas las rutas exigen sesión: **no hay espectador anónimo**.

### Rutas

| Método | Ruta                              | Cuerpo / query                                        | Resultado                                                        |
| ------ | --------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------- |
| `GET`  | `/v1/tables/spectators/defaults`  | —                                                     | Retraso (60) y tope (50) que aplica el producto.                 |
| `GET`  | `/v1/tables/:id/spectator-access` | `expires`, `link`, `sig` (opcionales, enlace firmado) | `allowed`, `policy`, `denialReason`, `delaySeconds`, `isPlayer`. |
| `POST` | `/v1/tables/:id/spectator-ticket` | los mismos parámetros de enlace                       | Ticket de WS con la sala y el motivo ya resueltos.               |
| `POST` | `/v1/tables/:id/spectators`       | `{ openToPublic, delaySeconds }` (dueño)              | Política aplicada y presencia actual.                            |
| `POST` | `/v1/tables/:id/spectators/link`  | `{ ttlMinutes }` (dueño, por defecto 120)             | `{ path, expiresAt }` para una mesa privada.                     |
| `GET`  | `/v1/tables/:id/spectators`       | — (dueño o staff)                                     | Quién está mirando.                                              |

Una mesa privada sin permiso responde `denialReason = "ROOM_NOT_FOUND"`, igual que una mesa
inexistente: la negativa no confirma que la mesa exista. Administrar una mesa privada ajena devuelve
**404** por la misma razón, no 403.

### WebSocket del espectador

El ticket se presenta en el handshake como cualquier otro. El socket queda marcado como audiencia:

- Recibe sólo `spectator.snapshot`, `spectator.chat` y `spectator.closed`.
- Puede emitir **un solo** evento de cliente: `spectator.chat` con `{ roomId, phraseId }` de la lista
  predefinida. Cualquier otro (`game.playCard`, `game.call`, `game.signal`, `table.ready`…) se
  rechaza con `error` antes de llegar a la sala.
- No ocupa asiento: su desconexión no dispara abandono, ni temporizador, ni cambio de estado.

`spectator.snapshot` (`SpectatorSnapshot`) trae `mode`, `rulesetCode`, `targetScore`, `status`,
`handNumber`, `manoSeat`, `activeSeat`, `scoresByTeam`, `seats` (asiento, equipo, apodo, bot,
conectado, se fue al mazo y **cuántas** cartas le quedan), `plays` (cartas **ya jugadas**) y `calls`
(familia, quién y resultado, sin puntos). Nada más: el esquema es `.strict()`.

### Topes y cuotas

| Límite                                  | Valor                                       |
| --------------------------------------- | ------------------------------------------- |
| Espectadores por mesa                   | 50                                          |
| Mesas miradas a la vez por cuenta       | 3                                           |
| Consultas de acceso por IP y por cuenta | 30 por minuto                               |
| Tickets de espectador por IP y cuenta   | 10 por minuto                               |
| Frases de chat de espectadores          | 1 cada 3 s y 20 por minuto por espectador   |
| Retraso                                 | 60 s por defecto; 30 s mínimo, 300 s máximo |

### Colusión (señales, sin sanciones)

`POST /v1/admin/competitive-reviews/sweep` con `{ "sinceHours": 72 }` y permiso `competitive:review`
analiza los cruces de torneo y las partidas de liga recientes y **abre casos de revisión** en la
misma cola que ya usa el panel (`GET /v1/admin/competitive-reviews`). Señales: cruces repetidos
(`REPEATED_TOURNAMENT_PAIR`, `REPEATED_LEAGUE_PAIR`), resultados que favorecen a un tercero
(`BENEFITS_THIRD_PARTY`) y desempeño anómalo (`ANOMALOUS_PERFORMANCE`). Ninguna aplica sanciones ni
altera resultados: la decisión es humana (ADR-037).

---

## 13. Comunidades y equipos — M11a

Una comunidad es un grupo con nombre, tablón de anuncios, salas privadas permanentes y una
clasificación interna. Un equipo (clan) es un plantel de jugadores con capitán que puede inscribirse
en torneos. **Nada de esto se paga**: no hay cuota, suscripción, compra de cupo ni beneficio por
dinero (regla 13).

### Roles y permisos

La matriz vive en `packages/shared/src/community/community.schema.ts`
(`COMMUNITY_ROLE_PERMISSIONS`) y **la verifica el servidor en cada petición**, no el cliente.

| Permiso                           | Dueño |          Moderador          | Miembro |
| --------------------------------- | :---: | :-------------------------: | :-----: |
| Ver tablón, clasificación y salas |  Sí   |             Sí              |   Sí    |
| Publicar en el tablón             |  Sí   |             Sí              |   No    |
| Aprobar/rechazar solicitudes      |  Sí   |             Sí              |   No    |
| Expulsar miembros                 |  Sí   | Sí (sólo de rango inferior) |   No    |
| Crear salas permanentes           |  Sí   |             Sí              |   No    |
| Editar nombre y descripción       |  Sí   |             Sí              |   No    |
| Rotar código y enlaces            |  Sí   |             Sí              |   No    |
| Cambiar roles                     |  Sí   |             No              |   No    |
| Transferir la propiedad           |  Sí   |             No              |   No    |
| Disolver la comunidad             |  Sí   |             No              |   No    |

Dos invariantes que el servidor hace cumplir aunque el cliente mienta:

- **Nadie modera a alguien de su misma jerarquía o superior** (`outranksCommunityRole`): un moderador
  no expulsa ni degrada a otro moderador, y nadie toca al dueño.
- **Siempre hay exactamente un dueño.** Transferir baja al dueño anterior a moderador en la misma
  transacción; el único parcial `community_members_single_owner_uniq` lo garantiza en la base.

### Rutas de comunidad

| Método   | Ruta                                            | Quién                                         | Resultado                                             |
| -------- | ----------------------------------------------- | --------------------------------------------- | ----------------------------------------------------- |
| `GET`    | `/v1/communities?scope=discover\|mine\|pending` | Sesión                                        | Listado con mi rol y si tengo solicitud pendiente.    |
| `POST`   | `/v1/communities`                               | Sesión (no invitado)                          | Crea la comunidad; el creador queda de dueño.         |
| `GET`    | `/v1/communities/:id`                           | Miembro, o cualquiera si es pública y activa  | Detalle con mis límites.                              |
| `PATCH`  | `/v1/communities/:id`                           | Dueño/moderador                               | Nombre, descripción, etiqueta, visibilidad.           |
| `POST`   | `/v1/communities/:id/join`                      | Sesión                                        | `public`, `code`, `link` o `request`.                 |
| `POST`   | `/v1/communities/:id/leave`                     | Miembro                                       | Sale, o retira su solicitud. El dueño no puede salir. |
| `GET`    | `/v1/communities/:id/members`                   | Miembro; padrón completo sólo gestión         | Miembros con rol y estado.                            |
| `POST`   | `/v1/communities/:id/members/:userId/decision`  | Dueño/moderador                               | `APPROVE` o `REJECT` (con motivo).                    |
| `DELETE` | `/v1/communities/:id/members/:userId`           | Dueño/moderador                               | Expulsa (o rechaza la solicitud).                     |
| `PATCH`  | `/v1/communities/:id/members/:userId/role`      | Sólo dueño                                    | `MODERATOR` o `MEMBER`.                               |
| `POST`   | `/v1/communities/:id/transfer`                  | Sólo dueño                                    | Pasa la propiedad a un miembro activo.                |
| `POST`   | `/v1/communities/:id/dissolve`                  | Sólo dueño                                    | Exige `{ "confirmation": "DISOLVER" }`.               |
| `GET`    | `/v1/communities/:id/code`                      | Dueño/moderador                               | Código vigente (lo genera si no hay).                 |
| `POST`   | `/v1/communities/:id/code/rotate`               | Dueño/moderador                               | Código nuevo; el anterior deja de servir.             |
| `POST`   | `/v1/communities/:id/link`                      | Dueño/moderador                               | Enlace firmado con vencimiento.                       |
| `GET`    | `/v1/communities/:id/bulletin`                  | Miembro                                       | Anuncios y eventos.                                   |
| `POST`   | `/v1/communities/:id/bulletin`                  | Dueño/moderador                               | `ANNOUNCEMENT` o `EVENT`.                             |
| `DELETE` | `/v1/communities/:id/bulletin/:postId`          | Dueño/moderador                               | Oculta (no borra).                                    |
| `GET`    | `/v1/communities/:id/standings`                 | Miembro                                       | Clasificación interna.                                |
| `GET`    | `/v1/communities/:id/rooms`                     | Miembro                                       | Salas permanentes con su espera.                      |
| `POST`   | `/v1/communities/:id/rooms`                     | Dueño/moderador                               | Crea una sala.                                        |
| `POST`   | `/v1/communities/:id/rooms/:roomId/queue`       | Miembro                                       | Entra a la lista de espera.                           |
| `GET`    | `/v1/communities/:id/teams`                     | Miembro, o público si la comunidad es pública | Equipos de la comunidad.                              |

### Cómo se entra

| Método    | Cuándo                                           | Qué pasa                                                                                                                 |
| --------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `public`  | Sólo comunidad **pública**                       | Membresía `ACTIVE` en el acto. En una privada devuelve **403**: no se convierte una entrada en una solicitud sin avisar. |
| `code`    | Comunidad privada con código                     | Membresía `ACTIVE`; un código inválido no consume cupo ni crea fila.                                                     |
| `link`    | Comunidad privada con enlace firmado             | Membresía `ACTIVE` si la firma y el vencimiento son válidos.                                                             |
| `request` | Sólo comunidad **privada**, con mensaje opcional | Queda `PENDING` hasta que un moderador la apruebe.                                                                       |

Quien fue **expulsado** no vuelve a entrar solo: necesita que un moderador lo readmita. Quien
**salió** puede volver a pedir ingreso.

### Cupo y concurrencia

El contador `communities.member_count` lo mantiene el trigger `community_members_counter_trg` a
partir de las filas `ACTIVE` **y** `PENDING`: una solicitud pendiente ocupa lugar, porque si no el
dueño podría aprobar a más gente de la que cabe. La reserva del último lugar se resuelve con
`SELECT … FOR UPDATE` sobre la comunidad y la verificación del cupo antes del `INSERT`, dentro de la
misma transacción; el que llega segundo espera y recibe `409` con `code: "ROOM_FULL"`.
(Ver ADR-038: el diseño original sumaba el lugar en el `UPDATE` y el trigger lo sumaba otra vez.)

### Tablón

- `ANNOUNCEMENT`: sólo texto, 1–280 caracteres.
- `EVENT`: además **título** (3–80) y **fecha futura**; la base exige los tres juntos y prohíbe
  título o fecha en un anuncio (`community_bulletin_event_chk`).
- Sin imágenes, sin HTML y **sin enlaces externos**: los rechaza el filtro del servidor
  (`community-content-policy.ts`) con `VALIDATION_ERROR` y un motivo legible.
- Los nombres de comunidad y de equipo pasan por el **mismo** filtro de términos que los apodos,
  incluido el normalizador que deshace leetspeak (`P3l0tud0` se bloquea igual que `pelotudo`).

### Clasificación interna

Derivada **sólo de partidas reales**: partidas con `ended_at`, no de práctica, sin bots, y donde
**todos** los asientos son miembros activos de la comunidad. Puntos = `victorias × 3 + derrotas`.
Ventana de 90 días y 50 filas. El cliente no puede enviar resultados: no hay ningún campo para eso.

### Equipos

| Método   | Ruta                                          | Quién      | Notas                                               |
| -------- | --------------------------------------------- | ---------- | --------------------------------------------------- |
| `GET`    | `/v1/teams?communityId=&mode=`                | Sesión     | Plantel de comunidad privada: sólo miembros.        |
| `POST`   | `/v1/teams`                                   | Sesión     | El creador es capitán.                              |
| `GET`    | `/v1/teams/:id`                               | Sesión     | Plantel y estadísticas.                             |
| `POST`   | `/v1/teams/:id/invitations`                   | Capitán    | Invitación válida 7 días.                           |
| `GET`    | `/v1/teams/invitations`                       | Sesión     | Mis invitaciones pendientes.                        |
| `POST`   | `/v1/teams/invitations/:invitationId/respond` | Invitado   | Una sola vez.                                       |
| `POST`   | `/v1/teams/:id/leave`                         | Integrante | El capitán no puede salir.                          |
| `DELETE` | `/v1/teams/:id/members/:userId`               | Capitán    | Expulsa a un integrante.                            |
| `POST`   | `/v1/teams/:id/captaincy`                     | Capitán    | `{ targetUserId }`.                                 |
| `DELETE` | `/v1/teams/:id`                               | Capitán    | Disuelve: el equipo queda `DISBANDED`, no se borra. |

**Un jugador tiene un solo equipo activo por modo**, garantizado por el índice parcial
`team_members_one_active_per_mode_uniq (user_id, mode) WHERE is_active`. El tamaño del plantel es el
mismo que el del equipo de torneo (`TEAM_ROSTER_SIZE`: 1 en `1v1`, 2 en `2v2`), para que un equipo
de comunidad pueda inscribirse en un torneo de M10a sin quedar corto ni sobrado.

Las estadísticas del equipo se **recalculan** desde `matches`/`match_players`
(`TeamsRepository.recomputeTeamStats`), no se incrementan: un reintento no las desborda. Sólo cuentan
partidas cerradas, no de práctica, donde todos los asientos son del plantel.

### Administración (staff)

| Método | Ruta                                              | Permiso                | Notas                                                           |
| ------ | ------------------------------------------------- | ---------------------- | --------------------------------------------------------------- |
| `GET`  | `/v1/admin/communities?status=`                   | `communities:moderate` | Incluye suspendidas y disueltas; con dueño y reportes abiertos. |
| `GET`  | `/v1/admin/communities/:id/audit`                 | `communities:moderate` | Bitácora de la comunidad.                                       |
| `POST` | `/v1/admin/communities/:id/suspend`               | `communities:moderate` | Reversible. Exige motivo.                                       |
| `POST` | `/v1/admin/communities/:id/unsuspend`             | `communities:moderate` | —                                                               |
| `POST` | `/v1/admin/communities/:id/dissolve`              | `communities:moderate` | Definitivo. Exige motivo.                                       |
| `POST` | `/v1/admin/communities/:id/bulletin/:postId/hide` | `communities:moderate` | Oculta una publicación.                                         |

Toda acción del staff queda **dos veces** registrada: en la bitácora de la comunidad (lo que ve el
dueño) y en `audit_logs` del panel (lo que ve el staff), con el motivo. Nada se borra.

### Códigos de error

| Situación                                     | HTTP    | `code`                    |
| --------------------------------------------- | ------- | ------------------------- |
| No soy miembro / mi rol no permite            | 403     | `FORBIDDEN`               |
| Comunidad privada, código o enlace inválidos  | 403     | `FORBIDDEN`               |
| Cupo de la comunidad o de la espera agotado   | 409     | `ROOM_FULL`               |
| Tope de comunidades, miembros o equipos       | 409     | `CONFLICT`                |
| Solicitud ya resuelta / ya estoy en un equipo | 409     | `CONFLICT`                |
| Comunidad suspendida o disuelta               | 403/404 | `FORBIDDEN` / `NOT_FOUND` |
| Texto rechazado por el filtro                 | 400     | `VALIDATION_ERROR`        |
| Demasiadas acciones por ventana               | 429     | `RATE_LIMITED`            |

No se agregaron códigos nuevos: se reutilizan los existentes del catálogo compartido.
