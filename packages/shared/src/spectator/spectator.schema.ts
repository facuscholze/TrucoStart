import { z } from 'zod';
import { RoomIdSchema } from '../ws/room-id.js';

/**
 * Espectadores de partidas (M10c).
 *
 * Dos invariantes que el contrato hace explícitas y el servidor verifica con tests:
 *
 * 1. **Nunca hay información privada.** Lo que un espectador recibe es una proyección de la
 *    partida al momento `now − retraso`, y esa proyección no incluye cartas no jugadas de nadie
 *    (ni propias, ni ajenas), ni señas, ni la vista de un asiento. `SpectatorSnapshotSchema` es
 *    la lista completa de lo que puede ver; no hay campos opcionales con cartas.
 * 2. **El espectador no juega.** No hay tipos de evento de cliente para espectar desde un
 *    asiento: la audiencia llega por HTTP y sólo puede mandar frases predefinidas.
 */

/**
 * Retraso por defecto de la transmisión. 60 s es lo que neutraliza una señal de tiempo real
 * (por ejemplo, un espectador mirando desde otro dispositivo espiar las cartas del compañero):
 * cuando el espectador ve una jugada, la mano ya cerró.
 */
export const SPECTATOR_DEFAULT_DELAY_SECONDS = 60;

/** Límites duros del retraso configurable por mesa. */
export const SPECTATOR_MIN_DELAY_SECONDS = 30;
export const SPECTATOR_MAX_DELAY_SECONDS = 300;

/** Tope de espectadores simultáneos por mesa. */
export const SPECTATOR_MAX_PER_ROOM = 50;

/** Tope de espectadores por cuenta a la vez (una persona no ocupa diez salas). */
export const SPECTATOR_MAX_PER_USER = 3;

/** Frases que un espectador puede mandar: las mismas predefinidas del chat rápido. */
export const SPECTATOR_CHAT_PHRASE_IDS = [
  'buenas',
  'suerte',
  'cantalo',
  'mentiroso',
  'parda_la_mejor',
  'bien_jugada',
  'otra_vuelta',
  'emote_mate',
  'emote_aplauso',
] as const;
export const SpectatorChatPhraseIdSchema = z.enum(SPECTATOR_CHAT_PHRASE_IDS);
export type SpectatorChatPhraseId = z.infer<typeof SpectatorChatPhraseIdSchema>;

/** El chat rápido del asiento completo no incluye frases de equipo («paso_compa»): acá tampoco. */
export function isSpectatorChatPhrase(id: string): id is SpectatorChatPhraseId {
  return (SPECTATOR_CHAT_PHRASE_IDS as readonly string[]).includes(id);
}

/**
 * Por qué una mesa se puede mirar. La política se resuelve en la API y viaja al cliente para que
 * la interfaz explique el motivo del «no» sin adivinarlo.
 *
 * - `PUBLIC_TABLE`: mesa pública del lobby.
 * - `TOURNAMENT`: cruce de torneo (público u oficial). Un torneo privado no se retransmite.
 * - `LEAGUE`: partida de liga, sólo si la liga es oficial; una liga privada de club no se abre.
 * - `OWNER_PERMISSION`: mesa privada cuyo dueño habilitó espectadores.
 * - `SIGNED_LINK`: mesa privada con enlace firmado vigente (ver abajo).
 */
export const SpectatorAccessReasonSchema = z.enum([
  'PUBLIC_TABLE',
  'TOURNAMENT',
  'LEAGUE',
  'OWNER_PERMISSION',
  'SIGNED_LINK',
]);
export type SpectatorAccessReason = z.infer<typeof SpectatorAccessReasonSchema>;

export const SpectatorDenialReasonSchema = z.enum([
  'AUTHENTICATION_REQUIRED',
  'ROOM_NOT_FOUND',
  'PRIVATE_ROOM',
  'POLICY_NOT_OPEN',
  'SUSPENDED',
  'ROOM_FULL',
  'USER_LIMIT',
  'RATE_LIMITED',
  'LINK_EXPIRED',
  'LINK_INVALID',
  'SELF_SPECTATING',
]);
export type SpectatorDenialReason = z.infer<typeof SpectatorDenialReasonSchema>;

/**
 * Enlace firmado de espectador para una mesa privada.
 *
 * Se firma con el mismo secreto de sesión y un HMAC sobre `roomId|expiración`: no hace falta
 * guardar nada en base. Un enlace vencido se rechaza en la API, no en el navegador.
 */
export const SPECTATOR_LINK_DEFAULT_TTL_MINUTES = 120;
export const SPECTATOR_LINK_MAX_TTL_MINUTES = 24 * 60;

export const SpectatorLinkClaimsSchema = z.object({
  roomId: RoomIdSchema,
  /** Vencimiento en milisegundos desde epoch. */
  exp: z.number().int().positive(),
  /** Identificador del enlace, para auditoría y para no confundir dos enlaces del mismo dueño. */
  linkId: z.string().min(8).max(64),
});
export type SpectatorLinkClaims = z.infer<typeof SpectatorLinkClaimsSchema>;

