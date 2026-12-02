# Mesa privada 1v1

## Sub-features

- Crear mesa privada y obtener un código de 6 caracteres.
- Unirse con el código.
- Ready-check y reparto.
- Jugar una carta y que el rival la vea.
- Privacidad: nadie recibe las cartas en mano del otro.

## How to get to it (user POV)

`/acceso` → «Entrar como invitado» → `/lobby` → elegir puntos y visibilidad → «Crear mesa y
sentarme» → `/sala/:id`. El rival pega el código en el lobby (o en la home) y entra. Ambos tocan
«¡Estoy listo para jugar!» → `/mesa/:id`.

## Driving it with Playwright

`node .claude/skills/verify/scripts/drive.mjs mesa-privada [--mobile]`

Prueba: 3 cartas distintas por jugador, ninguna carta ajena en `ws-*.log`, y la carta jugada visible
en la pantalla del rival (`06-rival-ve-la-carta.png`).

## Gotchas

- Cada jugador necesita su propio contexto: las cookies son `HttpOnly` y se comparten por contexto.
- El turno vence a los 45 s en este stack; un recorrido lento puede ver jugadas automáticas.
- Reconexión, partida completa y revancha no están en este recorrido: ver
  `apps/web/e2e/m5b-multiclient.spec.ts`.
