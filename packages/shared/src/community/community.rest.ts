import { z } from 'zod';
import {
  BulletinEventTitleSchema,
  BulletinPostBodySchema,
  BulletinPostKindSchema,
  CommunityDescriptionSchema,
  CommunityMembershipStatusSchema,
  CommunityNameSchema,
  CommunityRoleSchema,
  CommunityRoomStatusSchema,
  CommunityStatusSchema,
  CommunityTagSchema,
  CommunityVisibilitySchema,
  TEAM_NAME_MAX_LENGTH,
  TEAM_NAME_MIN_LENGTH,
  TeamModeSchema,
} from './community.schema.js';

/**
 * Contratos REST de comunidades, equipos y tablón (M11a).
 *
 * Convenciones, iguales a las de torneos y ligas:
 * - Todo lo que entra usa `.strict()`: un campo de más es un error, no algo que se ignora
 *   en silencio. Así un cliente no puede «colar» `role: 'OWNER'` en un cuerpo.
 * - Ningún cuerpo acepta el identificador del actor: el actor sale siempre de la sesión.
 */

const PageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
  cursor: z.string().uuid().optional(),
});

// --------------------------------------------------------------------------- recursos

export const CommunitySummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  tag: z.string().nullable(),
  description: z.string(),
  visibility: CommunityVisibilitySchema,
  status: CommunityStatusSchema,
  memberCount: z.number().int().nonnegative(),
  maxMembers: z.number().int().positive(),
  /** Rol del jugador que consulta, o `null` si no es miembro. */
  myRole: CommunityRoleSchema.nullable(),
  /** `true` si el jugador tiene una solicitud pendiente. */
  myRequestPending: z.boolean(),
  createdAt: z.string(),
});
export type CommunitySummary = z.infer<typeof CommunitySummarySchema>;

export const CommunityMemberSchema = z.object({
  userId: z.string().uuid(),
  nickname: z.string(),
  role: CommunityRoleSchema,
  status: CommunityMembershipStatusSchema,
  joinedAt: z.string(),
});
export type CommunityMember = z.infer<typeof CommunityMemberSchema>;

export const CommunityDetailSchema = CommunitySummarySchema.extend({
  /** Motivo de la suspensión vigente, visible para el dueño y los moderadores. */
  suspendedReason: z.string().nullable(),
  /** Cuántas comunidades puede tener la cuenta (límite por cuenta). */
  ownedCount: z.number().int().nonnegative(),
  ownedLimit: z.number().int().positive(),
  roomCount: z.number().int().nonnegative(),
  bulletinPostCount: z.number().int().nonnegative(),
});
export type CommunityDetail = z.infer<typeof CommunityDetailSchema>;

// --------------------------------------------------------------------------- crear y editar

export const CreateCommunityRequestSchema = z
  .object({
    name: CommunityNameSchema,
    description: CommunityDescriptionSchema.default(''),
    tag: CommunityTagSchema.nullable().optional(),
    visibility: CommunityVisibilitySchema.default('PUBLIC'),
  })
  .strict();
export type CreateCommunityRequest = z.infer<typeof CreateCommunityRequestSchema>;

export const UpdateCommunityRequestSchema = z
  .object({
    name: CommunityNameSchema.optional(),
    description: CommunityDescriptionSchema.optional(),
    tag: CommunityTagSchema.nullable().optional(),
    visibility: CommunityVisibilitySchema.optional(),
  })
  .strict();
export type UpdateCommunityRequest = z.infer<typeof UpdateCommunityRequestSchema>;

export const CommunityListQuerySchema = PageQuerySchema.extend({
  /** `discover` (públicas), `mine` (donde participo) o `pending` (solicitudes a moderar). */
  scope: z.enum(['discover', 'mine', 'pending']).default('discover'),
  search: z.string().trim().max(40).optional(),
}).strict();
export type CommunityListQuery = z.infer<typeof CommunityListQuerySchema>;

export const CommunityListResponseSchema = z.object({
  items: z.array(CommunitySummarySchema),
  nextCursor: z.string().uuid().nullable(),
});
export type CommunityListResponse = z.infer<typeof CommunityListResponseSchema>;

// --------------------------------------------------------------------------- unirse

/**
 * Formas de entrar, explícitas por contrato:
 * - `public`: cualquiera entra sin nada especial (sólo comunidades `PUBLIC`).
 * - `code`: código corto de la comunidad (comunidades `PRIVATE`).
 * - `link`: enlace firmado con vencimiento (comunidades `PRIVATE`).
 * - `request`: solicitud que un moderador aprueba (comunidades `PRIVATE`).
 *
 * Es una unión discriminada para que no exista un cuerpo «a medio camino» que el servidor
 * tenga que adivinar, y para que el tipo resultante sea exhaustivo.
 */
