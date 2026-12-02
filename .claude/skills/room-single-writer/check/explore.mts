/**
 * Exploración exhaustiva de órdenes sobre el `RoomManager`/`RoomActor` REALES.
 *
 * No hay modelo aparte: lo único controlado es CUÁNDO termina cada llamada de I/O y CUÁNDO llega
 * cada evento externo. Se recorren en profundidad todas las combinaciones de cada escenario.
 * Se corre con `node .claude/skills/room-single-writer/check/run.mjs`.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { AR_STANDARD_V1 } from '../../../../packages/truco-engine/src/rulesets.js';
import type { MatchLifecyclePublisher } from '../../../../apps/game-server/src/events/match-lifecycle-publisher.js';
import { RoomManager } from '../../../../apps/game-server/src/rooms/room-manager.js';
import type {
  GameStore,
  PersistedRoomSnapshot,
  PersistedSequencedEvent,
} from '../../../../apps/game-server/src/store/game-store.interface.js';
import { InMemoryGameStore } from '../../../../apps/game-server/src/store/in-memory-game-store.js';

const ROOM = '019a7e40-0000-7000-8000-00000000f001';
const USERS = ['019a7e40-0000-7000-8000-0000000000a0', '019a7e40-0000-7000-8000-0000000000a1'];
const SECRET = 'secreto-del-explorador-de-ordenes-32-chars!!';
const MAX_SCHEDULES = 50_000;

type Socket = Parameters<RoomManager['dispatchClientMessage']>[0];
type Claims = Parameters<RoomManager['dispatchClientMessage']>[1];
type Message = Parameters<RoomManager['dispatchClientMessage']>[2];

/** Qué pedido externo originó la llamada en curso. */
const origin = new AsyncLocalStorage<number>();
/**
 * Llamadas que no cuentan para ESCRITOR_UNICO: `RoomManager` las hace fuera de la cola de la sala
 * a propósito (lease) o como limpieza idempotente por usuario.
 */
const OUTSIDE_QUEUE = new Set(['claimRoomOwner', 'clearUserActiveRoom']);

/**
 * Cola FIFO de respuestas pendientes de una conexión. El efecto de cada llamada se aplica al
 * emitirla (como Redis, que ejecuta en orden de llegada); sólo se demora la respuesta.
 */
class Channel {
  private readonly queue: { label: string; release: () => void }[] = [];
  held = false;

  constructor(readonly name: string) {}

  defer<T>(label: string, result: Promise<T>): Promise<T> {
    if (!this.held) return result;
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ label, release: () => void result.then(resolve, reject) });
    });
  }

  next(): { label: string; release: () => void } | undefined {
    return this.queue[0];
  }

  releaseNext(): void {
    this.queue.shift()?.release();
  }
}

const short = (value: unknown): string => {
  const user = USERS.indexOf(String(value));
  return user >= 0 ? `p${user}` : value === ROOM ? 'sala' : '';
};

function buildWorld() {
  const memory = new InMemoryGameStore();
  const storeChannel = new Channel('store');
  const publisherChannel = new Channel('publisher');
  const savedSnapshots: PersistedRoomSnapshot[] = [];
  const savedEvents: PersistedSequencedEvent[] = [];
  const callOrigins: number[] = [];

  const store = new Proxy(memory, {
    get(target, property: string) {
      const member = Reflect.get(target, property) as unknown;
      if (typeof member !== 'function') return member;
      return (...args: unknown[]) => {
        const from = origin.getStore();
        if (from !== undefined && !OUTSIDE_QUEUE.has(property)) callOrigins.push(from);
        if (property === 'saveRoomStateAndEvents') {
          savedSnapshots.push(structuredClone(args[0] as PersistedRoomSnapshot));
          savedEvents.push(...structuredClone(args[1] as PersistedSequencedEvent[]));
        }
        const label = `store.${property}(${args.map(short).filter(Boolean).join(', ')})`;
        return storeChannel.defer(label, member.apply(target, args) as Promise<unknown>);
      };
    },
  }) as unknown as GameStore;

  const lifecyclePublisher: MatchLifecyclePublisher = {
    publish: (event) => publisherChannel.defer(`publisher.${event.kind}`, Promise.resolve()),
  } as MatchLifecyclePublisher;

  const manager = new RoomManager({
    store,
    lifecyclePublisher,
    seedEncryptionKey: SECRET,
    allowAdHocRooms: false,
    dealSeedHex: 'ab'.repeat(32),
  });

  const sockets = USERS.map((_, i) => {
    const socket = {
      id: `socket-${i}`,
      emit: () => true,
      disconnect: () => {
        void manager.handleSocketDisconnect(socket as unknown as Socket);
      },
    };
    return socket as unknown as Socket;
  });

  let eventCounter = 0;
  const send = (player: number, type: string, payload: object, eventId?: string) => {
    const claims = {
      jti: `jti-${player}-00000000`,
      userId: USERS[player]!,
      sessionId: `session-${player}-0001`,
      nickname: `p${player}`,
      exp: Number.MAX_SAFE_INTEGER,
    } as Claims;
    return manager.dispatchClientMessage(sockets[player]!, claims, {
      eventId: eventId ?? `evt-${player}-${++eventCounter}`,
      type,
      payload: { roomId: ROOM, ...payload },
    } as unknown as Message);
  };

  return {
    manager,
    memory,
    channels: [storeChannel, publisherChannel],
    savedSnapshots,
    savedEvents,
    callOrigins,
    send,
  };
}

