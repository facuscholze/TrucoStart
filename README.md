# Mesa de Truco (`TrucoStart`)

Plataforma web (PWA, mobile-first) de **truco argentino online en tiempo real**, construida en español rioplatense con servidor autoritativo, reglas auditables y entretenimiento puramente social/competitivo **sin dinero real ni pay-to-win**.

> El nombre de producto (`APP_NAME="Mesa de Truco"`) está parametrizado por configuración.

---

## Arranque completo en 1 comando (`pnpm dev:all`)

Requisitos previos: **Node.js 26** (la versión de [`.nvmrc`](./.nvmrc)), **pnpm 9.15.9** y **Docker
Desktop / Docker Engine** en ejecución.

Con otra major de Node, `pnpm dev`, `dev:all`, `build` y `test` cortan antes de arrancar con
`✖ Este repositorio usa Node 26 y estás corriendo Node …`. `nvm use` o `fnm use` toman la versión de
`.nvmrc`. Node 25 y posteriores ya no traen corepack, así que pnpm se instala con npm.

```bash
# 0. (sólo la primera vez) instalar pnpm si no lo tenés
npm install -g pnpm@9.15.9

# 1. Instalar dependencias del monorepo (obligatorio antes de todo lo demás)
pnpm install

# 2. Levantar todo el stack local en un solo comando:
#    - Copia .env.example -> .env si aún no existe
#    - Inicia PostgreSQL 16 y Redis 7 (docker compose up -d) y espera puertos listos
#    - Compila paquetes compartidos (@truco/engine, @truco/shared, @truco/ui)
#    - Ejecuta migraciones SQL y RuleSets oficiales (pnpm db:migrate)
#    - Carga cuentas de prueba de desarrollo (pnpm db:seed:dev)
#    - Inicia en paralelo API (:3001), Game Server (:3002) y Web PWA (:5173)
pnpm dev:all
```

`.env` se crea solo a partir de `.env.example` y **no hace falta editar nada** para desarrollo local:
los secretos de ejemplo ya cumplen el mínimo de 32 caracteres que valida el esquema de entorno.

#### Flags de `pnpm dev:all`

| Flag            | Qué hace                                                                          |
| --------------- | --------------------------------------------------------------------------------- |
| `--skip-docker` | No ejecuta `docker compose up -d`; usa PostgreSQL y Redis ya corriendo.           |
| `--skip-seed`   | No vuelve a cargar las cuentas de prueba (útil si ya las creaste o las editaste). |
| `--dry-run`     | Imprime los pasos que ejecutaría, sin levantar nada. Sirve para diagnosticar.     |

Se pasan después de `--` para que pnpm no se los coma: `pnpm dev:all -- --skip-docker --skip-seed`.
El panel **Admin no arranca con `dev:all`**: se levanta aparte (ver «Comandos de verificación»).

> **Windows (PowerShell, CMD o Git Bash).** El arranque está probado para que funcione sin ajustes:
> `scripts/dev-all.mjs` invoca a pnpm a través del CLI real (`node pnpm.cjs`) y no del shim `.cmd`,
> que es lo que produce `spawnSync pnpm ENOENT` si se lo llama desde otro proceso. Además,
> [`.gitattributes`](./.gitattributes) fuerza finales de línea LF en los scripts: sin eso, una
> descarga ZIP en Windows puede convertir `scripts/dev-all.mjs` a CRLF y Node falla con
> `SyntaxError: Invalid or unexpected token` en el shebang. Requisitos extra: **Docker Desktop
> iniciado** (el ícono de la ballena, no sólo instalado) y el repo clonado con `git clone`.

#### Si algo falla

| Síntoma                                                             | Causa y solución                                                                                               |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `spawnSync pnpm ENOENT` / `✖ No se pudo ejecutar "pnpm"`            | pnpm no está instalado: `npm install -g pnpm@9.15.9`, o corré el script con `pnpm dev:all` en vez de `node`.   |
| `SyntaxError: Invalid or unexpected token` en `scripts/dev-all.mjs` | El archivo tiene CRLF por una copia previa. Recloná con `git clone` (respeta `.gitattributes`).                |
| `✖ Faltan las dependencias del monorepo (node_modules)`             | `pnpm install` (el script corta antes de Docker para no perder tiempo).                                        |
| `✖ No se pudo conectar a PostgreSQL / Redis`                        | Docker Desktop no está corriendo, o los puertos 5432/6379 están ocupados: `docker compose ps` y revisá `.env`. |
| `ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL` en un build                     | Versión de Node fuera de rango: `node --version` debe ser 26.                                                  |