export const JoinCommunityRequestSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('public') }).strict(),
  z
    .object({
      method: z.literal('code'),
      code: z
        .string()
        .trim()
        .min(4)
        .max(12)
        .regex(/^[A-Za-z0-9]+$/, 'El código admite sólo letras y números'),
    })
    .strict(),
  z
    .object({
      method: z.literal('link'),
      expires: z.string().regex(/^\d{9,16}$/),
      link: z.string().uuid(),
      sig: z.string().regex(/^[A-Za-z0-9_-]{32,64}$/),
    })
    .strict(),
  z
    .object({
      method: z.literal('request'),
      message: z.string().trim().max(140).optional(),
    })
    .strict(),
]);
export type JoinCommunityRequest = z.infer<typeof JoinCommunityRequestSchema>;

export const JoinCommunityResponseSchema = z.object({
  communityId: z.string().uuid(),
  status: CommunityMembershipStatusSchema,
  /** `true` cuando ya era miembro y la operación fue idempotente. */
  alreadyMember: z.boolean(),
});
export type JoinCommunityResponse = z.infer<typeof JoinCommunityResponseSchema>;

/** Enlace firmado de una comunidad privada. */
export const CommunityLinkRequestSchema = z
  .object({
    ttlMinutes: z.number().int().min(1).max(10_080).default(1_440),
  })
  .strict();
export type CommunityLinkRequest = z.infer<typeof CommunityLinkRequestSchema>;

export const CommunityLinkResponseSchema = z.object({
  path: z.string(),
  expiresAt: z.string(),
});
export type CommunityLinkResponse = z.infer<typeof CommunityLinkResponseSchema>;

/** Código de invitación. Sólo lo ven el dueño y los moderadores. */
export const CommunityCodeResponseSchema = z.object({
  code: z.string(),
  /** Se puede rotar para anular una filtración puntual sin disolver la comunidad. */
  rotatedAt: z.string(),
});
export type CommunityCodeResponse = z.infer<typeof CommunityCodeResponseSchema>;

// --------------------------------------------------------------------------- moderación interna

export const ModerateCommunityMemberRequestSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    /** Motivo obligatorio al rechazar: el solicitante lo ve. */
    reason: z.string().trim().max(140).optional(),
  })
  .strict();
export type ModerateCommunityMemberRequest = z.infer<typeof ModerateCommunityMemberRequestSchema>;

export const RemoveCommunityMemberRequestSchema = z
  .object({
    reason: z.string().trim().max(140).optional(),
  })
  .strict();
export type RemoveCommunityMemberRequest = z.infer<typeof RemoveCommunityMemberRequestSchema>;

export const ChangeCommunityRoleRequestSchema = z
  .object({ role: z.enum(['MODERATOR', 'MEMBER']) })
  .strict();
export type ChangeCommunityRoleRequest = z.infer<typeof ChangeCommunityRoleRequestSchema>;

export const TransferCommunityRequestSchema = z
  .object({
    /** El nuevo dueño pasa a `OWNER`; quien transfiere queda como `MODERATOR`. */
    targetUserId: z.string().uuid(),
  })
  .strict();
export type TransferCommunityRequest = z.infer<typeof TransferCommunityRequestSchema>;

export const DissolveCommunityRequestSchema = z
  .object({ confirmation: z.literal('DISOLVER') })
  .strict();
export type DissolveCommunityRequest = z.infer<typeof DissolveCommunityRequestSchema>;

export const CommunityMemberListQuerySchema = PageQuerySchema.extend({
  status: CommunityMembershipStatusSchema.optional(),
}).strict();
export type CommunityMemberListQuery = z.infer<typeof CommunityMemberListQuerySchema>;

export const CommunityMemberListResponseSchema = z.object({
  items: z.array(CommunityMemberSchema),
  nextCursor: z.string().uuid().nullable(),
});
export type CommunityMemberListResponse = z.infer<typeof CommunityMemberListResponseSchema>;

// --------------------------------------------------------------------------- tablón

export const BulletinPostSchema = z.object({
  id: z.string().uuid(),
  communityId: z.string().uuid(),
  kind: BulletinPostKindSchema,
  body: z.string(),
  /** Sólo en `EVENT`. */
  eventTitle: z.string().nullable(),
  eventStartsAt: z.string().nullable(),
  authorUserId: z.string().uuid(),
  authorNickname: z.string(),
  /** `true` si la plataforma lo ocultó por moderación. */
  hidden: z.boolean(),
  createdAt: z.string(),
});
export type BulletinPost = z.infer<typeof BulletinPostSchema>;

