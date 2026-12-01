import type {
  CommunityStatus,
  CommunityVisibility,
  CommunityRole,
  CommunityMembershipStatus,
  TeamMode,
} from '@truco/shared';

/**
 * Textos de comunidades y equipos (M11a).
 *
 * Todo el vocabulario visible vive acá: las pantallas no escriben etiquetas sueltas. Cambiar
 * «Miembro» por «Jugador» o «Equipo» por «Clan» es un cambio en un solo archivo, y los tests
 * de accesibilidad y los E2E usan las mismas cadenas.
 */

export const COMMUNITY_VISIBILITY_LABELS: Readonly<Record<CommunityVisibility, string>> = {
  PUBLIC: 'Pública',
  PRIVATE: 'Privada',
};

export const COMMUNITY_VISIBILITY_HINTS: Readonly<Record<CommunityVisibility, string>> = {
  PUBLIC: 'Cualquiera puede entrar desde el descubrimiento.',
  PRIVATE: 'Se entra con código, con un enlace de invitación o pidiendo ingreso.',
};

export const COMMUNITY_STATUS_LABELS: Readonly<Record<CommunityStatus, string>> = {
  ACTIVE: 'Activa',
  SUSPENDED: 'Suspendida por moderación',
  DISSOLVED: 'Disuelta',
};

export const COMMUNITY_ROLE_LABELS: Readonly<Record<CommunityRole, string>> = {
  OWNER: 'Dueño',
  MODERATOR: 'Moderador',
  MEMBER: 'Miembro',
};

export const MEMBERSHIP_STATUS_LABELS: Readonly<Record<CommunityMembershipStatus, string>> = {
  ACTIVE: 'Activo',
  PENDING: 'Solicitud pendiente',
  LEFT: 'Salió',
  REMOVED: 'Expulsado',
  REJECTED: 'Solicitud rechazada',
};

export const TEAM_MODE_LABELS: Readonly<Record<TeamMode, string>> = {
  '1v1': '1 contra 1',
  '2v2': '2 contra 2',
};

/** Lo que cada rol puede hacer, en palabras. Sale de la matriz de permisos del servidor. */
export const COMMUNITY_ROLE_CAPABILITIES: Readonly<Record<CommunityRole, string>> = {
  OWNER: 'Administra la comunidad, cambia roles, transfiere la propiedad y la disuelve.',
  MODERATOR: 'Aprueba solicitudes, expulsa miembros, publica en el tablón y crea salas.',
  MEMBER: 'Participa del tablón, la clasificación y las salas privadas.',
};

export function formatCommunityDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('es-AR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatEventDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('es-AR', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/** Puntos de la clasificación tal como se explican en la pantalla. */
export const STANDING_POINTS_RULE = '3 puntos por victoria, 1 por partida jugada y perdida.';