/** Cuerpo de `POST /v1/tables/:id/spectators`: el dueño abre (o cierra) la mesa al público. */
export const SpectatorPolicyUpdateRequestSchema = z
  .object({
    /** `true` deja entrar sin enlace; `false` la vuelve privada otra vez. */
    openToPublic: z.boolean(),
    /** Retraso de la transmisión, en segundos. Se acota al rango del producto. */
    delaySeconds: z
      .number()
      .int()
      .min(SPECTATOR_MIN_DELAY_SECONDS)
      .max(SPECTATOR_MAX_DELAY_SECONDS)
      .default(SPECTATOR_DEFAULT_DELAY_SECONDS),
  })
  .strict();
export type SpectatorPolicyUpdateRequest = z.infer<typeof SpectatorPolicyUpdateRequestSchema>;

export const SpectatorPolicyResponseSchema = z
  .object({
    tableId: z.string().uuid(),
    openToPublic: z.boolean(),
    delaySeconds: z.number().int(),
    /** Cuántos espectadores hay ahora y cuál es el tope. */
    spectatorCount: z.number().int().nonnegative(),
    maxSpectators: z.number().int().positive(),
    /** Enlace firmado vigente, si el dueño lo pidió. */
    signedLink: z
      .object({
        path: z.string(),
        expiresAt: z.string(),
      })
      .nullable(),
  })
  .strict();
export type SpectatorPolicyResponse = z.infer<typeof SpectatorPolicyResponseSchema>;

export const CreateSpectatorLinkRequestSchema = z
  .object({
    ttlMinutes: z
      .number()
      .int()
      .min(1)
      .max(SPECTATOR_LINK_MAX_TTL_MINUTES)
      .default(SPECTATOR_LINK_DEFAULT_TTL_MINUTES),
  })
  .strict();
export type CreateSpectatorLinkRequest = z.infer<typeof CreateSpectatorLinkRequestSchema>;

export const SpectatorLinkResponseSchema = z
  .object({
    path: z.string(),
    expiresAt: z.string(),
  })
  .strict();
export type SpectatorLinkResponse = z.infer<typeof SpectatorLinkResponseSchema>;

/**
 * Resolución de acceso: es lo que pide la web antes de abrir el WebSocket del espectador.
 * La respuesta nunca incluye cartas: sólo si se puede mirar, por qué y con cuánto retraso.
 */
export const SpectatorAccessResponseSchema = z
  .object({
    allowed: z.boolean(),
    roomId: RoomIdSchema,
    mode: z.enum(['1v1', '2v2', '3v3']),
    policy: SpectatorAccessReasonSchema.nullable(),
    denialReason: SpectatorDenialReasonSchema.nullable(),
    delaySeconds: z.number().int(),
    /** Cuánto falta para que se cierre la ventana de retraso al entrar. */
    spectatorCount: z.number().int().nonnegative(),
    maxSpectators: z.number().int().positive(),
    /** `true` si quien consulta es uno de los jugadores de la mesa (no puede espiarse). */
    isPlayer: z.boolean(),
  })
  .strict();
export type SpectatorAccessResponse = z.infer<typeof SpectatorAccessResponseSchema>;

/**
 * Lo que sí ve un espectador, y **todo** lo que ve.
 *
 * `seats` no lleva cartas: sólo ocupación, apodo, equipo y si está conectado. `plays` son cartas
 * **ya jugadas**, con su asiento y su vuelta. No hay `view`, no hay `myCards`, no hay señas.
 */
export const SpectatorCardSchema = z.object({
  id: z.string(),
  rank: z.number().int(),
  suit: z.enum(['espadas', 'bastos', 'oros', 'copas']),
});

export const SpectatorSeatSchema = z
  .object({
    seat: z.number().int().nonnegative(),
    team: z.number().int().nonnegative(),
    nickname: z.string().nullable(),
    isBot: z.boolean(),
    connected: z.boolean(),
    folded: z.boolean(),
    remainingCardCount: z.number().int().nonnegative(),
  })
  .strict();

export const SpectatorPlaySchema = z
  .object({
    roundIndex: z.number().int().nonnegative(),
    seat: z.number().int().nonnegative(),
    team: z.number().int().nonnegative(),
    card: SpectatorCardSchema,
  })
  .strict();