export const CreateBulletinPostRequestSchema = z
  .object({
    kind: BulletinPostKindSchema.default('ANNOUNCEMENT'),
    body: BulletinPostBodySchema,
    eventTitle: BulletinEventTitleSchema.optional(),
    eventStartsAt: z.string().datetime().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.kind === 'EVENT' && value.eventTitle === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['eventTitle'],
        message: 'Un evento necesita título',
      });
    }
    if (value.kind === 'EVENT' && value.eventStartsAt === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['eventStartsAt'],
        message: 'Un evento necesita fecha',
      });
    }
  });
export type CreateBulletinPostRequest = z.infer<typeof CreateBulletinPostRequestSchema>;

export const BulletinListQuerySchema = PageQuerySchema.extend({
  includeHidden: z.coerce.boolean().default(false),
}).strict();
export type BulletinListQuery = z.infer<typeof BulletinListQuerySchema>;

export const BulletinListResponseSchema = z.object({
  items: z.array(BulletinPostSchema),
  nextCursor: z.string().uuid().nullable(),
});
export type BulletinListResponse = z.infer<typeof BulletinListResponseSchema>;

// --------------------------------------------------------------------------- clasificación

/**
 * Fila de la clasificación interna, derivada de partidas reales ya persistidas entre
 * miembros de la misma comunidad (`matches` + `match_players`). No hay puntos que el
 * cliente pueda enviar. El orden ante empate es estable (puntos, luego victorias, luego
 * apodo) para que dos lecturas seguidas den la misma tabla.
 */
export const CommunityStandingSchema = z.object({
  userId: z.string().uuid(),
  nickname: z.string(),
  played: z.number().int().nonnegative(),
  won: z.number().int().nonnegative(),
  lost: z.number().int().nonnegative(),
  /** 3 por victoria, 1 por derrota. Sólo para ordenar. */
  points: z.number().int().nonnegative(),
});
export type CommunityStanding = z.infer<typeof CommunityStandingSchema>;

export const CommunityStandingsResponseSchema = z.object({
  items: z.array(CommunityStandingSchema),
  /** Ventana de la clasificación: partidas de los últimos N días. */
  windowDays: z.number().int().positive(),
  generatedAt: z.string(),
});
export type CommunityStandingsResponse = z.infer<typeof CommunityStandingsResponseSchema>;

// --------------------------------------------------------------------------- salas

export const CommunityRoomSchema = z.object({
  id: z.string().uuid(),
  communityId: z.string().uuid(),
  name: z.string(),
  mode: TeamModeSchema,
  status: CommunityRoomStatusSchema,
  /** Mesa de juego abierta para esta sala, si hay una. */
  activeTableId: z.string().uuid().nullable(),
  activeJoinCode: z.string().nullable(),
  waitingCount: z.number().int().nonnegative(),
  maxWaiting: z.number().int().positive(),
  createdBy: z.string().uuid(),
  createdAt: z.string(),
});
export type CommunityRoom = z.infer<typeof CommunityRoomSchema>;

export const CreateCommunityRoomRequestSchema = z
  .object({
    name: z.string().trim().min(3).max(40),
    mode: TeamModeSchema,
  })
  .strict();
export type CreateCommunityRoomRequest = z.infer<typeof CreateCommunityRoomRequestSchema>;

export const CommunityRoomListResponseSchema = z.object({
  items: z.array(CommunityRoomSchema),
});
export type CommunityRoomListResponse = z.infer<typeof CommunityRoomListResponseSchema>;

export const JoinRoomQueueResponseSchema = z.object({
  roomId: z.string().uuid(),
  waitingCount: z.number().int().nonnegative(),
  /** Posición en la espera, 1-based; `0` si ya está sentado. */
  position: z.number().int().nonnegative(),
});
export type JoinRoomQueueResponse = z.infer<typeof JoinRoomQueueResponseSchema>;

// --------------------------------------------------------------------------- equipos

export const TeamNameSchema = z.string().trim().min(TEAM_NAME_MIN_LENGTH).max(TEAM_NAME_MAX_LENGTH);

export const TeamMemberSchema = z.object({
  userId: z.string().uuid(),
  nickname: z.string(),
  isCaptain: z.boolean(),
  joinedAt: z.string(),
});
export type TeamMember = z.infer<typeof TeamMemberSchema>;

