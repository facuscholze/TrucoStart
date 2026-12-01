# REPORTE DE CIERRE — M10c (espectadores)

**Rama / commit final / PR:** `arena/e2f28059-trucostart` / último commit de código **`8eb2668`**
(los posteriores sólo tocan `docs/`) / sin PR abierto — la entrega se empuja commit a commit sobre
la rama de la sesión, como el resto de la Etapa 3.

**CI:** el árbol de código de esta entrega es **`8eb2668`**, y su corrida es **`46530212890`** —
**7/7 jobs en verde**. El único cambio de código respecto de `30de0ce` es el paso de CI que publica
el nombre del test que falla; la corrida siguiente sobre documentación (`46532076325`, `acae323`)
también quedó **7/7**. En `46498806784` sobre `f455242` el paso nuevo **«Spectator accessibility audit
(WCAG 2.2 A/AA, 360 and 1200)»** pasó dentro del job de auditorías (paso 15 de 37, `success`).
También quedaron **7/7** `46506153103` (`30de0ce`), `46508249582` (`4de2c1b`), `46510209155`
(`95b0894`) y `46512174688` (`59fa943`).

**Una corrida intermedia falló y era una inestabilidad, no el producto:** `46518318173` sobre
`4643ca1` —un commit que **sólo cambiaba documentación**— cayó en «Run automated tests». El log de
ese job **no se pudo leer** (`EOF` al descargarlo, tres intentos), la suite completa de la API con
ese mismo árbol corrió en el sandbox con **48 archivos / 287 passed / 8 skipped**, y la corrida
siguiente del mismo árbol de código quedó en verde. Se registra como fallo de infraestructura del
runner, no como verificación: **no se sabe qué test falló**. Por eso el paso de tests ahora publica
su propia salida como anotación del check-run (ver `docs/ISSUES.md`, ISSUE-009).

| Job                                     | Resultado | Lo que prueba                                                               |
| --------------------------------------- | --------- | --------------------------------------------------------------------------- |
| Lint, Typecheck, Fast Tests & Build     | ✅ 3m12s  | `pnpm test` contra PostgreSQL 16 y Redis 7 reales, lint, formato y build.   |
| Tournament E2E (1v1 y 2v2 con equipos)  | ✅ 10m56s | Torneos de punta a punta, sin regresión por los cambios de espectadores.    |
| League E2E (jornada, tabla y cierre)    | ✅ 5m02s  | Liga real de 4 jugadores, incluido el botón «Mirar» en la jornada.          |
| Playwright (a11y 360/1200 + responsive) | ✅ 3m13s  | axe en rutas públicas, autenticadas, mesa, ligas **y vista de espectador**. |
| Engine slow tests (benchmarks)          | ✅ 1m50s  | Simulaciones y benchmarks del motor.                                        |
| Respaldo y restauración de PostgreSQL   | ✅ 51s    | Migraciones entran al respaldo y se restauran.                              |
| Perímetro (Caddy + IP real)             | ✅ 2m05s  | Compose de staging con las migraciones vigentes.                            |

### Hecho y verificado

- **Espectador de sólo lectura con retraso configurable (60 s por defecto, 30–300).** El retraso no
  es un `setTimeout` sobre el evento: la sala guarda una **cola de snapshots con su instante** y
  entrega el más reciente que ya cumplió el retraso. Evidencia:
  `apps/game-server/tests/spectators.spec.ts` → 7/7, caso «entrega la transmisión con el retraso
  configurado y no con el estado actual».
- **Cero información privada, con un test que recorre _todos_ los mensajes.** El caso «recorre todos
  los mensajes de un espectador y falla ante cualquier carta no jugada o seña» juega una partida
  real de dos asientos, junta el transcript completo de la audiencia y falla si (1) aparece un tipo
  de evento privado, (2) hay un campo prohibido a cualquier profundidad, (3) **cualquier carta
  nombrada no está entre las jugadas** por los asientos. Además hay una prueba negativa del detector
  (un payload con cartas propias o señas se detecta). Evidencia: mismo archivo, 7/7; la proyección
  es `apps/game-server/src/spectators/spectator-projection.ts` y el contrato
  `SpectatorSnapshotSchema` es `.strict()`.