export const SpectatorSnapshotSchema = z
  .object({
    roomId: RoomIdSchema,
    matchId: z.string().nullable(),
    mode: z.enum(['1v1', '2v2', '3v3']),
    rulesetCode: z.string(),
    targetScore: z.number().int().positive(),
    status: z.enum(['WAITING', 'IN_GAME', 'FINISHED']),
    handNumber: z.number().int().nonnegative(),
    manoSeat: z.number().int().nonnegative().nullable(),
    activeSeat: z.number().int().nonnegative().nullable(),
    scoresByTeam: z.record(z.string(), z.number().int().nonnegative()),
    seats: z.array(SpectatorSeatSchema),
    /** Cartas jugadas de la mano en curso (vueltas cerradas incluidas). */
    plays: z.array(SpectatorPlaySchema),
    /** Cantos de la mano en curso: familia, quién y resultado. Nunca la puntuación del envido. */
    calls: z.array(
      z
        .object({
          family: z.enum(['ENVIDO', 'FLOR', 'TRUCO']),
          seat: z.number().int().nonnegative(),
          bid: z.string(),
          resolved: z.enum(['PENDING', 'ACCEPTED', 'DECLINED']).nullable(),
        })
        .strict(),
    ),
    /** Cuánto retraso tiene la transmisión respecto del instante real. */
    delaySeconds: z.number().int(),
  })
  .strict();
export type SpectatorSnapshot = z.infer<typeof SpectatorSnapshotSchema>;

/** Chat de espectadores: sólo frases predefinidas, con el apodo de quien las manda. */
export const SpectatorChatMessageSchema = z
  .object({
    roomId: RoomIdSchema,
    spectatorId: z.string(),
    nickname: z.string(),
    phraseId: SpectatorChatPhraseIdSchema,
    text: z.string().max(120),
  })
  .strict();
export type SpectatorChatMessage = z.infer<typeof SpectatorChatMessageSchema>;

export const SpectatorChatRequestSchema = z
  .object({
    roomId: RoomIdSchema,
    phraseId: SpectatorChatPhraseIdSchema,
  })
  .strict();
export type SpectatorChatRequest = z.infer<typeof SpectatorChatRequestSchema>;

/** Lista de quién está mirando (para el panel y para el dueño de la mesa). */
export const SpectatorPresenceSchema = z
  .object({
    roomId: RoomIdSchema,
    count: z.number().int().nonnegative(),
    maxSpectators: z.number().int().positive(),
    spectators: z.array(
      z
        .object({
          spectatorId: z.string(),
          nickname: z.string().nullable(),
          joinedAt: z.string(),
          policy: SpectatorAccessReasonSchema,
        })
        .strict(),
    ),
  })
  .strict();
export type SpectatorPresence = z.infer<typeof SpectatorPresenceSchema>;

/**
 * Eventos que el `game-server` publica a un espectador. Sólo estos tres: un snapshot (que ya es
 * la proyección retrasada), un mensaje de chat y el cierre de la transmisión.
 */
export const SpectatorServerEventTypeSchema = z.enum([
  'spectator.snapshot',
  'spectator.chat',
  'spectator.closed',
]);

/** Motivo del cierre de la transmisión para un espectador. */
export const SpectatorClosedReasonSchema = z.enum([
  'MATCH_FINISHED',
  'ROOM_CLOSED',
  'POLICY_CHANGED',
  'EVICTED',
  'SERVER_SHUTDOWN',
]);
export type SpectatorClosedReason = z.infer<typeof SpectatorClosedReasonSchema>;

/**
 * Verificación de que un evento de partida puede entregarse a un espectador.
 *
 * Se aplica sobre lo que el `game-server` va a publicar: si el evento trae cartas de la mano de
 * un asiento (`game.dealt`, `game.turn`) o señas (`game.signalSent`), **no** se retransmite nunca,
 * ni siquiera retrasado: el snapshot del espectador se arma con la vista pública del motor, no con
 * los eventos privados. La función vive en `packages/shared` para que cliente y servidor midan lo
 * mismo, y para que el test de fuga recorra los mensajes con ella, no con una lista paralela.
 */
export const SPECTATOR_FORBIDDEN_EVENT_TYPES = [
  'game.dealt',
  'game.turn',
  'game.signalSent',
  'game.resync',
  'practice.hint',
] as const;

export function isEventAllowedForSpectator(type: string): boolean {
  return !(SPECTATOR_FORBIDDEN_EVENT_TYPES as readonly string[]).includes(type);
}

/**
 * ¿El payload contiene alguna carta no jugada?
 *
 * Un espectador no puede recibir `myCards`, `view`, `myRemainingCards`, `hand.myCards` ni nada que
 * se llame así. La comprobación es por nombre de campo y recorre el objeto completo, porque la
 * fuga no siempre viaja en el primer nivel (por ejemplo, dentro de `view`).
 */
const FORBIDDEN_CARD_FIELDS = new Set([
  'mycards',
  'myinitialcards',
  'myremainingcards',
  'remainingcards',
  'handcards',
  'view',
  'initialcards',
  'signals',
  'muteduntil',
]);

export function findForbiddenSpectatorField(value: unknown, path = '$'): string | null {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const found = findForbiddenSpectatorField(value[index], `${path}[${index}]`);
      if (found) return found;
    }
    return null;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_CARD_FIELDS.has(key.toLowerCase())) return `${path}.${key}`;
      const found = findForbiddenSpectatorField(nested, `${path}.${key}`);
      if (found) return found;
    }
  }
  return null;
}
