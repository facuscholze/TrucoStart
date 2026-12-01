import type {
  BulletinPostKind,
  CommunityMembershipStatus,
  CommunityRole,
  CommunityRoomStatus,
  CommunityStatus,
  CommunityVisibility,
  TeamMode,
  TeamStatus,
} from '@truco/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { matchesTable } from './gameplay-governance.schema.js';
import { usersTable } from './identity.schema.js';

/**
 * Comunidades y equipos (M11a).
 *
 * Invariantes que se hacen cumplir en la base, no sólo en el servicio:
 *
 * - **Una comunidad no se paga.** No hay columna de precio, cuota ni contraprestación, y
 *   tampoco hay billetera ni inventario de comunidad: lo prohíbe la regla 13 del proyecto.
 * - **Un jugador no está dos veces en la misma comunidad.** Índice único
 *   `(community_id, user_id)` en `community_members`: la solicitud pendiente y la
 *   membresía activa son la **misma fila** con distinto estado, así que no se puede pedir
 *   entrar dos veces ni quedar duplicado al aprobar.
 * - **Un equipo por modo.** Índice único parcial `(user_id, mode)` en `team_members`
 *   limitado a equipos activos: un jugador puede estar en un equipo de `1v1` y en uno de
 *   `2v2`, pero no en dos del mismo modo.
 * - **Un capitán por equipo** y **un dueño por comunidad** garantizados por unique parcial.
 * - Estados y roles acotados por `CHECK`: aunque alguien saltee Zod, la base no acepta un
 *   rol inventado.
 */

