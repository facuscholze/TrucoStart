# Acceso y sesión

## Sub-features

- Entrar como invitado.
- Iniciar sesión con email y contraseña.
- Registrarse, recuperar contraseña, promover invitado.

## How to get to it (user POV)

`/acceso`, `/login`, `/registro`, `/recuperar`.

## Driving it with Playwright

Solo el invitado está cubierto, como primer paso de `mesa-privada` y `practica`
(`enterAsGuest` en `drive.mjs`). Prueba: la URL termina en `/lobby`.

Para login, este stack siembra `e2e-reporter@truco.ar` / `JugadorE2E2026!`
(`apps/api/scripts/e2e-stack.ts`, requiere `E2E_ADMIN=1`, que `up` ya define).

## Gotchas

- Las cuentas de `pnpm db:seed:dev` (`*@truco.local`) **no** existen en este stack.
- Registro y recuperación envían email por `ConsoleEmailProvider`; no hay recorrido todavía.
