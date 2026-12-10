# Runbooks operativos (`RUNBOOKS.md`)

Guía operativa del MVP: desarrollo local, observabilidad, SLO/alertas, respaldos y
restauración, rotación de claves, incidentes y drenaje del game-server.

> **Alcance real:** todo lo que requiere Docker, despliegue o carga de usuarios **no se
> ejecutó en el sandbox de desarrollo de M8** (no tiene Docker ni permite cargas grandes).
> Los procedimientos que dependen de eso están marcados **«pendiente de verificar en infra»**
> y automatizados en GitHub Actions cuando es posible.

---

## 1. Desarrollo local rápido

1. Copiar configuración base:
   ```bash
   cp .env.example .env
   ```
2. Levantar PostgreSQL 16 + Redis 7:
   ```bash
   docker compose up -d
   ```
3. Instalar y levantar aplicaciones:
   ```bash
   pnpm install
   pnpm dev
   ```
4. Verificar salud:
   ```bash
   curl -fsS http://localhost:3001/v1/health
   curl -fsS http://localhost:3001/v1/ready
   ```

---

## 2. Observabilidad

### 2.1 Logs estructurados

- Ambos servicios emiten **JSON** por stdout (pino) con `service`, `env` y, cuando existe,
  `correlationId`.
- `apps/api` acepta y propaga `x-correlation-id` (si el cliente no manda uno válido, genera
  24 hex). El `game-server` hace lo mismo en su HTTP interno y en el handshake WebSocket, y
  la API reenvía el id en las llamadas internas firmadas.
- **Nunca** se registran emails, cookies, tokens, contraseñas, manos ni ids de cartas:
  `LOG_REDACT_PATHS` (pino) + `redactLogPayload()` en el código comparten la misma lista
  (`packages/shared/src/observability/logging.ts`, test `observability.spec.ts`).
- El log de request usa el **patrón de ruta** (`/users/:id`), nunca la URL con ids o query
  string, para no filtrar datos personales ni inflar series.

```bash
# Seguir una request puntual de punta a punta
curl -H 'x-correlation-id: debug-0001' http://localhost:3001/v1/health
# En los logs de api y game-server buscar "debug-0001"
```

### 2.2 Métricas Prometheus

`GET /v1/metrics` (API) expone:

| Métrica                                                          | Tipo          | Qué mide                                         |
| ---------------------------------------------------------------- | ------------- | ------------------------------------------------ |
| `truco_http_requests_total{method,route,status}`                 | counter       | Requests por ruta declarada y estado             |
| `truco_http_request_duration_seconds`                            | histogram     | Latencia HTTP                                    |
| `truco_http_errors_total{error_code}`                            | counter       | Errores por código                               |
| `truco_active_matches`                                           | gauge         | Partidas sin terminar                            |
| `truco_open_reports`                                             | gauge         | Reportes `OPEN`/`IN_REVIEW`                      |
| `truco_admin_sessions_active`                                    | gauge         | Sesiones del panel vigentes                      |
| `truco_jobs_pending{queue}` / `truco_jobs_failed_total{queue}`   | gauge/counter | Cola BullMQ `match-lifecycle`                    |
| `truco_ws_connections`                                           | gauge         | Conexiones WS (desde el game-server)             |
| `truco_rooms_by_status{status}`                                  | gauge         | Salas por estado (desde el game-server)          |
| `truco_ws_reconnections_total`                                   | counter       | Reconexiones aceptadas                           |
| `truco_ws_errors_total`                                          | counter       | Errores de WebSocket                             |
| `truco_action_duration_seconds{action}`                          | histogram     | Latencia de acciones de juego                    |
| `truco_redis_errors_total{client,kind}`                          | counter       | Errores de Redis (API y game-server) por tipo    |
| `truco_competition_results_uncredited_total{competition,reason}` | counter       | Partidas de torneo o liga sin acreditar al cruce |

- `kind` separa `connection` (caída o corte de Redis: `ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`,
  conexión cerrada, reintentos agotados) de `other` (por ejemplo un bloqueo de job vencido en
  `client="lifecycle-worker"`). Una alerta de caída de Redis mira sólo `kind="connection"`.