- **Quién puede mirar, con política documentada.** Mesa pública (`PUBLIC_TABLE`), cruce de torneo
  oficial (`TOURNAMENT`), partida de liga oficial (`LEAGUE`), dueño (`OWNER_PERMISSION`) y enlace
  firmado con vencimiento (`SIGNED_LINK`); torneo privado y liga privada, no. Encima: sanción
  vigente, bloqueo cruzado con cualquier asiento, jugador de la mesa (no puede mirarse a sí mismo) y
  mesa llena. La negativa de una mesa privada responde **`ROOM_NOT_FOUND`**, igual que una
  inexistente. Evidencia: `apps/api/src/modules/spectators/tests/spectator-policy.spec.ts` → 7/7
  («mesa privada ajena responde igual que una inexistente», «con enlace firmado se mira una mesa
  privada, el enlace vence y no se puede falsificar», «un jugador de la mesa no puede mirarse a sí
  mismo»). Política escrita en `docs/API.md` §12 y ADR-036.
- **Topes, rate limit y conexiones por usuario.** 50 por mesa, 3 por cuenta (game-server), 30
  consultas de acceso y 10 tickets por minuto por IP y por cuenta (API, `SpectatorRateLimitService`
  sobre el `RATE_LIMIT_STORE` global: Redis en producción). Evidencia: caso «respeta el tope por
  mesa y por usuario, y el chat sólo acepta frases predefinidas» (game-server) y el contrato de
  topes en `docs/API.md` §12.
- **No afecta la partida.** El espectador vive **fuera de `socketsBySeat`**: no consume asiento, no
  recibe eventos de asiento/equipo, no puede emitir nada salvo `spectator.chat` (cualquier otro
  evento se rechaza antes de llegar a la sala) y su desconexión no dispara abandono ni temporizador.
  Evidencia: caso «el espectador no puede inyectar acciones de juego ni cantar» y «cerrar la sala
  cierra la transmisión sin sacar a nadie de la partida» (7/7).
- **El retraso no se esquiva reconectando.** Al volver, el espectador recibe el snapshot de
  `now − retraso` de ese momento y la cola no se reinicia; si el dueño **sube** el retraso, la cola
  se descarta y se vuelve a llenar (única forma de no revelar el tramo que el retraso nuevo debe
  tapar). Evidencia: caso «no se puede esquivar el retraso reconectando: al volver recibe el estado
  viejo».
- **Chat de espectadores: sólo frases predefinidas y moderado.** Lista blanca de 9 frases (la frase
  de equipo del chat de la mesa no está), anti-flood de 1 frase cada 3 s y 20 por minuto, y el
  mensaje se entrega **sólo a los demás espectadores**, nunca a los asientos. Evidencia:
  game-server 7/7; `apps/web/tests/m10c-espectador.spec.tsx` → 5/5 (el chat no tiene campo de texto
  libre y la frase de equipo no está disponible).
- **Web: vista de espectador legible a 360 px con el retraso en texto.** Ruta `/mesa/:id/mirar`,
  una columna, `text-white/60` como mínimo de contraste, aviso de retraso con `role="note"` y texto
  («Lo que ves pasó hace 60 segundos…»), tanteador, asientos con **cantidad** de cartas, cartas
  jugadas y cantos sin puntos. Botón «Mirar» en el lobby, en el cuadro de torneos y en la jornada de
  liga. Evidencia: `apps/web/tests/m10c-espectador.spec.tsx` 5/5, y la suite web completa
  **18 archivos / 107 pruebas** en verde.
- **Accesibilidad de la vista nueva, medida en CI (no estimada).** `apps/web/e2e/m10c-espectador-a11y.spec.ts`
  arma una mesa pública con dos invitados **jugando por WebSocket**, abre `/mesa/:id/mirar` con un
  tercer invitado (que no ocupa asiento: se verifica que `occupiedSeats` siga en 2) y audita axe
  WCAG 2.2 A/AA a **360 y 1200 px**, con chequeo de desborde horizontal a 360 y de tres invariantes
  en el DOM (retraso con texto, única carta nombrada = carta jugada, chat sin campo libre). Corrió
  en CI como paso propio en las dos corridas citadas: **`success`**, 0 infracciones y 0 desborde.
