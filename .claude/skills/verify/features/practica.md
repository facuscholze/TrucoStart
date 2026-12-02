# Práctica contra el bot

## Sub-features

- La mesa arranca sola con bots, etiquetados «Bot».
- Pista de entrenamiento (solo en práctica).
- Elegir modo, dificultad y puntos.

## How to get to it (user POV)

Con sesión (invitado alcanza): `/` → «Jugar contra la máquina» → `/mesa/:id?...practice=1`.

## Driving it with Playwright

`node .claude/skills/verify/scripts/drive.mjs practica [--mobile]`

Prueba: hay cartas, aparece «Bot» y la pista devuelve un texto (`summary.json` → `observed.hint`).

## Gotchas

- El recorrido usa las opciones por defecto. Dificultad, 2v2 y partida completa están en
  `apps/web/e2e/m6-practice.spec.ts`.
- El bot demora entre 600 y 1800 ms por decisión: esperá estados, no tiempos fijos.
