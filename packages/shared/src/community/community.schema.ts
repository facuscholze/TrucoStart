import { z } from 'zod';
import { CompetitiveModeSchema } from '../lobby/game-mode.js';

/**
 * Contratos de comunidades y equipos (M11a), compartidos por API, web y admin.
 *
 * Invariantes de producto (regla 13 de `CLAUDE.md`):
 * - Una comunidad **nunca** cobra membresía, entrada ni cuota: no existe campo de precio,
 *   pago ni contraprestación en ningún contrato. La pertenencia es gratuita.
 * - No hay transferencia de bienes entre jugadores: la comunidad no tiene caja, monedas
 *   ni inventario propio. Lo único que administra es a sus miembros, su tablón y sus salas.
 * - Las clasificaciones internas se derivan de partidas reales ya persistidas; no se
 *   aceptan puntos enviados por el cliente.
 */

// --------------------------------------------------------------------------- límites

/** Límites de texto. Son los que valida el servidor y los que muestra la UI. */
export const COMMUNITY_NAME_MIN_LENGTH = 3;
export const COMMUNITY_NAME_MAX_LENGTH = 40;
export const COMMUNITY_DESCRIPTION_MAX_LENGTH = 280;
export const COMMUNITY_TAG_MAX_LENGTH = 5;
export const BULLETIN_POST_MAX_LENGTH = 280;
export const BULLETIN_EVENT_TITLE_MAX_LENGTH = 80;
export const TEAM_NAME_MIN_LENGTH = 3;
export const TEAM_NAME_MAX_LENGTH = 40;

/**
 * El nombre de una comunidad o equipo es texto visible para otros: se valida con el
 * mismo filtro de apodos (`validateNickname`-style) porque un nombre reservado
 * («admin», «oficial») suplantaría a la plataforma.
 */
export const CommunityNameSchema = z
  .string()
  .trim()
  .min(COMMUNITY_NAME_MIN_LENGTH)
  .max(COMMUNITY_NAME_MAX_LENGTH);

export const CommunityDescriptionSchema = z.string().trim().max(COMMUNITY_DESCRIPTION_MAX_LENGTH);

/**
 * Etiqueta corta opcional (hasta 5 caracteres, alfanumérica). Se muestra junto al apodo
 * del miembro y sirve para reconocerse; no es un identificador único global.
 */
export const CommunityTagSchema = z
  .string()
  .trim()
  .min(2)
  .max(COMMUNITY_TAG_MAX_LENGTH)
  .regex(/^[A-Za-z0-9]+$/, 'La etiqueta admite sólo letras y números');

// --------------------------------------------------------------------------- roles

/**
 * Roles de una comunidad, de mayor a menor autoridad.
 *
 * La autoridad efectiva vive acá y no en la UI: `communityPermissionsFor(role)` es la
 * única fuente y el servicio la consulta en cada mutación. Un `MEMBER` nunca obtiene un
 * permiso de `MODERATOR` aunque el cliente lo pida.
 */
export const CommunityRoleSchema = z.enum(['OWNER', 'MODERATOR', 'MEMBER']);
export type CommunityRole = z.infer<typeof CommunityRoleSchema>;

/** Orden numérico del rol: sirve para comparar autoridad («sólo un superior expulsa»). */
export const COMMUNITY_ROLE_RANK: Readonly<Record<CommunityRole, number>> = Object.freeze({
  OWNER: 30,
  MODERATOR: 20,
  MEMBER: 10,
});

export const CommunityPermissionSchema = z.enum([
  /** Editar nombre, descripción, visibilidad y etiqueta. */
  'community:edit',
  /** Expulsar miembros con menos autoridad, aprobar y rechazar solicitudes. */
  'community:moderate_members',
  /** Promover a moderador y degradar a moderador. */
  'community:manage_roles',
  /** Publicar, editar y borrar anuncios del tablón. */
  'community:publish',
  /** Crear y cerrar eventos del tablón. */
  'community:schedule',
  /** Reservar salas permanentes de la comunidad. */
  'community:reserve_rooms',
  /** Transferir la propiedad (sólo el dueño, a un miembro). */
  'community:transfer',
  /** Disolver la comunidad (sólo el dueño). */
  'community:dissolve',
]);
export type CommunityPermission = z.infer<typeof CommunityPermissionSchema>;