- **Colusión: señales ampliadas a torneos y ligas, con revisión humana y sin sanciones.**
  `REPEATED_TOURNAMENT_PAIR`, `REPEATED_LEAGUE_PAIR`, `BENEFITS_THIRD_PARTY` (severidad `HIGH`) y
  `ANOMALOUS_PERFORMANCE` entran a la misma cola del panel (`GET /v1/admin/competitive-reviews`) por
  `POST /v1/admin/competitive-reviews/sweep`, idempotente por huella SHA-256. Ninguna aplicación
  automática de sanciones ni alteración de resultados. Evidencia:
  `apps/api/src/modules/competition-signals/tests/competition-signals.spec.ts` → **4/4** (cruce
  limpio no abre caso; incomparecencia que favorece a un tercero abre `BENEFITS_THIRD_PARTY` con
  `evidence.message` que dice «No generan sanciones»; liga con 4 cruces del mismo par abre
  `REPEATED_LEAGUE_PAIR` y **una sola fila** tras correr el barrido dos veces; el barrido devuelve
  `matchesScanned > 0`).
- **OpenAPI y documentación.** El documento va en **0.9.0 con 97 paths / 110 operaciones / 159
  esquemas**; las 6 rutas de espectadores y el barrido de colusión están declaradas, y
  `openapi-coverage.spec.ts` (3/3) exige que toda ruta del router esté en el documento.
  ADR-036 (espectadores) y ADR-037 (señales) en `docs/DECISIONS.md`; 14 filas STRIDE nuevas en
  `docs/THREAT_MODEL.md`; bloque «[M10c] Espectadores» en `docs/LEGAL_CHECKLIST.md`; §12 en
  `docs/API.md`; estado en `docs/STATE.md`.
- **Costo de la audiencia, medido (no estimado).** `apps/game-server/scripts/perf/load-ws.mjs` con
  10 salas 1v1, 20 sockets de jugador, 3 acciones por socket y retraso de 1 s:

  | Escenario             | Conexiones WS | Acciones OK/total | p50     | p95         | p99     | Snapshots |
  | --------------------- | ------------- | ----------------- | ------- | ----------- | ------- | --------- |
  | Sin espectadores      | 20            | 50/60             | 1,16 ms | **3,64 ms** | 5,13 ms | —         |
  | 10 por sala (**100**) | 120           | 50/60             | 0,88 ms | **2,46 ms** | 5,12 ms | 3 900     |
  | 30 por sala (**300**) | 320           | 50/60             | 0,79 ms | **2,31 ms** | 4,75 ms | 11 760    |

  Repetida la tanda, p95 **3,84 / 3,05 / 3,34 ms**. En las dos corridas el escenario con más
  audiencia quedó **por debajo** del escenario sin audiencia: el tick es de 1 s por sala, no por
  espectador. Los 10 fallos por corrida son del benchmark (`RATE_LIMITED` de `table.ready`) y no
  entran en la latencia. Detalle en `docs/PERF.md`.

- **Corregido de paso un test de torneos no determinista** (`apps/api/src/modules/tournaments/tests/tournaments.spec.ts`,
  `30de0ce`): el caso 2v2 afirmaba que el campeón era «Equipo 1», pero el sembrado desempata por
  `createdAt` del equipo —que pone `defaultNow()` y no el reloj inyectado— y, con equipos creados
  en el mismo milisegundo, cae en el UUID: el campeón cambiaba entre corridas. Pasaba en local y
  falló en CI con `expected 'Equipo 2' to be 'Equipo 1'`. Ahora el test lee el campeón de la final
  real y comprueba lo que el producto promete: la tabla corona al ganador de la final, con sus dos
  integrantes y el premio por integrante. Evidencia: `vitest run
src/modules/tournaments/tests/tournaments.spec.ts` → **22 passed (22)**, tres corridas seguidas.
- **Suites completas con el árbol final:** API **48 archivos / 287 passed / 8 skipped**;
  `game-server` **15 archivos / 51 passed / 3 skipped**; web **18 archivos / 107 passed**;
  `tsc --noEmit` limpio en API, web y game-server.

### Hecho pero NO verificado

- **Capturas 360/1200 de la vista de espectador.** No se generaron: el sandbox no tiene Chromium
  funcional (falta `libnss3.so`; el fallback `@sparticuz/chromium` falla al lanzar) ni salida al CDN
  de Playwright. El script de capturas de ligas (`screenshots:m10b`) es reutilizable como base, pero
  no se escribió uno propio de espectador.
- **PostgreSQL y Redis reales en el sandbox.** Los números de API de este reporte salen de PGlite y
  almacenes en memoria (ISS-001); los reales son los del job de CI, que sí está en verde.
- **Medición de la audiencia con servicios reales.** El benchmark corre en loopback con
  `InMemoryGameStore`; no incluye latencia de red ni Redis/PostgreSQL. `perf.yml` no se corrió con
  el escenario de espectadores.

### No hecho

