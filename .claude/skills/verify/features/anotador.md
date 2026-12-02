# Anotador sin conexión

## Sub-features

- Sumar tantos por equipo.
- Persistir en `localStorage` (`truco_offline_scorer_v1`).
- Abrir y recargar sin red (Service Worker).

## How to get to it (user POV)

`/anotador`. No requiere sesión.

## Driving it with Playwright

`node .claude/skills/verify/scripts/drive.mjs anotador [--mobile]`

Prueba: «5 malas» antes y después de recargar sin red, y `usScore: 5` en `localStorage`.

## Gotchas

- El Service Worker solo existe en el build (`vite preview`), no en `vite` dev.
- Hay que esperar `navigator.serviceWorker.ready` antes de cortar la red.