- **Protección:** `Authorization: Bearer $METRICS_TOKEN`. Sin token configurado responde
  **503** (falla cerrado); con token inválido, **401**. La comparación es en tiempo constante.
- El game-server expone las mismas series en `GET /internal/metrics` (Bearer
  `INTERNAL_RPC_SECRET`); la API las consume y las re-publica para tener una sola URL.

```bash
export METRICS_TOKEN=$(openssl rand -hex 32)
curl -fsS -H "Authorization: Bearer $METRICS_TOKEN" http://localhost:3001/v1/metrics | head
```

Scrape y alertas listos para usar:

```bash
infra/prometheus/prometheus.yml     # job truco-api con credentials_file
infra/prometheus/alerts.yml         # SLOs (5xx, latencia, jobs, salas)
infra/grafana/dashboards/truco-mvp.json
infra/grafana/provisioning/…        # datasource + provider automáticos
```

El dashboard se importa con el datasource `Prometheus` (variable `DS_PROMETHEUS`).

### 2.3 SLO y alertas

| SLO                    | Objetivo               | Alerta                       |
| ---------------------- | ---------------------- | ---------------------------- |
| Disponibilidad API     | 99,5 % mensual         | `TrucoApiSinMetricas` (2 m)  |
| Errores 5xx            | < 2 % en 10 m          | `TrucoErrores5xxAltos`       |
| p95 latencia de acción | < 150 ms               | `TrucoLatenciaAccionAlta`    |
| Jobs fallidos          | 0 en 10 m              | `TrucoJobsFallidos`          |
| Salas vivas            | < 500 por proceso      | `TrucoSalasSinDrenar`        |
| Resultados acreditados | 0 sin acreditar en 1 h | `TrucoResultadoSinAcreditar` |

### 2.4 Trazas y errores (OTel / Sentry)

El código ya lee `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_SERVICE_NAME`,
`OTEL_TRACES_SAMPLER_ARG`, `SENTRY_DSN` y `SENTRY_TRACES_SAMPLE_RATE`
(`packages/shared/src/observability/tracing.ts`). **Los paquetes no están instalados** en el
repo (decisión: no cargar el MVP con SDKs opcionales). Para activarlos:

```bash
pnpm --filter @truco/api add @opentelemetry/sdk-node @sentry/node
pnpm --filter @truco/game-server add @opentelemetry/sdk-node @sentry/node

export OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp.tu-proveedor
export OTEL_SERVICE_NAME=truco-api
export SENTRY_DSN=https://<clave>@o0.ingest.sentry.io/0
pnpm dev
```

Sin los paquetes, `initializeTracing()` registra un aviso (`observabilidad_aviso`) y sigue
funcionando: la observabilidad **nunca** tumba el arranque.

---

## 3. Respaldos y restauración de PostgreSQL

Scripts: `infra/backups/backup-postgres.sh` y `infra/backups/restore-postgres.sh`.

> **Versión del cliente:** usá `pg_dump`/`pg_restore` de la **misma versión mayor que el
> servidor**. Con un cliente más nuevo (p. ej. 18 contra un servidor 16) el dump incluye
> `SET transaction_timeout` (parámetro de PG 17+) y la restauración falla. En el drill de CI
> los scripts se ejecutan dentro de la imagen `postgres:16-alpine` para garantizar la paridad.
> Prueba de restauración automatizada: job `backup-restore` de `.github/workflows/ci.yml`
> (migra, siembra, respalda, restaura en una base vacía y **compara conteos** de
> `users`, `matches`, `match_events`, `audit_logs`).

### 3.1 Respaldo

```bash
DATABASE_URL=postgresql://truco:clave@db:5432/truco \
BACKUP_DIR=/var/backups/truco \
BACKUP_RETENTION_DAYS=14 \
./infra/backups/backup-postgres.sh
```

