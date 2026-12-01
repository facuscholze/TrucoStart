import { TEAM_ROSTER_SIZE } from '@truco/shared';

/**
 * Configuración del módulo de comunidades y equipos (M11a).
 *
 * Son límites de producto y de abuso, no decisiones de reglas de juego. Todos se pueden
 * ajustar por entorno sin recompilar, y todos tienen un valor por defecto conservador:
 * ante la duda, un tope más bajo se cambia después; una comunidad llena de spam no.
 */
export interface CommunitiesRuntimeConfig {
  readonly nowFn: () => number;
  /** Comunidades que una misma cuenta puede tener activas (como dueño). */
  readonly maxOwnedPerAccount: number;
  /** Comunidades a las que una cuenta se puede unir (activas o pendientes). */
  readonly maxMembershipsPerAccount: number;
  /** Cupo por defecto de una comunidad nueva. No se puede subir después de crearla. */
  readonly defaultMaxMembers: number;
  /** Techo absoluto del cupo: nada por encima, aunque el contrato lo permita. */
  readonly hardMaxMembers: number;
  /** Anuncios del tablón vigentes por comunidad (los más viejos se archivan al leer). */
  readonly maxBulletinPosts: number;
  /** Publicaciones por ventana por cuenta. */
  readonly bulletinPublishPerAccountMax: number;
  /** Comunidades creadas por ventana por cuenta y por IP. */
  readonly createPerAccountMax: number;
  readonly createPerIpMax: number;
  /** Intentos de unirse (todos los métodos) por ventana por cuenta. */
  readonly joinPerAccountMax: number;
  /** Intentos de unirse con código por ventana por cuenta, más estricto: evita fuerza bruta. */
  readonly joinByCodePerAccountMax: number;
  /** Invitaciones de equipo por ventana por cuenta. */
  readonly teamInvitePerAccountMax: number;
  /** Equipos activos por cuenta y modo... que un jugador puede tener como capitán. */
  readonly maxTeamsAsCaptainPerMode: number;
  /** Ventana de rate limit, en milisegundos. */
  readonly rateLimitWindowMs: number;
  /** Invitaciones de equipo pendientes: vencimiento. */
  readonly teamInvitationTtlMs: number;
  /** Ventana de la clasificación interna, en días. */
  readonly standingsWindowDays: number;
  /** Filas máximas de la clasificación interna. */
  readonly standingsMaxRows: number;
  /** TTL máximo de un enlace firmado de comunidad, en minutos. */
  readonly linkMaxTtlMinutes: number;
  /** Miembros titulares permitidos en cada equipo, según el modo. */
  readonly teamRosterSize: Readonly<Record<'1v1' | '2v2', number>>;
  /**
   * Personas en la lista de espera de una sala permanente.
   *
   * Es una cola de entrada a la mesa, no un padrón: más de ocho es una espera que nadie
   * aguanta y termina en salas vacías.
   */
  readonly roomMaxWaiting: number;
  /** Términos extra bloqueados en nombres y descripciones, además de los de apodo. */
  readonly extraBlockedTerms: readonly string[];
}

export const COMMUNITIES_RUNTIME_CONFIG = Symbol('COMMUNITIES_RUNTIME_CONFIG');

export function buildCommunitiesRuntimeConfig(
  overrides: Partial<CommunitiesRuntimeConfig> = {},
): CommunitiesRuntimeConfig {
  const envNumber = (name: string): number | undefined => {
    const raw = process.env[name];
    if (raw === undefined || raw.trim().length === 0) return undefined;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  };

  const extraTerms = (process.env['COMMUNITY_BLOCKED_TERMS'] ?? '')
    .split(',')
    .map((term) => term.trim())
    .filter((term) => term.length >= 3);

  return {
    nowFn: overrides.nowFn ?? Date.now,
    maxOwnedPerAccount: overrides.maxOwnedPerAccount ?? envNumber('COMMUNITIES_MAX_OWNED') ?? 3,
    maxMembershipsPerAccount:
      overrides.maxMembershipsPerAccount ?? envNumber('COMMUNITIES_MAX_MEMBERSHIPS') ?? 20,
    defaultMaxMembers: overrides.defaultMaxMembers ?? envNumber('COMMUNITIES_MAX_MEMBERS') ?? 50,
    hardMaxMembers: overrides.hardMaxMembers ?? 500,
    maxBulletinPosts: overrides.maxBulletinPosts ?? envNumber('COMMUNITIES_MAX_BULLETIN') ?? 50,
    bulletinPublishPerAccountMax:
      overrides.bulletinPublishPerAccountMax ?? envNumber('COMMUNITIES_PUBLISH_PER_ACCOUNT') ?? 20,
    createPerAccountMax:
      overrides.createPerAccountMax ?? envNumber('COMMUNITIES_CREATE_PER_ACCOUNT') ?? 5,
    createPerIpMax: overrides.createPerIpMax ?? envNumber('COMMUNITIES_CREATE_PER_IP') ?? 10,
    joinPerAccountMax:
      overrides.joinPerAccountMax ?? envNumber('COMMUNITIES_JOIN_PER_ACCOUNT') ?? 30,
    joinByCodePerAccountMax:
      overrides.joinByCodePerAccountMax ?? envNumber('COMMUNITIES_JOIN_BY_CODE_PER_ACCOUNT') ?? 10,
    teamInvitePerAccountMax:
      overrides.teamInvitePerAccountMax ?? envNumber('TEAMS_INVITE_PER_ACCOUNT') ?? 30,
    maxTeamsAsCaptainPerMode:
      overrides.maxTeamsAsCaptainPerMode ?? envNumber('TEAMS_MAX_AS_CAPTAIN_PER_MODE') ?? 1,
    rateLimitWindowMs: overrides.rateLimitWindowMs ?? 60 * 60 * 1000,
    teamInvitationTtlMs: overrides.teamInvitationTtlMs ?? 7 * 24 * 60 * 60 * 1000,
    standingsWindowDays:
      overrides.standingsWindowDays ?? envNumber('COMMUNITIES_STANDINGS_WINDOW_DAYS') ?? 90,
    standingsMaxRows:
      overrides.standingsMaxRows ?? envNumber('COMMUNITIES_STANDINGS_MAX_ROWS') ?? 50,
    linkMaxTtlMinutes: overrides.linkMaxTtlMinutes ?? 10_080,
    // El tamaño del plantel es una regla del juego, no una perilla de entorno: se toma de
    // `@truco/shared` salvo que un test lo reemplace.
    teamRosterSize: overrides.teamRosterSize ?? TEAM_ROSTER_SIZE,
    roomMaxWaiting: overrides.roomMaxWaiting ?? envNumber('COMMUNITIES_ROOM_WAITING') ?? 8,
    extraBlockedTerms: overrides.extraBlockedTerms ?? extraTerms,
  };
}