export const TeamSchema = z.object({
  id: z.string().uuid(),
  communityId: z.string().uuid().nullable(),
  name: z.string(),
  mode: TeamModeSchema,
  status: z.enum(['ACTIVE', 'DISBANDED']),
  captainUserId: z.string().uuid(),
  members: z.array(TeamMemberSchema),
  /** Estadísticas derivadas de partidas reales del plantel, nunca enviadas por el cliente. */
  stats: z.object({
    played: z.number().int().nonnegative(),
    won: z.number().int().nonnegative(),
    lost: z.number().int().nonnegative(),
  }),
  createdAt: z.string(),
});
export type Team = z.infer<typeof TeamSchema>;

export const CreateTeamRequestSchema = z
  .object({
    name: TeamNameSchema,
    mode: TeamModeSchema,
    communityId: z.string().uuid().nullable().optional(),
  })
  .strict();
export type CreateTeamRequest = z.infer<typeof CreateTeamRequestSchema>;

export const InviteTeamMemberRequestSchema = z.object({ userId: z.string().uuid() }).strict();
export type InviteTeamMemberRequest = z.infer<typeof InviteTeamMemberRequestSchema>;

export const TeamInvitationSchema = z.object({
  id: z.string().uuid(),
  teamId: z.string().uuid(),
  teamName: z.string(),
  mode: TeamModeSchema,
  invitedByNickname: z.string(),
  status: z.enum(['PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED']),
  createdAt: z.string(),
  expiresAt: z.string(),
});
export type TeamInvitation = z.infer<typeof TeamInvitationSchema>;

export const TeamInvitationListResponseSchema = z.object({
  items: z.array(TeamInvitationSchema),
});
export type TeamInvitationListResponse = z.infer<typeof TeamInvitationListResponseSchema>;

export const RespondTeamInvitationRequestSchema = z.object({ accept: z.boolean() }).strict();
export type RespondTeamInvitationRequest = z.infer<typeof RespondTeamInvitationRequestSchema>;

export const TeamListQuerySchema = z
  .object({
    communityId: z.string().uuid().optional(),
    mode: TeamModeSchema.optional(),
  })
  .strict();
export type TeamListQuery = z.infer<typeof TeamListQuerySchema>;

export const TeamListResponseSchema = z.object({
  items: z.array(TeamSchema),
  nextCursor: z.string().uuid().nullable(),
});
export type TeamListResponse = z.infer<typeof TeamListResponseSchema>;

// --------------------------------------------------------------------------- administración

/**
 * Fila del listado de comunidades en el panel de staff (M11a).
 *
 * Se distingue de `CommunitySummary` porque el panel ve lo que el jugador no: el dueño, el
 * motivo de la suspensión y cuántos reportes acumula la comunidad. No incluye datos
 * personales de los miembros.
 */
export const AdminCommunitySummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  ownerId: z.string().uuid(),
  ownerNickname: z.string(),
  visibility: CommunityVisibilitySchema,
  status: CommunityStatusSchema,
  memberCount: z.number().int().nonnegative(),
  maxMembers: z.number().int().positive(),
  /** Reportes abiertos contra la comunidad o su contenido. */
  reportCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  suspendedReason: z.string().nullable(),
});
export type AdminCommunitySummary = z.infer<typeof AdminCommunitySummarySchema>;

export const AdminCommunityListResponseSchema = z.object({
  items: z.array(AdminCommunitySummarySchema),
  nextCursor: z.string().uuid().nullable(),
});
export type AdminCommunityListResponse = z.infer<typeof AdminCommunityListResponseSchema>;

export const AdminCommunityListQuerySchema = z
  .object({
    status: CommunityStatusSchema.optional(),
    search: z.string().trim().max(40).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();
export type AdminCommunityListQuery = z.infer<typeof AdminCommunityListQuerySchema>;

/** Toda acción de moderación del staff exige un motivo: sin motivo no hay sanción. */
export const AdminCommunityModerationRequestSchema = z
  .object({ reason: z.string().trim().min(5).max(300) })
  .strict();
export type AdminCommunityModerationRequest = z.infer<typeof AdminCommunityModerationRequestSchema>;

export const AdminCommunityAuditEntrySchema = z.object({
  id: z.string().uuid(),
  action: z.string(),
  actorId: z.string().uuid().nullable(),
  targetUserId: z.string().uuid().nullable(),
  detail: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.string(),
});
export type AdminCommunityAuditEntry = z.infer<typeof AdminCommunityAuditEntrySchema>;

export const AdminCommunityAuditResponseSchema = z.object({
  items: z.array(AdminCommunityAuditEntrySchema),
});
export type AdminCommunityAuditResponse = z.infer<typeof AdminCommunityAuditResponseSchema>;