- `pg_dump --format=custom` + verificación con `pg_restore --list` (falla si el dump queda vacío).
- Genera `truco-<timestamp>.dump` y `.sha256`; borra archivos más viejos que la retención.
- Programar por cron en la máquina del usuario o en el proveedor:
  ```cron
  15 3 * * * cd /srv/truco && DATABASE_URL="$DATABASE_URL" BACKUP_DIR=/var/backups/truco ./infra/backups/backup-postgres.sh >> /var/log/truco-backup.log 2>&1
  ```

### 3.2 Restauración (ensayo o recuperación real)

```bash
psql "$ADMIN_URL" -c "CREATE DATABASE truco_restore"
TARGET_DATABASE_URL=postgresql://truco:clave@db:5432/truco_restore \
./infra/backups/restore-postgres.sh /var/backups/truco/truco-20260101T030000Z.dump
```

- Verifica el `.sha256` antes de restaurar.
- **Base vacía (ensayo/recuperación limpia):** `RESTORE_ATOMIC=1` restaura en una sola
  transacción y sin `--clean`. Ojo: `pg_restore` no acepta `--clean` + `--single-transaction`
  sobre una base vacía (intenta borrar objetos que no existen), por eso están separados.
- **Base con datos (sobrescribir):** modo por defecto, `--clean --if-exists`: limpia los
  objetos del dump y los recrea; si algo falla queda a medias, así que restaurá siempre
  contra una base descartable.
- El script imprime el conteo de tablas críticas para comparar contra el origen.
- **Recuperación real:** frenar API y game-server → renombrar la base dañada → restaurar en
  la base nueva → actualizar `DATABASE_URL` → arrancar y verificar `/v1/ready`.

> **Estado:** scripts y job de CI escritos, pero **no ejecutados en este sandbox** (no hay
> PostgreSQL ni Docker). El job `backup-restore` es la verificación real: mirar su resultado
> en Actions antes de confiar en el procedimiento.

---

## 4. Rotación de claves

| Clave                       | Efecto de rotarla                                                      | Procedimiento                                                                                                                                                                                                       |
| --------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SESSION_SECRET`            | Invalida sesiones de jugadores y tickets WS                            | Cambiar, reiniciar API y game-server en la misma ventana (≤ 1 min). Los jugadores vuelven a entrar.                                                                                                                 |
| `INTERNAL_RPC_SECRET`       | Rompe las llamadas internas firmadas si los dos servicios no coinciden | Cambiar en API **y** game-server y reiniciar juntos; verificar `/v1/ready` y una sanción de prueba.                                                                                                                 |
| `ADMIN_TOTP_ENCRYPTION_KEY` | **Deja ilegible el secreto TOTP** guardado                             | No rotar sin re-alta: `pnpm --filter @truco/api admin:create -- --email … --role ADMIN` con la clave nueva y borrar el `admin_two_factor` viejo. La API responde `ADMIN_2FA_MISCONFIGURED` si la clave no coincide. |
| `SEED_ENCRYPTION_KEY`       | Impide descifrar semillas comprometidas de partidas viejas             | Rotar sólo con partidas terminadas; documentar la fecha de corte.                                                                                                                                                   |
| `METRICS_TOKEN`             | Corta el scrape                                                        | Actualizar token en Prometheus (`credentials_file`) y reiniciar la API.                                                                                                                                             |

---

## 5. Incidentes

### API caída

1. `curl -fsS https://api.tu-dominio/v1/health` y `/v1/ready` (ready valida base y Redis).
2. Ver logs por `errorCode` y `correlationId`; revisar `truco_http_errors_total`.
3. Si es base: ver estado del Postgres gestionado y reconexiones; último recurso, restaurar
   (sección 3.2).

### Errores 5xx

1. Dashboard «Truco Start — MVP» → panel de 5xx por `error_code`.
2. Filtrar logs por ese `correlationId` para reconstruir la request (sin datos personales).
3. Si viene de un deploy reciente: revertir la imagen (`docs/DEPLOY.md#rollback`).

### Latencia de acción

1. Comparar `truco_action_duration_seconds` por acción; revisar `truco_ws_connections` y
   `truco_rooms_by_status`.
