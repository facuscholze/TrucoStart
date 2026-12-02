---
name: verify
description: Maneja la app real de Mesa de Truco (PWA del jugador + API + game-server) como un usuario, con Playwright, y guarda evidencia. Usar para demostrar que un cambio en apps/web, apps/api, apps/game-server o packages/* funciona, antes de darlo por hecho.
---

# Verificar Mesa de Truco

Superficie principal: la PWA del jugador (`apps/web`). El panel admin (`apps/admin`) no está
cubierto acá; su harness es `apps/admin/e2e` (`apps/admin/playwright.config.ts`).

Todos los comandos se corren desde la raíz del repo. No hace falta Docker ni `.env`.

## Launch

Una sola vez por checkout:

```bash
pnpm install
pnpm --filter @truco/web exec playwright install chromium
```

Para levantar la app (de nuevo después de **cada** cambio de código, con `down` antes):

```bash
node .claude/skills/verify/scripts/stack.mjs up
```

`up` levanta `apps/api/scripts/e2e-stack.ts` (API `:3001`, game-server `:3002`, PGlite en memoria,
store de salas en memoria, reparto con semilla fija) y `vite preview` en `:4173`. Está listo cuando
imprime `LISTO`. Antes de levantar corre `pnpm build`, y se niega a arrancar si un puerto está
ocupado.

Los puertos son fijos, así que **no pueden convivir dos instancias**. Si el puerto es de otro
proceso (por ejemplo `pnpm dev:all` del usuario, que usa 3001/3002), no lo mates: avisá y frená.

Teardown: `node .claude/skills/verify/scripts/stack.mjs down`.

## Doctor

```bash
node .claude/skills/verify/scripts/stack.mjs doctor
```

Solo lee. Comprueba que los tres puertos sean de los procesos que levantó `up`, que respondan y que
el código no haya cambiado desde `up`. Correlo primero ante cualquier cosa rara. Sale con código 1 si la instancia
no sirve.

## Drive

```bash
node .claude/skills/verify/scripts/drive.mjs mesa-privada   # dos invitados, código, reparto, jugada
node .claude/skills/verify/scripts/drive.mjs practica       # contra el bot, con pista
node .claude/skills/verify/scripts/drive.mjs anotador       # anotador sin conexión
```

Flags: `--mobile` (360x800), `--headed`.

Para un recorrido nuevo, agregá una función a `journeys` en `drive.mjs` y su archivo en
[`features/`](./features/README.md). Selectores estables de este repo: roles y nombres accesibles
(`getByRole`), `data-testid` (`waiting-room-join-code`, `practice-hint-button`,
`practice-hint-text`), `svg[data-card-id]` para cartas y
`button:not([disabled]):has(svg[data-card-id])` para cartas jugables. Los specs de `apps/web/e2e/`
son la referencia de flujos más largos.

La suite E2E completa del repo es `pnpm --filter @truco/web test:e2e` (levanta su propio stack: hacé
`down` antes).

## Evidence

Cada corrida deja `.verify-evidence/<fecha>-<recorrido>/` (ignorado por git):

- `summary.json`: resultado, pasos con URL, valores observados y errores de consola.
- `NN-*.png`: captura antes y después de cada acción.
- `ws-<jugador>.log`: tramas WebSocket que recibió cada jugador.

Qué cuenta como prueba:

- Recorré el camino del usuario. No llames setters internos ni endpoints de prueba.
- Capturá la acción y el estado resultante, no solo la pantalla final. Mirá las capturas.
- Verificá el efecto del otro lado: lo que ve el rival, la trama WS, `localStorage`.
- Ante cambios en `viewFor`, eventos o proyección, el chequeo de privacidad de `mesa-privada` es
  obligatorio: ningún jugador recibe una carta en mano del otro.
- Errores de consola esperados: un `401` por jugador al cargar sin sesión, y
  `ERR_INTERNET_DISCONNECTED` en `anotador`. Cualquier otro se investiga.

Un `PASS` acá no prueba nada sobre PostgreSQL, Redis, BullMQ, nginx/Caddy, TLS, email, OAuth ni
captcha: esta instancia usa sustitutos en memoria. Esos caminos se prueban en CI o en staging.

## Cleanup

```bash
node .claude/skills/verify/scripts/stack.mjs down
```

Mata solo los PID que `up` registró y que todavía escuchan en sus puertos, y borra
`.verify-evidence/.run/`. La evidencia de cada corrida queda. Nunca mates `node` por nombre.

## Helpers

- [`scripts/stack.mjs`](./scripts/stack.mjs): `up`, `doctor`, `down`.
- [`scripts/drive.mjs`](./scripts/drive.mjs): recorridos y captura de evidencia.