/**
 * Matriz de permisos por rol. Es la única fuente de verdad: la API la evalúa en el
 * servidor y el panel/web sólo la usa para no mostrar acciones imposibles.
 *
 * Decisiones:
 * - El `MODERATOR` modera personas y contenido, pero **no** cambia roles ni la identidad
 *   de la comunidad: eso queda en el dueño. Evita que dos moderadores se promuevan entre
 *   sí para escalar.
 * - Sólo el `OWNER` transfiere la propiedad y disuelve. Son operaciones irreversibles.
 * - `MEMBER` no tiene permisos: leer el tablón y las salas no es un permiso de mutación.
 */
export const COMMUNITY_ROLE_PERMISSIONS: Readonly<
  Record<CommunityRole, readonly CommunityPermission[]>
> = Object.freeze({
  OWNER: Object.freeze([
    'community:edit',
    'community:moderate_members',
    'community:manage_roles',
    'community:publish',
    'community:schedule',
    'community:reserve_rooms',
    'community:transfer',
    'community:dissolve',
  ] as const),
  MODERATOR: Object.freeze([
    'community:moderate_members',
    'community:publish',
    'community:schedule',
    'community:reserve_rooms',
  ] as const),
  MEMBER: Object.freeze([] as const),
});

export function communityPermissionsFor(role: CommunityRole): readonly CommunityPermission[] {
  return COMMUNITY_ROLE_PERMISSIONS[role];
}

export function canCommunity(role: CommunityRole | null, permission: CommunityPermission): boolean {
  if (role === null) return false;
  return COMMUNITY_ROLE_PERMISSIONS[role].includes(permission);
}

/**
 * ¿`actor` tiene más autoridad que `target`? Se usa para expulsar, promover y degradar:
 * nadie toca a alguien de su misma jerarquía o superior, y el dueño no se autoexpulsa.
 */
export function outranksCommunityRole(actor: CommunityRole, target: CommunityRole): boolean {
  return COMMUNITY_ROLE_RANK[actor] > COMMUNITY_ROLE_RANK[target];
}

// --------------------------------------------------------------------------- visibilidad

/**
 * `PUBLIC`: aparece en el descubrimiento y cualquiera puede unirse sin código.
 * `PRIVATE`: no aparece en el descubrimiento; se entra por código, por enlace firmado o
 *            por solicitud que un moderador aprueba.
 */
export const CommunityVisibilitySchema = z.enum(['PUBLIC', 'PRIVATE']);
export type CommunityVisibility = z.infer<typeof CommunityVisibilitySchema>;

/**
 * Estado de la comunidad. `SUSPENDED` la aplica el equipo de moderación de la
 * plataforma: queda invisible y de sólo lectura, sin borrar miembros ni historial.
 * `DISSOLVED` es terminal.
 */
export const CommunityStatusSchema = z.enum(['ACTIVE', 'SUSPENDED', 'DISSOLVED']);
export type CommunityStatus = z.infer<typeof CommunityStatusSchema>;

export const COMMUNITY_STATUS_TRANSITIONS: Readonly<
  Record<CommunityStatus, readonly CommunityStatus[]>
> = Object.freeze({
  ACTIVE: ['SUSPENDED', 'DISSOLVED'],
  // Una suspensión se levanta o termina en disolución; nunca vuelve a ACTIVE sola.
  SUSPENDED: ['ACTIVE', 'DISSOLVED'],
  DISSOLVED: [],
});

export function canTransitionCommunity(from: CommunityStatus, to: CommunityStatus): boolean {
  return COMMUNITY_STATUS_TRANSITIONS[from].includes(to);
}

// --------------------------------------------------------------------------- membresía

export const CommunityMembershipStatusSchema = z.enum([
  /** Miembro pleno. */
  'ACTIVE',
  /** Solicitó entrar a una comunidad privada y espera aprobación. */
  'PENDING',
  /** Se fue por su cuenta. */
  'LEFT',
  /** Lo expulsaron. */
  'REMOVED',
  /** Se le rechazó la solicitud. */
  'REJECTED',
]);
export type CommunityMembershipStatus = z.infer<typeof CommunityMembershipStatusSchema>;

/** Estados en los que la cuenta ocupa un lugar del cupo. */
export const COMMUNITY_OCCUPYING_STATUSES: readonly CommunityMembershipStatus[] = Object.freeze([
  'ACTIVE',
  'PENDING',
] as const);

export function occupiesCommunitySlot(status: CommunityMembershipStatus): boolean {
  return COMMUNITY_OCCUPYING_STATUSES.includes(status);
}

// --------------------------------------------------------------------------- tablón