2. Si el proceso está saturado: escalar horizontalmente el game-server (las salas tienen
   _owner lease_ en Redis) y drenar el nodo viejo (§6).

### Jobs fallidos

1. Revisar la DLQ (`match-lifecycle-dlq`) y los logs del consumer.
2. Corregir la causa y re-encolar; los jobs son idempotentes por `idempotencyKey`.

### Salas colgadas

1. `truco_rooms_by_status` sostenido y sin conexiones: revisar `IDLE_ROOM_TTL_MS` /
   `IDLE_ROOM_SWEEP_MS`.
2. El barrido destruye salas sin conexiones tras el TTL y emite `room.expired` a la API.

### Resultado sin acreditar

Una partida de torneo o de liga terminó y las cuentas ganadoras no señalan a un solo lado del
cruce, o a la liga le faltó el marcador de un lado (ISSUE-050). El cruce sigue pendiente y, si nadie
interviene, el vencimiento lo cierra por ausencia.

1. Log `competition_result_uncredited` con el cruce, la sala, la partida, las cuentas ganadoras y
   las de cada lado; `truco_competition_results_uncredited_total{competition,reason}` sube.
2. En el panel, «Integridad competitiva» tiene un caso `Resultado sin acreditar` (severidad `HIGH`)
   con la misma evidencia.
3. Revisar quién ocupó cada asiento de la sala (`table_seats`) contra los lados del cruce y definir
   el cruce a mano antes del vencimiento: en torneos, `POST /v1/admin/tournaments/:id/resolve-incident`
   («Resolver incidencia» del panel). Una partida de liga no se puede definir a mano (ISSUE-062).

---

## 6. Drenaje del game-server sin cortar partidas

1. `SIGTERM` al proceso: `main.ts` marca `setDraining(true)`, deja de aceptar salas nuevas y
   cierra el servidor (`server.close()`), mientras las salas terminan o expiran.
2. El balanceador debe dejar de mandar tráfico nuevo al nodo (health check en `/health`
   devuelve 200 sólo mientras no esté drenando, ver `docs/DEPLOY.md`).
3. Verificar `truco_rooms_by_status` del nodo hasta 0 y recién entonces retirarlo.
4. Las reconexiones de jugadores van a otro nodo: la sala se recupera desde Redis
   (`getOrRecoverRoom`).

> **Pendiente de verificar en infra:** el drenaje ordenado está implementado y testeado a
> nivel de proceso, pero el comportamiento detrás de un balanceador real no se probó acá.

### Apagado de la API

Con `SIGTERM`, Nest cierra en este orden (ADR-039):

1. `beforeApplicationShutdown`: el lobby desconecta sus sockets y espera las escrituras de presencia.
2. Cierre del servidor HTTP: los pedidos en curso terminan.
3. `onApplicationShutdown`: se cierran los stores de Redis (también el de nonces de las RPC
   internas, para que una RPC en curso todavía consuma su nonce) y la base.

El proceso sale con `143` (Nest relanza `SIGTERM`), no con `137`. Con un socket del lobby
conectado, el apagado tarda menos de un segundo (medido con `docker stop`: 398 ms). Lo cubre
`apps/api/src/modules/lobby/tests/api-sigterm.spec.ts`, que corre en Linux con PostgreSQL y Redis.

---

## 7. Perímetro: Caddy, firewall y IP real (M8c)

### 7.1 Qué expone el servidor

Sólo `caddy` publica puertos (**80/443** TCP y 443 UDP para HTTP/3). `api`, `game-server`,
`web`, `admin`, `postgres` y `redis` no publican puertos: se llega a ellos sólo por la red
`truco-net`. Comprobación:

```bash
docker compose -f infra/docker-compose.staging.yml ps --format json \
  | jq -r '.[] | .Service as $s | .Publishers[]? | select(.PublishedPort) | "\($s):\(.PublishedPort)"'
# Esperado: sólo caddy:80, caddy:443 (y caddy:443/udp)
node scripts/check-caddyfile.mjs          # verificación estática en CI
```

