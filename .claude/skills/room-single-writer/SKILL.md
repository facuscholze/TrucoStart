---
name: room-single-writer
description: Verificación por exploración exhaustiva de órdenes del "un solo escritor por sala" del game-server (RoomActor/RoomManager). Usar antes y después de tocar apps/game-server/src/rooms/, la cola enqueue, la deduplicación de eventId, el arranque de partida, la expulsión por sanción o la interfaz GameStore.
---

# Un solo escritor por sala

**Promesa:** los pedidos que cambian una sala se aplican de a uno, y su resultado no depende de en
qué momento llegan.

**Daño si se rompe:** estado de partida pisado, acciones aplicadas dos veces o un jugador
sancionado que sigue sentado en una partida.

## Correr

Desde la raíz del repo, con `pnpm install` hecho (tarda unos segundos, sin Docker ni Java):

```bash
node .claude/skills/room-single-writer/check/run.mjs              # todos los escenarios
node .claude/skills/room-single-writer/check/run.mjs ambos-entran # uno solo
```

Sale con 0 si todo pasa y 1 si algún orden viola un invariante, con el orden más corto que lo logra.

## Herramienta

Exploración exhaustiva sin estado (model checking) sobre el `RoomManager` y el `RoomActor` reales,
escrita en `check/explore.mts`. Se eligió en vez de un modelo TLA+ porque la pregunta es sobre
órdenes de I/O y el código corre en un solo hilo: controlar cuándo termina cada llamada alcanza, y
no hay un modelo aparte que se pueda desincronizar. Las versiones salen de `pnpm-lock.yaml`.

## Invariantes

| Nombre             | En palabras                                                                 |
| ------------------ | --------------------------------------------------------------------------- |
| `ESCRITOR_UNICO`   | Las llamadas al store de un pedido no se intercalan con las de otro.        |
| `SEQ_CRECIENTE`    | El log de eventos tiene `seq` estrictamente creciente.                      |
| `UN_SOLO_ARRANQUE` | Hay a lo sumo un `game.started`.                                            |
| `EVENTO_UNA_VEZ`   | Un `eventId` retransmitido se aplica una sola vez.                          |
| `FIN_DEFINITIVO`   | Una sala `FINISHED` no vuelve a `IN_GAME`.                                  |
| `SANCION_EFECTIVA` | Tras `evictUser`, el sancionado no queda en una partida ni con sala activa. |
| `SIN_BLOQUEO`      | Todo pedido termina.                                                        |
| `SIN_EXCEPCIONES`  | Ningún pedido lanza.                                                        |

Escenarios (1v1): `ambos-entran`, `ambos-listos`, `retransmision-del-cliente`,
`sancion-al-arrancar`, `sancion-en-juego`.

## Estado conocido

`sancion-al-arrancar` **falla** en el código actual (`ISSUE-013` en `docs/ISSUES.md`). Los otros
cuatro pasan.

En palabras del código: p1 manda `table.ready`; mientras `startMatchIfAllReady` espera al store,
ya con `status = 'IN_GAME'` pero todavía sin `gameState`, llega `evictUser(p1)`.
`RoomActor.evictUser` no pasa por `enqueue`, así que `onTableLeave` corre en el medio,
`applyEngineActionInternal` sale temprano porque no hay `gameState`, y la partida arranca igual con
p1 sentado.

Cuando se arregle, este escenario tiene que pasar y hay que borrar esta sección.

## Leer un resultado

Un fallo es un orden de pasos. Antes de darlo por bug:

1. ¿Cada paso puede pasar así en producción? El explorador supone que cada conexión (store,
   publisher) responde en el orden en que se le pidió, como una conexión Redis, y que los pedidos
   externos llegan en cualquier momento.
2. Si el paso es imposible, es error del modelo: corregí `explore.mts` y explicá por qué.
3. Si es posible, es un bug. No debilites el invariante ni el escenario. Reportalo y no cambies
   código de producto sin que te lo pidan.

## Si el cambio es intencional

- Llamada nueva de `RoomManager` fuera de la cola: justificá por qué es segura antes de sumarla a
  `OUTSIDE_QUEUE`.
- Dependencia asíncrona nueva en `RoomActorDeps`: dale su propio `Channel`, o no se explora.
- Comportamiento nuevo que cambia el estado de la sala: agregá un escenario.
- Después de tocar el explorador, confirmá que todavía puede fallar (abajo).

## Confirmar que puede fallar

Cambios temporales en `apps/game-server/src/rooms/room-actor.ts`, restaurados con `git checkout`:

| Rotura                                                                    | Tiene que fallar                               |
| ------------------------------------------------------------------------- | ---------------------------------------------- |
| En `enqueue`, `const next = task();`                                      | `ambos-entran` (`ESCRITOR_UNICO`)              |
| Quitar `if (!this.recordEventId(msg.eventId)) return;` en `handleMessage` | `retransmision-del-cliente` (`EVENTO_UNA_VEZ`) |

## No cubre

- Timers (turno, aviso, gracia de reconexión), turnos de bot y el tick de espectadores.
- `handleDisconnect` por red, `game.rejoin`, `sweepIdleRooms`, `closeProvisionedRoom`,
  recuperación tras caída.
- Varias instancias del servidor sobre el mismo Redis (lease de sala).
- Fallos o rechazos de I/O, y el `moderationLookup`.
- Redis real: se usa `InMemoryGameStore` con respuestas demoradas.
- Mesas de 2v2 y 3v3, y secuencias más largas que las de cada escenario.

Que pase vale para esos escenarios y esos supuestos, no para todo el game-server.

## Cobertura y sincronía

| Archivo                                              | Funciones                                                                                                                                                                                                           |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/game-server/src/rooms/room-actor.ts`           | `enqueue`, `handleMessage`, `recordEventId`, `onTableJoin`, `onTableReady`, `startMatchIfAllReady`, `onChatQuick`, `onPlayerGameIntent`, `applyEngineActionInternal`, `persistAndEmit`, `evictUser`, `onTableLeave` |
| `apps/game-server/src/rooms/room-manager.ts`         | `provisionRoom`, `getOrRecoverRoom`, `dispatchClientMessage`, `evictUser`, `handleSocketDisconnect`                                                                                                                 |
| `apps/game-server/src/store/game-store.interface.ts` | `GameStore`                                                                                                                                                                                                         |

**Commit de sincronía:** `47c293a`. Para ver si hay que revisar la verificación:

```bash
git log --oneline 47c293a..HEAD -- apps/game-server/src/rooms apps/game-server/src/store/game-store.interface.ts
```

Avanzá el commit de sincronía solo después de confirmar que los escenarios y esta tabla describen
el código de ese commit.