- **Historial de audiencia** (quién miró qué y cuándo): queda como riesgo abierto en
  `docs/THREAT_MODEL.md`. Hoy sólo se puede ver la presencia actual (`GET /v1/tables/:id/spectators`)
  y no queda rastro de quién miró una mesa después de que se va.
- **Capturas del panel de colusión** para la revisión humana: la ruta y la cola existen y están
  probadas, pero la pantalla del panel no se tocó en este módulo (usa la vista de casos ya existente)
  y no tiene captura nueva.

### Simulado, pendiente o no medido

- **Retraso de 60 s en el benchmark**: se midió con 1 s para no esperar un minuto por snapshot. El
  comportamiento es el mismo (la cola se indexa por instante), pero **la cifra de 300 snapshots por
  minuto por sala con el retraso real no se midió**.
- **Memoria por espectador**: no se reporta. Tres corridas del mismo escenario dieron `rssDelta` de
  +7,3 MB, +19,9 MB y −18,8 MB; el script dejó de publicar `memoryPerSpectatorKB` para que nadie
  decida capacidad sobre ruido del GC. La cifra de producción debe venir de
  `process_resident_memory_bytes` por mesa.
- **`STATE-08`** (k6 contra staging, OpenTelemetry/Sentry en infra real) y **`STATE-09`** (revisión
  legal Ley 25.326) siguen abiertos: no son de este módulo, pero la audiencia agrega datos de
  conexión que el legal tiene que mirar.

### Problemas y riesgos nuevos

- **Un espectador necesita cuenta**: es una decisión de producto (sin cuenta no hay a quién sancionar
  ni a quién aplicar el tope por usuario) y está en ADR-036, pero convierte «mirar una partida de un
  torneo» en un flujo con registro. Si se quisiera permitir audiencia anónima habría que abrir un
  ADR con el modelo de abuso, no relajar el guardia.
- **El retraso se evalúa al entrar, no se re-evalúa**: cerrar la ventana **no** expulsa a quien ya
  está mirando (ADR-036). Es deliberado, pero significa que un cambio de política del dueño no corta
  una transmisión en curso; si se necesita, hay que agregar un corte explícito y su evento.
- **`spectators.spec.ts` falló 1 de 3 veces** con el cronometraje del retraso al filo, en el sandbox,
  y pasó al reintentar. No reapareció en CI ni en las corridas posteriores. Si vuelve: subir el
  margen (`delay + tick(1 s) + margen`), nunca bajar el retraso.
- **La auditoría axe del espectador depende de que la partida arranque**: si en CI un asiento no
  juega sus primeras cartas, el spec falla con «la partida no arrancó» en vez de auditar una
  pantalla vacía. Es a propósito (una vista sin cartas jugadas no prueba nada), pero es el punto
  frágil del paso si el runner se pone lento.
- **Sin historial de audiencia**, un caso de colusión que involucre a un espectador que soplaba no
  deja evidencia posterior; las señales de `competition-signals` miran resultados, no audiencia.
- **Una corrida de CI falló sin dejar evidencia legible** (`46518318173`, ver «CI»). El log del job
  devuelve `EOF` al descargarlo, así que un fallo de tests en CI es hoy **indiagnosticable** desde
  fuera. Se mitigó haciendo que el paso publique las líneas de `FAIL`/`AssertionError` como anotación
  del check-run, pero la causa de esa corrida quedó sin determinar: puede ser un test al filo del
  timeout (como `ISSUE-007`) o el propio runner. Queda anotado como `ISSUE-009`.
- **Test de torneos no determinista, encontrado y corregido acá.** El caso 2v2 de
  `tournaments.spec.ts` afirmaba un campeón concreto («Equipo 1») cuando el cuadro depende del
  desempate del sembrado por `createdAt`, que pone la base y no el reloj inyectado. Falló en CI en
  un commit que **sólo tocaba documentación** —la firma clásica de un test frágil— y el test ahora
  verifica la propiedad real (la tabla corona a quien ganó la final). Queda anotado porque el mismo
  patrón (afirmar un id o un nombre concreto salido de un desempate por UUID) puede repetirse en
  otros casos de torneo.

### Próximo paso propuesto

La Etapa 3 queda cerrada con M10a, M10b y M10c. Antes de abrir la Etapa 4, lo que falta es
operativo: correr `perf.yml` con el escenario de espectadores contra servicios reales y generar las
capturas 360/1200 en un entorno con Chromium. **La Etapa 4 no se empieza sin pedido explícito.**