/**
 * Un anuncio del tablón es **texto corto**: sin HTML, sin imágenes y sin enlaces
 * arbitrarios. El contrato rechaza URLs en el cuerpo, no sólo el cliente las oculta.
 * Los moderadores de la plataforma pueden borrar anuncios concretos (moderación de
 * contenido generado por usuarios, ver `docs/THREAT_MODEL.md`).
 */
export const BULLETIN_POST_KIND = ['ANNOUNCEMENT', 'EVENT'] as const;
export const BulletinPostKindSchema = z.enum(BULLETIN_POST_KIND);
export type BulletinPostKind = z.infer<typeof BulletinPostKindSchema>;

const URL_LIKE = /(?:https?:\/\/|www\.|:\/\/)/i;

export const BulletinPostBodySchema = z
  .string()
  .trim()
  .min(1)
  .max(BULLETIN_POST_MAX_LENGTH)
  // Sin enlaces externos: el tablón no es un canal de distribución de spam ni de
  // redirección a sitios de terceros.
  .refine((value) => !URL_LIKE.test(value), {
    message: 'El tablón no admite enlaces externos',
  });

export const BulletinEventTitleSchema = z
  .string()
  .trim()
  .min(3)
  .max(BULLETIN_EVENT_TITLE_MAX_LENGTH);

// --------------------------------------------------------------------------- equipos

/**
 * Un equipo estable es un plantel de jugadores para torneos y ligas.
 *
 * «Un jugador, un equipo por modo»: el mismo jugador puede estar en un equipo de `1v1`
 * (como titular) y en uno de `2v2`, pero no en dos del mismo modo. Lo impone la base con
 * un índice único parcial, no sólo el servicio.
 */
export const TeamModeSchema = CompetitiveModeSchema;
export type TeamMode = z.infer<typeof TeamModeSchema>;

/**
 * Integrantes por equipo según el modo. `1v1` juega solo; `2v2` juega de a dos.
 *
 * Una sola constante para todo el producto: la usan los equipos de comunidad (M11a) y la
 * inscripción de equipos de torneos (M10a), que antes tenía su propia copia. Si la regla
 * cambia, cambia en un solo lugar.
 */
export const TEAM_ROSTER_SIZE: Readonly<Record<TeamMode, number>> = Object.freeze({
  '1v1': 1,
  '2v2': 2,
});

export const TEAM_INVITATION_STATUS = [
  'PENDING',
  'ACCEPTED',
  'DECLINED',
  'CANCELLED',
  'EXPIRED',
] as const;
export const TeamInvitationStatusSchema = z.enum(TEAM_INVITATION_STATUS);
export type TeamInvitationStatus = z.infer<typeof TeamInvitationStatusSchema>;

export const TeamStatusSchema = z.enum(['ACTIVE', 'DISBANDED']);
export type TeamStatus = z.infer<typeof TeamStatusSchema>;

// --------------------------------------------------------------------------- salas

/**
 * Sala permanente de la comunidad: una mesa reservada a miembros.
 *
 * No es una mesa de juego efímera: es una reserva que se puede ocupar con una partida
 * nueva entre miembros. El cupo de la lista de espera es explícito porque es la única
 * forma de que la «creación rápida» tenga a quién invitar.
 */
export const COMMUNITY_ROOM_STATUS = ['OPEN', 'CLOSED'] as const;
export const CommunityRoomStatusSchema = z.enum(COMMUNITY_ROOM_STATUS);
export type CommunityRoomStatus = z.infer<typeof CommunityRoomStatusSchema>;

// --------------------------------------------------------------------------- filtros

/**
 * Palabras bloqueadas en cualquier texto generado por usuarios (nombre, descripción,
 * etiqueta, tablón). Se evaluá con el mismo escaneo que los apodos para que un nombre
 * reservado no pueda suplantar a la plataforma ni saltarse el filtro con leetspeak.
 */
export const COMMUNITY_BLOCKED_TERMS_KEY = 'COMMUNITY_BLOCKED_TERMS';

// --------------------------------------------------------------------------- clasificación

/**
 * Puntaje interno de la clasificación de comunidad: 3 por victoria, 1 por derrota.
 *
 * Es una función pura a propósito: la tabla se deriva de partidas ya persistidas y el
 * puntaje se calcula acá, no en SQL ni en el cliente, para poder testear sus propiedades
 * (monotonía, no negatividad, independencia del orden).
 */
export function communityStandingPoints(won: number, lost: number): number {
  return won * 3 + lost;
}