type World = ReturnType<typeof buildWorld>;

/** Un paso que llega desde afuera. Se dispara sin esperar a que el servidor lo termine. */
interface External {
  readonly label: string;
  readonly fire: (world: World) => Promise<unknown>;
}

interface Scenario {
  readonly name: string;
  /** Pasos previos, ejecutados en orden y sin intercalar. */
  readonly setup: (world: World) => Promise<void>;
  /** Cada actor emite sus pasos en orden; entre actores no hay orden. */
  readonly actors: (world: World) => External[][];
  /** Usuario sancionado en el escenario, si hay alguno. */
  readonly sanctioned?: number;
}

const provision = (world: World) =>
  world.manager.provisionRoom({
    roomId: ROOM,
    mode: '1v1',
    visibility: 'PRIVATE',
    rulesetCode: 'ar-standard-v1',
    ruleset: AR_STANDARD_V1 as unknown as Record<string, unknown>,
    targetScore: 15,
    florEnabled: false,
    turnTimeoutMs: 120_000,
  });

const joinRoom = (player: number): External => ({
  label: `p${player} manda table.join`,
  fire: (world) => world.send(player, 'table.join', {}),
});

const join = async (world: World) => {
  await provision(world);
  await world.send(0, 'table.join', {});
  await world.send(1, 'table.join', {});
};

const startMatch = async (world: World) => {
  await join(world);
  await world.send(0, 'table.ready', { ready: true });
  await world.send(1, 'table.ready', { ready: true });
};

const ready = (player: number): External => ({
  label: `p${player} manda table.ready`,
  fire: (world) => world.send(player, 'table.ready', { ready: true }),
});

const sanction = (player: number): External => ({
  label: `API manda evictUser(p${player}, disconnect=true)`,
  fire: (world) => world.manager.evictUser(USERS[player]!, 'sanción', true),
});

const playFirstCard = (world: World): External => {
  const state = world.savedSnapshots.at(-1)!.gameState!;
  const seat = state.hand.activeSeat;
  const cardId = state.hand.remainingHandsBySeat[seat]![0]!.id;
  return {
    label: `p${seat} manda game.playCard`,
    fire: (w) => w.send(seat, 'game.playCard', { cardId }),
  };
};

const SCENARIOS: Scenario[] = [
  {
    name: 'ambos-entran',
    setup: provision,
    actors: () => [[joinRoom(0)], [joinRoom(1)]],
  },
  {
    name: 'ambos-listos',
    setup: join,
    actors: () => [[ready(0)], [ready(1)]],
  },
  {
    name: 'retransmision-del-cliente',
    setup: startMatch,
    actors: () => {
      const chat: External = {
        label: 'p0 manda chat.quick (mismo eventId)',
        fire: (w) => w.send(0, 'chat.quick', { phraseId: 'buenas' }, 'evt-repetido'),
      };
      return [[chat, chat], [ready(1)]];
    },
  },
  {
    name: 'sancion-al-arrancar',
    setup: async (world) => {
      await join(world);
      await world.send(0, 'table.ready', { ready: true });
    },
    actors: () => [[ready(1)], [sanction(1)]],
    sanctioned: 1,
  },
  {
    name: 'sancion-en-juego',
    setup: startMatch,
    actors: (world) => [[playFirstCard(world)], [sanction(1)]],
    sanctioned: 1,
  },
];

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
}

interface Violation {
  readonly invariant: string;
  readonly detail: string;
}