### Servicios locales por defecto

- **PWA Jugador (`@truco/web`):** `http://localhost:5173`
- **Mesa solo desarrollo vs. bots (`DEV`):** `http://localhost:5173/dev/mesa`
- **API HTTP (`@truco/api`):** `http://localhost:3001/v1/health`
- **Game Server WS (`@truco/game-server`):** `http://localhost:3002/health`
- **Panel Admin (`@truco/admin`):** `http://localhost:5174` — **no** lo levanta `dev:all`; en otra terminal: `pnpm --filter @truco/admin dev`

---

## Cuentas de prueba (`pnpm db:seed:dev`)

El seed de desarrollo (bloqueado automáticamente si `NODE_ENV=production`) crea de forma idempotente **4 cuentas verificadas** listas para probar partidas **1v1** y **2v2**:

| Email                 | Contraseña      | Apodo         | Perfil sugerido  |
| --------------------- | --------------- | ------------- | ---------------- |
| `facundo@truco.local` | `TrucoDev2026!` | `FacuCordoba` | Jugador 1 (Mano) |
| `lucia@truco.local`   | `TrucoDev2026!` | `LuciaDelSur` | Jugador 2        |
| `martin@truco.local`  | `TrucoDev2026!` | `TinchoMano`  | Jugador 3 (2v2)  |
| `sofia@truco.local`   | `TrucoDev2026!` | `SofiEnvido`  | Jugador 4 (2v2)  |