### 7.2 El firewall del proveedor es la defensa principal

`ufw` **no** filtra los puertos que publica Docker: el motor inserta reglas DNAT/ACCEPT en
`iptables` que se evalúan antes. La primera capa es el **security group** del proveedor
(sólo 22 desde la IP del operador + 80/443). La segunda es la cadena `DOCKER-USER`.

```bash
# Revisar que las reglas estén puestas (tras reinicios también):
sudo iptables -S DOCKER-USER | head -20
sudo ip6tables -S DOCKER-USER | head -5

# Reaplicar con los rangos de Cloudflare vigentes:
sudo SSH_ALLOW_FROM=<tu-ip>/32 ./scripts/cloudflare-ufw.sh apply

# Verificar desde FUERA del VPS que la IP directa rechaza conexiones:
./scripts/cloudflare-ufw.sh verify <ip-del-vps>
```

Si la IP directa responde en 80/443: revisar (1) DNS proxied en Cloudflare, (2) security
group del proveedor, (3) reglas `DOCKER-USER`. Ver `docs/DEPLOY.md#firewall-docker-se-salta-ufw`.

### 7.3 La IP del cliente es falsificable sólo si se configura mal

La IP resuelta se publica en `GET /v1/health` como `clientIp` (nunca el valor crudo del
cliente). Diagnóstico:

```bash
curl -s https://api.tu-dominio/v1/health | jq .clientIp          # IP del jugador
curl -s -H 'X-Forwarded-For: 203.0.113.9' \
     -H 'CF-Connecting-IP: 203.0.113.9' https://api.tu-dominio/v1/health | jq .clientIp
# Debe devolver la MISMA IP que arriba, no 203.0.113.9
```

Controles a revisar si el valor cambia con las cabeceras:

1. Caddy: `trusted_proxies static {$TRUSTED_PROXY_CIDRS}` + `client_ip_headers CF-Connecting-IP`
   y `header_up X-Forwarded-For {client_ip}` en los cuatro upstreams
   (`node scripts/verify-client-ip.mjs --caddyfile`).
2. API y game-server: `TRUSTED_PROXY_CIDRS=172.16.0.0/12` y `TRUSTED_PROXY_HEADER=x-forwarded-for`.
3. Que `TRUSTED_PROXY_CIDRS` no incluya `0.0.0.0/0` en ningún componente.

Prueba ejecutable (corre en CI contra el compose):

```bash
node scripts/test-client-ip-spoofing.mjs --url http://127.0.0.1:18080 --host api.localhost
```

### 7.4 Certificados TLS / ACME no emiten

1. `docker compose -f infra/docker-compose.staging.yml logs caddy | grep -i acme`.
2. Causas típicas: el registro DNS no está **proxied**, el puerto 80 no llega al VPS
   (security group o `DOCKER-USER`), o el dominio aún no apunta al servidor.