async function checkInvariants(world: World, scenario: Scenario): Promise<Violation[]> {
  const violations: Violation[] = [];
  const fail = (invariant: string, detail: string) => violations.push({ invariant, detail });

  const closed = new Set<number>();
  let current: number | undefined;
  for (const from of world.callOrigins) {
    if (from === current) continue;
    if (closed.has(from)) {
      fail('ESCRITOR_UNICO', `los pedidos se pisaron: ${world.callOrigins.join(',')}`);
      break;
    }
    if (current !== undefined) closed.add(current);
    current = from;
  }

  const seqs = world.savedEvents.map((e) => e.seq);
  if (seqs.some((seq, i) => i > 0 && seq <= seqs[i - 1]!)) {
    fail('SEQ_CRECIENTE', `el log de eventos quedó ${seqs.join(',')}`);
  }
  const starts = world.savedEvents.filter((e) => e.type === 'game.started').length;
  if (starts > 1) fail('UN_SOLO_ARRANQUE', `se emitieron ${starts} game.started`);

  const chats = world.savedEvents.filter((e) => e.type === 'chat.quickMessage').length;
  if (scenario.name === 'retransmision-del-cliente' && chats !== 1) {
    fail('EVENTO_UNA_VEZ', `un mismo eventId produjo ${chats} mensajes`);
  }

  let finished = false;
  for (const snapshot of world.savedSnapshots) {
    if (finished && snapshot.status === 'IN_GAME') fail('FIN_DEFINITIVO', 'la sala revivió');
    finished ||= snapshot.status === 'FINISHED';
  }

  if (scenario.sanctioned !== undefined) {
    const userId = USERS[scenario.sanctioned]!;
    const last = world.savedSnapshots.at(-1)!;
    if (last.status === 'IN_GAME' && last.seats.some((s) => s.userId === userId)) {
      fail(
        'SANCION_EFECTIVA',
        `p${scenario.sanctioned} fue expulsado y quedó sentado en una partida IN_GAME`,
      );
    }
    if ((await world.memory.getUserActiveRoom(userId)) === ROOM) {
      fail(
        'SANCION_EFECTIVA',
        `p${scenario.sanctioned} fue expulsado y quedó con la sala como activa`,
      );
    }
  }
  return violations;
}

/** Ejecuta una corrida siguiendo `prefix`; después del prefijo elige siempre la opción 0. */
async function runSchedule(scenario: Scenario, prefix: readonly number[]) {
  const world = buildWorld();
  await scenario.setup(world);
  for (const channel of world.channels) channel.held = true;

  const actors = scenario.actors(world);
  const choices: number[] = [];
  const widths: number[] = [];
  const trace: string[] = [];
  const running: Promise<unknown>[] = [];
  let settled = 0;
  const errors: string[] = [];

  for (;;) {
    await settle();
    const options: { label: string; apply: () => void }[] = [];
    for (const actor of actors) {
      const step = actor[0];
      if (!step) continue;
      options.push({
        label: step.label,
        apply: () => {
          actor.shift();
          const pedido = running.length + 1;
          running.push(
            origin
              .run(pedido, () => step.fire(world))
              .then(
                () => settled++,
                (error: unknown) => {
                  settled++;
                  errors.push(String(error));
                },
              ),
          );
        },
      });
    }
    for (const channel of world.channels) {
      const pending = channel.next();
      if (!pending) continue;
      options.push({
        label: `termina ${pending.label}`,
        apply: () => channel.releaseNext(),
      });
    }
    if (options.length === 0) break;

    const choice = prefix[choices.length] ?? 0;
    choices.push(choice);
    widths.push(options.length);
    trace.push(options[choice]!.label);
    options[choice]!.apply();
  }

  const violations = await checkInvariants(world, scenario);
  if (settled !== running.length) {
    violations.push({ invariant: 'SIN_BLOQUEO', detail: 'quedó un pedido sin terminar' });
  }
  for (const detail of errors) violations.push({ invariant: 'SIN_EXCEPCIONES', detail });
  world.manager.disposeLocalTimersOnly();
  return { choices, widths, trace, violations };
}

async function explore(scenario: Scenario) {
  const found = new Map<string, { detail: string; trace: string[]; count: number }>();
  let prefix: number[] | null = [];
  let schedules = 0;
  while (prefix) {
    if (++schedules > MAX_SCHEDULES) throw new Error(`${scenario.name}: se superó el tope`);
    const run = await runSchedule(scenario, prefix);
    for (const invariant of new Set(run.violations.map((v) => v.invariant))) {
      const detail = run.violations.find((v) => v.invariant === invariant)!.detail;
      const previous = found.get(invariant);
      const shorter = !previous || run.trace.length < previous.trace.length;
      found.set(invariant, {
        detail: shorter ? detail : previous.detail,
        trace: shorter ? run.trace : previous.trace,
        count: (previous?.count ?? 0) + 1,
      });
    }
    // Siguiente prefijo en orden de profundidad.
    prefix = null;
    for (let i = run.choices.length - 1; i >= 0; i--) {
      if (run.choices[i]! + 1 < run.widths[i]!) {
        prefix = [...run.choices.slice(0, i), run.choices[i]! + 1];
        break;
      }
    }
  }
  return { schedules, found };
}

let broken = false;
const only = process.argv[2];
for (const scenario of SCENARIOS.filter((s) => !only || s.name === only)) {
  const { schedules, found } = await explore(scenario);
  console.log(
    `${found.size === 0 ? 'PASA ' : 'FALLA'} ${scenario.name}: ${schedules} órdenes explorados`,
  );
  for (const [invariant, violation] of found) {
    broken = true;
    console.log(`  ${invariant} en ${violation.count}/${schedules}: ${violation.detail}`);
    console.log('  orden más corto:');
    violation.trace.forEach((step, i) => console.log(`    ${i + 1}. ${step}`));
  }
}
process.exit(broken ? 1 : 0);