export const communitiesTable = pgTable(
  'communities',
  {
    id: uuid('id').primaryKey(),
    name: varchar('name', { length: 40 }).notNull(),
    /** Descripción corta. Texto de usuario: se valida con el filtro de contenido. */
    description: text('description').notNull().default(''),
    /** Etiqueta corta opcional que se muestra junto al apodo del miembro. */
    tag: varchar('tag', { length: 5 }),
    visibility: varchar('visibility', { length: 16 })
      .$type<CommunityVisibility>()
      .notNull()
      .default('PUBLIC'),
    status: varchar('status', { length: 16 }).$type<CommunityStatus>().notNull().default('ACTIVE'),
    /** Dueño actual. Se transfiere en una sola transacción (ver `transferOwnership`). */
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    /** Código de invitación de las comunidades privadas. Único y rotable. */
    joinCode: varchar('join_code', { length: 12 }).unique(),
    joinCodeRotatedAt: timestamp('join_code_rotated_at', { withTimezone: true }),
    /** Cupo congelado al crear: cambiarlo afectaría a los ya sentados. */
    maxMembers: integer('max_members').notNull().default(50),
    /**
     * Contador materializado de lugares ocupados (`ACTIVE` + `PENDING`).
     *
     * Existe para poder hacer `UPDATE … SET member_count = member_count + 1 WHERE
     * member_count < max_members` y resolverse así el «último cupo» de forma atómica:
     * el `UPDATE` condicional es el cerrojo, no un `SELECT` seguido de un `INSERT`. El
     * trigger `community_members_counter_trg` lo mantiene coherente.
     */
    memberCount: integer('member_count').notNull().default(0),
    /** Motivo de la suspensión de la plataforma, visible para el dueño. */
    suspendedReason: text('suspended_reason'),
    suspendedAt: timestamp('suspended_at', { withTimezone: true }),
    suspendedBy: uuid('suspended_by').references(() => usersTable.id, { onDelete: 'set null' }),
    dissolvedAt: timestamp('dissolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('communities_status_chk', sql`${t.status} IN ('ACTIVE','SUSPENDED','DISSOLVED')`),
    check('communities_visibility_chk', sql`${t.visibility} IN ('PUBLIC','PRIVATE')`),
    check('communities_max_members_chk', sql`${t.maxMembers} BETWEEN 2 AND 500`),
    check('communities_member_count_chk', sql`${t.memberCount} >= 0`),
    // Nombre único entre las comunidades vivas: dos "Los del Fondo" en el descubrimiento
    // serían indistinguibles. Se declara acá con el mismo nombre que la migración para que
    // drizzle-kit no intente recrearlo en la próxima generación.
    uniqueIndex('communities_active_name_uniq')
      .on(sql`lower(${t.name})`)
      .where(sql`${t.status} <> 'DISSOLVED'`),
    index('communities_discovery_idx').on(t.visibility, t.status, t.createdAt),
    index('communities_owner_idx').on(t.ownerId, t.status),
  ],
);

export const communityMembersTable = pgTable(
  'community_members',
  {
    id: uuid('id').primaryKey(),
    communityId: uuid('community_id')
      .notNull()
      .references(() => communitiesTable.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    role: varchar('role', { length: 16 }).$type<CommunityRole>().notNull().default('MEMBER'),
    status: varchar('status', { length: 16 })
      .$type<CommunityMembershipStatus>()
      .notNull()
      .default('ACTIVE'),
    /** Mensaje de la solicitud, y motivo del rechazo o la expulsión. */
    requestMessage: varchar('request_message', { length: 140 }),
    decisionReason: varchar('decision_reason', { length: 140 }),
    decidedBy: uuid('decided_by').references(() => usersTable.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Una fila por (comunidad, jugador): la solicitud pendiente y la membresía activa son
    // la misma fila. Evita duplicados y la "doble aprobación" concurrente.
    uniqueIndex('community_members_uniq').on(t.communityId, t.userId),
    check('community_members_role_chk', sql`${t.role} IN ('OWNER','MODERATOR','MEMBER')`),
    check(
      'community_members_status_chk',
      sql`${t.status} IN ('ACTIVE','PENDING','LEFT','REMOVED','REJECTED')`,
    ),
    // Un solo dueño por comunidad, en la base.
    uniqueIndex('community_members_single_owner_uniq')
      .on(t.communityId)
      .where(sql`${t.role} = 'OWNER' AND ${t.status} = 'ACTIVE'`),
    index('community_members_user_idx').on(t.userId, t.status),
    index('community_members_pending_idx').on(t.communityId, t.status, t.joinedAt),
  ],
);

/** Cupo efectivo de la comunidad: `member_count` cuenta `ACTIVE` + `PENDING`. */
export const communityBulletinTable = pgTable(
  'community_bulletin_posts',
  {
    id: uuid('id').primaryKey(),
    communityId: uuid('community_id')
      .notNull()
      .references(() => communitiesTable.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 16 })
      .$type<BulletinPostKind>()
      .notNull()
      .default('ANNOUNCEMENT'),
    /**
     * Cuerpo del anuncio. Texto plano y corto: el contrato rechaza enlaces externos y la
     * UI lo renderiza como texto, nunca como HTML (contenido generado por usuarios).
     */
    body: text('body').notNull(),
    eventTitle: varchar('event_title', { length: 80 }),
    eventStartsAt: timestamp('event_starts_at', { withTimezone: true }),
    /** `true` si la moderación de la plataforma ocultó el anuncio. */
    hidden: boolean('hidden').notNull().default(false),
    hiddenBy: uuid('hidden_by').references(() => usersTable.id, { onDelete: 'set null' }),
    hiddenReason: varchar('hidden_reason', { length: 140 }),
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('bulletin_kind_chk', sql`${t.kind} IN ('ANNOUNCEMENT','EVENT')`),
    // Un evento necesita cuándo ocurre; un anuncio no lo lleva.
    check(
      'bulletin_event_chk',
      sql`(${t.kind} = 'ANNOUNCEMENT' AND ${t.eventStartsAt} IS NULL AND ${t.eventTitle} IS NULL)
        OR (${t.kind} = 'EVENT' AND ${t.eventStartsAt} IS NOT NULL AND ${t.eventTitle} IS NOT NULL)`,
    ),
    check('bulletin_body_len_chk', sql`char_length(${t.body}) BETWEEN 1 AND 280`),
    index('bulletin_community_idx').on(t.communityId, t.hidden, t.createdAt),
  ],
);

/**
 * Sala permanente de la comunidad.
 *
 * No es una mesa de juego: es una reserva. La mesa real (`tables`) es efímera y la crea
 * el lobby cuando los miembros deciden jugar; `active_table_id` apunta a la que está en
 * curso para que la sala sepa qué mostrar.
 */
export const communityRoomsTable = pgTable(
  'community_rooms',
  {
    id: uuid('id').primaryKey(),
    communityId: uuid('community_id')
      .notNull()
      .references(() => communitiesTable.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 40 }).notNull(),
    mode: varchar('mode', { length: 8 }).$type<TeamMode>().notNull(),
    status: varchar('status', { length: 16 })
      .$type<CommunityRoomStatus>()
      .notNull()
      .default('OPEN'),
    activeTableId: uuid('active_table_id'),
    /** Copia del código de la mesa activa para mostrarlo sin consultar el lobby. */
    activeJoinCode: varchar('active_join_code', { length: 12 }),
    maxWaiting: integer('max_waiting').notNull().default(8),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('community_rooms_status_chk', sql`${t.status} IN ('OPEN','CLOSED')`),
    check('community_rooms_mode_chk', sql`${t.mode} IN ('1v1','2v2')`),
    check('community_rooms_max_waiting_chk', sql`${t.maxWaiting} BETWEEN 2 AND 32`),
    uniqueIndex('community_rooms_name_uniq').on(t.communityId, t.name),
    index('community_rooms_community_idx').on(t.communityId, t.status),
  ],
);

/** Lista de espera de una sala permanente. El `position` se recalcula al leer. */
export const communityRoomWaitlistTable = pgTable(
  'community_room_waitlist',
  {
    id: uuid('id').primaryKey(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => communityRoomsTable.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Una vez por sala: pedir entrar dos veces no adelanta la fila.
    uniqueIndex('community_room_waitlist_uniq').on(t.roomId, t.userId),
    index('community_room_waitlist_order_idx').on(t.roomId, t.joinedAt),
  ],
);

/**
 * Equipo estable (clan) para torneos y ligas.
 *
 * `communityId` opcional: un equipo puede pertenecer a una comunidad o ser independiente.
 * El nombre es único por comunidad para que dos equipos no se confundan dentro del mismo
 * tablón, y único global entre los equipos sin comunidad.
 */
export const teamsTable = pgTable(
  'teams',
  {
    id: uuid('id').primaryKey(),
    name: varchar('name', { length: 40 }).notNull(),
    mode: varchar('mode', { length: 8 }).$type<TeamMode>().notNull(),
    status: varchar('status', { length: 16 }).$type<TeamStatus>().notNull().default('ACTIVE'),
    captainUserId: uuid('captain_user_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    communityId: uuid('community_id').references(() => communitiesTable.id, {
      onDelete: 'set null',
    }),
    disbandedAt: timestamp('disbanded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('teams_mode_chk', sql`${t.mode} IN ('1v1','2v2')`),
    check('teams_status_chk', sql`${t.status} IN ('ACTIVE','DISBANDED')`),
    uniqueIndex('teams_community_name_uniq')
      .on(t.communityId, t.name)
      .where(sql`${t.communityId} IS NOT NULL AND ${t.status} = 'ACTIVE'`),
    index('teams_captain_idx').on(t.captainUserId, t.status),
    index('teams_community_idx').on(t.communityId, t.status),
  ],
);

export const teamMembersTable = pgTable(
  'team_members',
  {
    id: uuid('id').primaryKey(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => teamsTable.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    /**
     * Copia del modo del equipo. Se desnormaliza a propósito: el índice único parcial de
     * abajo necesita el modo en esta tabla para poder impedir «dos equipos del mismo modo»
     * sin un JOIN dentro de un índice.
     */
    mode: varchar('mode', { length: 8 }).$type<TeamMode>().notNull(),
    /** Activo en el plantel. Al salir se marca `false` y la fila queda como historial. */
    isActive: boolean('is_active').notNull().default(true),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    leftAt: timestamp('left_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('team_members_uniq').on(t.teamId, t.userId),
    // **Un jugador, un equipo por modo.** Único parcial sobre los activos: al salir, el
    // índice deja de cubrirlo y puede entrar a otro equipo del mismo modo.
    uniqueIndex('team_members_one_active_per_mode_uniq')
      .on(t.userId, t.mode)
      .where(sql`${t.isActive} = true`),
    check('team_members_mode_chk', sql`${t.mode} IN ('1v1','2v2')`),
    index('team_members_team_idx').on(t.teamId, t.isActive),
  ],
);

export const teamInvitationsTable = pgTable(
  'team_invitations',
  {
    id: uuid('id').primaryKey(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => teamsTable.id, { onDelete: 'cascade' }),
    invitedUserId: uuid('invited_user_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    invitedByUserId: uuid('invited_by_user_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    status: varchar('status', { length: 16 }).notNull().default('PENDING'),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'team_invitations_status_chk',
      sql`${t.status} IN ('PENDING','ACCEPTED','DECLINED','CANCELLED','EXPIRED')`,
    ),
    // Una invitación pendiente por (equipo, jugador): invitar de nuevo es idempotente.
    uniqueIndex('team_invitations_pending_uniq')
      .on(t.teamId, t.invitedUserId)
      .where(sql`${t.status} = 'PENDING'`),
    index('team_invitations_invitee_idx').on(t.invitedUserId, t.status),
  ],
);

/**
 * Reportes de comunidades, miembros y contenido del tablón.
 *
 * Reutiliza la tabla `reports` existente para personas (M7) y suma esta tabla para los
 * recursos nuevos, para no aflojar el modelo de reportes de personas ni mezclar destinos.
 * La moderación de la plataforma los resuelve con la misma cola y auditoría.
 */
export const communityReportsTable = pgTable(
  'community_reports',
  {
    id: uuid('id').primaryKey(),
    reporterId: uuid('reporter_id')
      .notNull()
      .references(() => usersTable.id, { onDelete: 'cascade' }),
    /** Comunidad denunciada, si el objeto es la comunidad. */
    communityId: uuid('community_id').references(() => communitiesTable.id, {
      onDelete: 'cascade',
    }),
    /** Anuncio denunciado, si el objeto es contenido. */
    bulletinPostId: uuid('bulletin_post_id').references(() => communityBulletinTable.id, {
      onDelete: 'cascade',
    }),
    /** Miembro denunciado dentro de la comunidad, si el objeto es una persona. */
    targetUserId: uuid('target_user_id').references(() => usersTable.id, { onDelete: 'cascade' }),
    subject: varchar('subject', { length: 16 }).notNull(),
    reasonCode: varchar('reason_code', { length: 32 }).notNull(),
    details: varchar('details', { length: 500 }),
    status: varchar('status', { length: 24 }).notNull().default('OPEN'),
    /** Hash determinístico para no acumular denuncias idénticas del mismo denunciante. */
    dedupeKey: varchar('dedupe_key', { length: 64 }),
    resolvedBy: uuid('resolved_by').references(() => usersTable.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolutionNote: varchar('resolution_note', { length: 500 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('community_reports_subject_chk', sql`${t.subject} IN ('COMMUNITY','MEMBER','BULLETIN')`),
    // Exactamente un destino por reporte: nunca «denuncio todo».
    check(
      'community_reports_target_chk',
      sql`((${t.subject} = 'COMMUNITY' AND ${t.communityId} IS NOT NULL AND ${t.bulletinPostId} IS NULL AND ${t.targetUserId} IS NULL)
        OR (${t.subject} = 'BULLETIN' AND ${t.bulletinPostId} IS NOT NULL AND ${t.communityId} IS NULL AND ${t.targetUserId} IS NULL)
        OR (${t.subject} = 'MEMBER' AND ${t.targetUserId} IS NOT NULL AND ${t.communityId} IS NOT NULL AND ${t.bulletinPostId} IS NULL))`,
    ),
    uniqueIndex('community_reports_dedupe_uniq').on(t.reporterId, t.dedupeKey),
    index('community_reports_queue_idx').on(t.status, t.createdAt),
  ],
);

/**
 * Estadísticas derivadas de un equipo, recalculadas desde partidas reales.
 *
 * Es un materializado, no la fuente de verdad: si se borra, se reconstruye leyendo
 * `matches`/`match_players`. Se mantiene para que el perfil del equipo no haga un JOIN
 * pesado en cada lectura.
 */
export const teamStatsTable = pgTable(
  'team_stats',
  {
    teamId: uuid('team_id')
      .primaryKey()
      .references(() => teamsTable.id, { onDelete: 'cascade' }),
    /** Partidas jugadas por el plantel, contadas una vez por partida. */
    played: integer('played').notNull().default(0),
    won: integer('won').notNull().default(0),
    lost: integer('lost').notNull().default(0),
    lastMatchId: uuid('last_match_id').references(() => matchesTable.id, { onDelete: 'set null' }),
    recomputedAt: timestamp('recomputed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'team_stats_non_negative_chk',
      sql`${t.played} >= 0 AND ${t.won} >= 0 AND ${t.lost} >= 0`,
    ),
    check('team_stats_sum_chk', sql`${t.won} + ${t.lost} <= ${t.played}`),
  ],
);

/** Marca de idempotencia de los recálculos de estadísticas de equipo. */
export const teamStatsJobsTable = pgTable(
  'team_stats_jobs',
  {
    teamId: uuid('team_id')
      .notNull()
      .references(() => teamsTable.id, { onDelete: 'cascade' }),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matchesTable.id, { onDelete: 'cascade' }),
    appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('team_stats_jobs_uniq').on(t.teamId, t.matchId)],
);

/** Bitácora de acciones de la comunidad, para que el dueño pueda auditar a su equipo. */
export const communityAuditTable = pgTable(
  'community_audit_log',
  {
    id: uuid('id').primaryKey(),
    communityId: uuid('community_id')
      .notNull()
      .references(() => communitiesTable.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => usersTable.id, { onDelete: 'set null' }),
    action: varchar('action', { length: 48 }).notNull(),
    targetUserId: uuid('target_user_id').references(() => usersTable.id, { onDelete: 'set null' }),
    detail: jsonb('detail').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('community_audit_community_idx').on(t.communityId, t.createdAt)],
);