3. `ACME_EMAIL` debe ser una casilla real: Let's Encrypt la usa para avisar problemas.
4. El volumen `staging_caddy_data` guarda los certificados: **no borrarlo** en un redeploy
   (evita re-emitir y chocar con el rate limit de Let's Encrypt).

---

## 8. Panel administrativo

- Se sirve desde **origen distinto** al de jugadores (`admin.tu-dominio`), con `no-store`,
  `noindex` y CSP propia (`infra/docker/nginx-admin.conf`).
- Restricción por red: `ADMIN_ALLOWED_NETWORKS=10.0.0.0/8,203.0.113.7` (acepta IPv4/IPv6 y
  CIDR; vacío = sin restricción). Se evalúa **en el servidor en cada request**, antes de leer
  la cookie; una sesión robada no sirve desde otra red.
- Alta de administradores sólo por CLI y con 2FA obligatorio:
  ```bash
  pnpm --filter @truco/api admin:create -- --email admin@truco.ar --nickname Admin --password '…' --role ADMIN
  ```
- Si un admin pierde el teléfono: usar un código de recuperación (un solo uso). Si perdió
  ambos, re-alta por CLI y baja del registro viejo (`admin_two_factor`).

---

## 9. Base que salteó la migración `0015` (ISSUE-039)

Una base que aplicó `0014` antes de que existiera `0015` nunca aplica `0015`. Le faltan los tipos
`LEAGUE_ROUND_OPEN`, `LEAGUE_MATCH_PENDING` y `LEAGUE_SEASON_FINISHED` en el `CHECK`
`social_notifications_type_check`, así que todo aviso de liga falla al insertarse. Una base
creada cuando `0015` ya existía no tiene el problema.

**Por qué pasa.** En `apps/api/drizzle/meta/_journal.json`, el `when` de `0015` (1795814334327)
es menor que el de `0014` (1795814827296). El migrador de drizzle-orm 0.45
(`drizzle-orm/pg-core/dialect.js`, `migrate`) lee una sola vez la fila de
`drizzle.__drizzle_migrations` con el `created_at` más alto. Después aplica cada entrada del
journal cuyo `when` sea mayor, y guarda ese `when` como `created_at`. No compara hashes. Con
`0014` aplicada, el máximo es 1795814827296 y `0015` queda afuera para siempre.

### 9.1 Detectar

Sólo lectura, contra la base del `docker compose` de desarrollo (contenedor `truco-postgres`).
Usa el usuario y la base del contenedor, así que no hace falta escribir credenciales:

```bash
docker exec -i truco-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -A' <<'SQL'
BEGIN READ ONLY;
SELECT count(*) AS migraciones FROM drizzle.__drizzle_migrations;
SELECT pg_get_constraintdef(oid) LIKE '%LEAGUE_ROUND_OPEN%' AS tiene_0015
  FROM pg_constraint
 WHERE conname = 'social_notifications_type_check';
ROLLBACK;
SQL
```

- `tiene_0015` en `t`: la base está sana. Con el journal de hoy tiene 16 migraciones.
- `tiene_0015` en `f` y 15 migraciones: salteó `0015`. Seguí con §9.2.
- Para otra base del mismo servidor, por ejemplo `truco_e2e`, cambiá `"$POSTGRES_DB"` por su
  nombre.

### 9.2 Reparar

Si la rama ya tiene el journal corregido (plan de M11a, M11a-0 parte A), alcanza con migrar:

```bash
pnpm db:migrate
```

El `when` nuevo de `0015` supera al de `0014`, así que el migrador la aplica. En una base sana
también la aplica otra vez: es idempotente (`DROP CONSTRAINT IF EXISTS` y después
`ADD CONSTRAINT`) y deja una fila de más en `drizzle.__drizzle_migrations`.

Si la rama todavía no tiene esa corrección, aplicá `0015` a mano. Corré esto desde la raíz del
repo, en Git Bash o en otra shell POSIX. Aplica el SQL de la migración y registra la fila que
habría escrito el migrador, todo en una sola transacción (`-1`):

```bash
MIG=apps/api/drizzle/0015_m10b_league_notification_types.sql
HASH=$(node -e "process.stdout.write(require('crypto').createHash('sha256').update(require('fs').readFileSync(process.argv[1]).toString()).digest('hex'))" "$MIG")
{ cat "$MIG"; printf "\nINSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('%s', 1795814334327);\n" "$HASH"; } \
  | docker exec -i truco-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -v ON_ERROR_STOP=1 -1'
```

- El hash se calcula igual que en `readMigrationFiles` de drizzle-orm. El migrador no lo usa
  para decidir, pero así la tabla queda igual que la de una base sana.
- Volvé a correr §9.1: tiene que dar `t` y 16 migraciones.
- Cuando la rama reciba el journal corregido, `pnpm db:migrate` aplica `0015` una vez más, como
  en cualquier base sana.

> **Estado:** probado el 2026-12-07 en un PostgreSQL 16 descartable. La base salteada pasó de
> `f` y 15 filas a `t` y 16, con la misma fila (hash y `created_at`) que la base de desarrollo
> sana. Con una copia del journal corregido, la base salteada quedó en 16 filas y la reparada en 17.