> Para **3v3** (truco de 6, 6 asientos) estas 4 cuentas no alcanzan. Completá los asientos
> restantes entrando como **invitado** en ventanas privadas, o probá el modo contra bots en
> [`/dev/mesa`](http://localhost:5173/dev/mesa), que sí soporta 3v3 sin más sesiones.

### Truco de 6 (`3v3`) — fuera del ranking

- Mesa de **6 asientos y 3 equipos de 2**; el compañero queda enfrentado (asientos 0-3, 1-4, 2-5)
  y el turno alterna los tres equipos. La geometría vive en un único lugar
  (`packages/shared/src/lobby/game-mode.ts`) y la comparten API, game-server y web.
- Es **social**: no suma Glicko-2, no entra en torneos ni en ligas y no aparece en el ranking
  (`/ranking` valida el modo y rechaza `3v3` en vez de devolver una lista vacía). Los contadores
  de estadísticas sí lo registran.
- Se elige desde **Inicio** (acceso rápido) o al crear/unirse a una mesa en el Lobby.

### Torneos, ligas y espectadores (M10a / M10b / M10c)

- **Torneos** ([`/torneos`](http://localhost:5173/torneos)): inscripción por equipo, brackets y
  avance de rondas. En esta etapa los torneos son de **1v1 y 2v2** (los equipos son de 2).
- **Ligas** ([`/ligas`](http://localhost:5173/ligas)): temporadas con tabla de posiciones y
  programación de partidas; el detalle de cada liga muestra sus integrantes y resultados.
- **Espectadores** (`/mesa/:roomId/mirar`): una mesa pública se puede mirar desde el Lobby con el
  botón **Mirar**. Las mesas privadas usan un **enlace firmado con vencimiento**
  (`POST /v1/tables/:id/spectators/link`, sólo el dueño); el enlace es
  `/mesa/<roomId>/mirar?expires=<ts>&link=<id>&sig=<hmac>`. La vista aplica un **retraso
  configurable** a las jugadas (no es tiempo real) y avisa cuando la sala se cierra o el acceso
  fue denegado.

### Competitivo, ratings y rankings (M9b)

- Desde **Inicio** se puede buscar una partida competitiva 1v1 o 2v2; la cola casual permanece separada. Sólo las partidas competitivas completas entre humanos actualizan Glicko-2. Las mesas de práctica y cualquier partida con bots quedan fuera.
- El ranking público está en [`/ranking`](http://localhost:5173/ranking), con filtros global/semanal/mensual y 1v1/2v2. Sólo aparecen cuentas que cumplen los mínimos y tienen `statsVisibility=ALL`; la tarjeta de perfil respeta los mismos controles de privacidad.
- Las señales de integridad (repetición de rivales, partidas cortas, abandonos coordinados y posible alimentación de cuentas nuevas) crean evidencia para **revisión humana**; no generan sanciones ni bloqueos automáticos. Moderadores autorizados operan la cola en el panel Admin.
- Los umbrales operativos están documentados en `.env.example`; los ratings y sus trabajos idempotentes se persisten en PostgreSQL y Redis es una proyección reconstruible.

---

## Cómo probar la mesa de juego en local

1. **Inspección inmediata contra bots del motor (sin segundo navegador):**
   - Con `pnpm dev:all` corriendo, abrí `http://localhost:5173/dev/mesa`.
   - Vas a ver el distintivo **`MODO DESARROLLO`** (esta ruta se elimina por completo del bundle productivo de `vite build`). Podés jugar manos completas 1v1 o 2v2 contra bots determinísticos del motor, abrir la bandeja agrupada de cantos (_Envido_, _Truco_, _Flor_), inspeccionar el anotador de fósforos y probar vistas móviles (`360px`), tablet (`768px`) y escritorio (`1200px`).

2. **Partida multijugador real conectada al `game-server` autoritativo:**
   - Abrí una ventana normal en `http://localhost:5173` y una ventana privada/incógnito en `http://localhost:5173` (para aislar cookies `HttpOnly` de sesión).
   - En la **Ventana 1**, entrá como invitado (o con `facundo@truco.local` / `TrucoDev2026!`), creá una mesa **1v1** (a 15 o 30 puntos, con o sin Flor) y copiá el **código de 6 caracteres**.
   - En la **Ventana 2**, entrá como invitado (o con `lucia@truco.local` / `TrucoDev2026!`) y unite con ese código.
   - Ambos jugadores se conectan al `game-server` solicitando un `ws-ticket` **single-use** nuevo en cada conexión y reconexión; al marcar **¡Listo!**, arranca la partida en tiempo real renderizando exclusivamente `viewFor` y las jugadas legales enviadas por el servidor.

3. **Suite E2E automatizada multi-cliente (sin `pnpm dev:all`, todo efímero):**
   - `pnpm --filter @truco/web build && pnpm --filter @truco/web test:e2e` levanta automáticamente `apps/api/scripts/e2e-stack.ts` (API `:3001` + `game-server` `:3002` con base de datos adaptativa) y `vite preview` en `http://localhost:4173`, ejecutando dos escenarios reales: **Desktop `1280x800`** (crear mesa, unirse por código, reconexión a mitad de mano con `game.rejoin`, partida completa, revancha y perfil con estadísticas reales) y **Mobile `360x800`** (mismo flujo con drawer de cantos y `/anotador` recargado sin red vía Service Worker).
   - El reparto es **determinístico**: `apps/api/scripts/e2e-stack.ts` fija `E2E_DEAL_SEED_HEX` (configurable por variable de entorno) y la suite verifica que ambos asientos reciben siempre exactamente las mismas cartas y que la revancha reparte igual, de modo que cada corrida juega la misma partida.
   - `pnpm --filter @truco/web screenshots:m5b` regenera las **20 capturas** (`360px` y `1200px`) de `docs/screenshots/` sembrando una partida y una mesa pública reales.

---

## Arquitectura del monorepo

```
/
├─ apps/
│  ├─ web/            # PWA jugador (React 18 + Vite + Tailwind + PWA)
│  ├─ admin/          # Panel administrativo aislado
│  ├─ api/            # NestJS + Fastify (/v1) + namespace WS /lobby
│  └─ game-server/    # Proceso autoritativo Socket.IO (single-writer por sala)
├─ packages/
│  ├─ truco-engine/   # Motor puro de reglas, RuleSets, viewFor, IA base
│  ├─ shared/         # Esquemas Zod, contratos REST/WS, anti-replay RPC, errores
│  ├─ ui/             # Sistema de diseño accesible (WCAG AA) y baraja española SVG (40 cartas)
│  └─ config/         # Presets compartidos de ESLint, TypeScript y Prettier
├─ scripts/           # Orquestación local unificada (dev-all.mjs)
├─ infra/             # Dockerfiles multi-stage, compose staging y scripts SQL
├─ docs/              # Memoria del proyecto, ADRs, reglas, API, eventos, capturas y runbooks
└─ .github/workflows/ # Integración continua (GitHub Actions con Postgres 16 + Redis 7)
```

---

## Comandos de verificación

```bash
pnpm lint          # ESLint en todo el workspace
pnpm typecheck     # Chequeo estricto TypeScript (strict + noUncheckedIndexedAccess)
pnpm format:check  # Verificación de formato Prettier
pnpm test          # Suite completa de tests (Vitest + fast-check)
pnpm build         # Compilación de todos los paquetes y aplicaciones

# E2E y capturas de la PWA (apps/web)
pnpm --filter @truco/web test:e2e        # Playwright multi-cliente (Desktop + Mobile)
pnpm --filter @truco/web screenshots:m5b # Regenera docs/screenshots/m5b-*.png

# Panel administrativo (apps/admin)
pnpm --filter @truco/admin dev           # http://localhost:5174 (proxy /v1 -> API :3001)
pnpm --filter @truco/admin test          # Suite del panel (login 2FA, RBAC, PII, auditoría)
```

### Variables de `.env` en la terminal

Algunas terminales cargan `.env` solas. En VS Code lo hace la extensión de Python cuando
`.vscode/settings.json` tiene `"python.terminal.useEnvFile": true`; todo lo que arranca desde esa
terminal hereda, por ejemplo, `GAME_SERVER_INTERNAL_URL`.

Los tests de la API y del game-server descartan esas variables
([`scripts/testing/isolate-test-env.mjs`](./scripts/testing/isolate-test-env.mjs)): sólo les llegan
las que lista `turbo.json`, igual con `pnpm test` que con `pnpm --filter <app> test`. Un comando que
no sea de tests, como `tsx` o `node`, sí las ve. Si molestan, apagá esa opción y abrí otra terminal.

### Crear el primer administrador (sin contraseñas por defecto)

No existe ningún endpoint que cree administradores: el alta inicial se hace por CLI y el comando
imprime **una sola vez** el secreto TOTP, la URI `otpauth://` y los códigos de recuperación de un solo uso.

```bash
pnpm --filter @truco/api admin:create -- \
  --email admin@truco.ar --nickname AdminPrincipal \
  --password 'UnaClaveMuyLarga123' --role ADMIN
```

Roles válidos: `SUPPORT`, `MODERATOR`, `ADMIN`. El 2FA (TOTP) es obligatorio para los tres.
El ingreso del panel usa la cookie `truco_admin_access` (`Path=/v1/admin`, `SameSite=Strict`, 30 min),
separada de las cookies de jugador.

> Las capturas del panel (`docs/screenshots/m7-panel-*.png`) se generan con `VITE_ADMIN_DEMO=1`,
> un cliente de demostración con datos de ejemplo que **nunca** se activa en producción.

---

## Documentación de referencia

- [`CLAUDE.md`](./CLAUDE.md) — Guía operativa, reglas absolutas y convenciones.
- [`docs/MASTER_PROMPT.md`](./docs/MASTER_PROMPT.md) — Especificación maestra íntegra del proyecto.
- [`docs/STATE.md`](./docs/STATE.md) — Estado vivo de módulos e inventario `STATE-xx`.
- [`docs/DECISIONS.md`](./docs/DECISIONS.md) — Registro de decisiones arquitectónicas.
- [`docs/BACKLOG.md`](./docs/BACKLOG.md) — Funcionalidades de Etapas 2 a 5.
- [`docs/ISSUES.md`](./docs/ISSUES.md) — Riesgos, deuda técnica y restricciones operativas.
- [`docs/CHANGELOG.md`](./docs/CHANGELOG.md) — Historial de entregas por módulo.
