import {
  BulletinListResponseSchema,
  ChangeCommunityRoleRequestSchema,
  CommunityCodeResponseSchema,
  CommunityDetailSchema,
  CommunityLinkRequestSchema,
  CommunityLinkResponseSchema,
  CommunityListQuerySchema,
  CommunityListResponseSchema,
  CommunityMemberListQuerySchema,
  CommunityMemberListResponseSchema,
  CommunityMemberSchema,
  CommunityRoomListResponseSchema,
  CommunityRoomSchema,
  CommunityStandingsResponseSchema,
  CommunitySummarySchema,
  CreateBulletinPostRequestSchema,
  CreateCommunityRequestSchema,
  CreateCommunityRoomRequestSchema,
  CreateTeamRequestSchema,
  DissolveCommunityRequestSchema,
  InviteTeamMemberRequestSchema,
  JoinCommunityRequestSchema,
  JoinCommunityResponseSchema,
  JoinRoomQueueResponseSchema,
  ModerateCommunityMemberRequestSchema,
  RemoveCommunityMemberRequestSchema,
  RespondTeamInvitationRequestSchema,
  TeamInvitationListResponseSchema,
  TeamListResponseSchema,
  TeamSchema,
  TransferCommunityRequestSchema,
  UpdateCommunityRequestSchema,
} from '@truco/shared';
import {
  AdminCommunityListResponseSchema,
  AdminCommunityModerationRequestSchema,
  AdminCommunitySummarySchema,
} from '@truco/shared';
import {
  ADMIN_SECURITY,
  errorResponse,
  inlineObject,
  inlineResponse,
  intQuery,
  jsonBody,
  jsonResponse,
  jsonSchemaOf,
  PLAYER_SECURITY,
  uuidPath,
} from './openapi-json-schema.js';

/**
 * OpenAPI de comunidades y equipos (M11a).
 *
 * Los cuerpos de entrada salen de `@truco/shared`; acá sólo se declaran los envoltorios del
 * controlador y las respuestas de «hecho / no hecho» que no tienen contrato propio.
 *
 * Se documenta explícitamente lo que el producto **no** tiene: ninguna ruta cobra, ninguna
 * acepta un precio y el tablón no admite imágenes ni enlaces externos (reglas 12 y 13).
 */
export const OPENAPI_M11A_SCHEMAS: Record<string, unknown> = {
  CommunityVisibility: jsonSchemaOf(CommunitySummarySchema.shape.visibility),
  CommunityStatus: jsonSchemaOf(CommunitySummarySchema.shape.status),
  CommunityRole: jsonSchemaOf(CommunityMemberSchema.shape.role),
  MembershipStatus: jsonSchemaOf(CommunityMemberSchema.shape.status),
  CommunitySummary: jsonSchemaOf(CommunitySummarySchema, 'output'),
  CommunityDetail: jsonSchemaOf(CommunityDetailSchema, 'output'),
  CommunityListQuery: jsonSchemaOf(CommunityListQuerySchema, 'input'),
  CommunityListResponse: jsonSchemaOf(CommunityListResponseSchema, 'output'),
  CreateCommunityRequest: jsonSchemaOf(CreateCommunityRequestSchema, 'input'),
  UpdateCommunityRequest: jsonSchemaOf(UpdateCommunityRequestSchema, 'input'),
  JoinCommunityRequest: jsonSchemaOf(JoinCommunityRequestSchema, 'input'),
  JoinCommunityResponse: jsonSchemaOf(JoinCommunityResponseSchema, 'output'),
  CommunityMember: jsonSchemaOf(CommunityMemberSchema, 'output'),
  CommunityMemberListQuery: jsonSchemaOf(CommunityMemberListQuerySchema, 'input'),
  CommunityMemberListResponse: jsonSchemaOf(CommunityMemberListResponseSchema, 'output'),
  ModerateCommunityMemberRequest: jsonSchemaOf(ModerateCommunityMemberRequestSchema, 'input'),
  ChangeCommunityRoleRequest: jsonSchemaOf(ChangeCommunityRoleRequestSchema, 'input'),
  RemoveCommunityMemberRequest: jsonSchemaOf(RemoveCommunityMemberRequestSchema, 'input'),
  TransferCommunityRequest: jsonSchemaOf(TransferCommunityRequestSchema, 'input'),
  DissolveCommunityRequest: jsonSchemaOf(DissolveCommunityRequestSchema, 'input'),
  CommunityCodeResponse: jsonSchemaOf(CommunityCodeResponseSchema, 'output'),
  CommunityLinkRequest: jsonSchemaOf(CommunityLinkRequestSchema, 'input'),
  CommunityLinkResponse: jsonSchemaOf(CommunityLinkResponseSchema, 'output'),
  BulletinListResponse: jsonSchemaOf(BulletinListResponseSchema, 'output'),
  CreateBulletinPostRequest: jsonSchemaOf(CreateBulletinPostRequestSchema, 'input'),
  CommunityStandingsResponse: jsonSchemaOf(CommunityStandingsResponseSchema, 'output'),
  CommunityRoom: jsonSchemaOf(CommunityRoomSchema, 'output'),
  CommunityRoomListResponse: jsonSchemaOf(CommunityRoomListResponseSchema, 'output'),
  CreateCommunityRoomRequest: jsonSchemaOf(CreateCommunityRoomRequestSchema, 'input'),
  JoinRoomQueueResponse: jsonSchemaOf(JoinRoomQueueResponseSchema, 'output'),
  Team: jsonSchemaOf(TeamSchema, 'output'),
  CreateTeamRequest: jsonSchemaOf(CreateTeamRequestSchema, 'input'),
  TeamListResponse: jsonSchemaOf(TeamListResponseSchema, 'output'),
  TeamInvitationListResponse: jsonSchemaOf(TeamInvitationListResponseSchema, 'output'),
  InviteTeamMemberRequest: jsonSchemaOf(InviteTeamMemberRequestSchema, 'input'),
  RespondTeamInvitationRequest: jsonSchemaOf(RespondTeamInvitationRequestSchema, 'input'),
  TeamInviteResponse: inlineObject({
    invitationId: { type: 'string', format: 'uuid' },
    expiresAt: { type: 'string', format: 'date-time' },
  }),
  TeamLeftResponse: inlineObject({ left: { type: 'boolean', const: true } }),
  TeamRemovedResponse: inlineObject({ removed: { type: 'boolean', const: true } }),
  TeamDisbandedResponse: inlineObject({ disbanded: { type: 'boolean', const: true } }),
  CommunityLeftResponse: inlineObject({ left: { type: 'boolean', const: true } }),
  CommunityRemovedResponse: inlineObject({ removed: { type: 'boolean', const: true } }),
  CommunityHiddenResponse: inlineObject({ hidden: { type: 'boolean', const: true } }),
  CommunityDissolvedResponse: inlineObject({ dissolved: { type: 'boolean', const: true } }),
  AdminCommunitySummary: jsonSchemaOf(AdminCommunitySummarySchema, 'output'),
  AdminCommunityListResponse: jsonSchemaOf(AdminCommunityListResponseSchema, 'output'),
  AdminCommunityModerationRequest: jsonSchemaOf(AdminCommunityModerationRequestSchema, 'input'),
};

const COMMUNITY_TAG = 'Comunidades';
const BULLETIN_TAG = 'Tablón de comunidad';
const TEAM_TAG = 'Equipos';
const NOT_FOUND = errorResponse('Comunidad, membresía o recurso inexistente');
const FORBIDDEN = errorResponse('El rol o la visibilidad no permiten la operación');
const CONFLICT = errorResponse('Conflicto de estado (cupo lleno, operación ya resuelta)');
const RATE_LIMITED = errorResponse('Límite de acciones superado (reintentar más tarde)');

export const OPENAPI_M11A_PATHS: Record<string, unknown> = {
  '/communities': {
    get: {
      tags: [COMMUNITY_TAG],
      summary: 'Listar comunidades (descubrir, mis comunidades o mis solicitudes pendientes)',
      security: PLAYER_SECURITY,
      parameters: [
        {
          name: 'scope',
          in: 'query',
          required: false,
          schema: { type: 'string', enum: ['discover', 'mine', 'pending'], default: 'discover' },
          description:
            '`discover` muestra sólo comunidades públicas activas; `mine` las que integro; `pending` las que tienen mi solicitud.',
        },
        intQuery('limit', 1, 50, 20),
        { name: 'cursor', in: 'query', required: false, schema: { type: 'string' } },
        {
          name: 'search',
          in: 'query',
          required: false,
          schema: { type: 'string', maxLength: 40 },
          description: 'Búsqueda por nombre. Sólo se aplica en `discover`.',
        },
      ],
      responses: {
        200: jsonResponse('Listado de comunidades', 'CommunityListResponse'),
        401: errorResponse('Sesión requerida'),
      },
    },
    post: {
      tags: [COMMUNITY_TAG],
      summary: 'Crear una comunidad (sin costo: no hay compra ni suscripción)',
      description:
        'Límites por cuenta e IP. El nombre y la descripción pasan por el filtro de contenido, que rechaza términos reservados y enlaces externos. La cuenta invitada no puede crear comunidades.',
      security: PLAYER_SECURITY,
      requestBody: jsonBody('CreateCommunityRequest'),
      responses: {
        201: jsonResponse('Comunidad creada; el creador queda como dueño', 'CommunityDetail'),
        400: errorResponse('Contenido rechazado por el filtro'),
        403: FORBIDDEN,
        409: CONFLICT,
        429: RATE_LIMITED,
      },
    },
  },
  '/communities/{id}': {
    get: {
      tags: [COMMUNITY_TAG],
      summary: 'Detalle de la comunidad con mi rol y mis límites',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Detalle de la comunidad', 'CommunityDetail'),
        403: FORBIDDEN,
        404: NOT_FOUND,
      },
    },
    patch: {
      tags: [COMMUNITY_TAG],
      summary: 'Editar nombre, descripción, etiqueta o visibilidad (dueño y moderadores)',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('UpdateCommunityRequest'),
      responses: {
        200: jsonResponse('Comunidad actualizada', 'CommunityDetail'),
        400: errorResponse('Contenido rechazado'),
        403: FORBIDDEN,
        409: CONFLICT,
      },
    },
  },
  '/communities/{id}/members': {
    get: {
      tags: [COMMUNITY_TAG],
      summary: 'Listar miembros (el padrón completo, incluidas solicitudes, sólo para gestión)',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id'), intQuery('limit', 1, 100, 50)],
      responses: {
        200: jsonResponse('Miembros de la comunidad', 'CommunityMemberListResponse'),
        403: errorResponse(
          'Pedir un estado distinto de ACTIVE requiere rol de gestión en la comunidad',
        ),
        404: NOT_FOUND,
      },
    },
  },
  '/communities/{id}/members/{userId}/decision': {
    post: {
      tags: [COMMUNITY_TAG],
      summary: 'Aprobar o rechazar una solicitud de ingreso',
      description:
        'La solicitud pendiente y la membresía son la misma fila: aprobar dos veces no duplica el miembro y la segunda devuelve 409. Rechazar exige motivo.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id'), uuidPath('userId')],
      requestBody: jsonBody('ModerateCommunityMemberRequest'),
      responses: {
        200: jsonResponse('Solicitud resuelta', 'CommunityMember'),
        403: FORBIDDEN,
        404: NOT_FOUND,
        409: CONFLICT,
      },
    },
  },
  '/communities/{id}/members/{userId}': {
    delete: {
      tags: [COMMUNITY_TAG],
      summary: 'Expulsar a un miembro o rechazar su solicitud',
      description:
        'Sólo se puede expulsar a alguien de rango inferior. Quien fue expulsado no vuelve a entrar solo: necesita una readmisión.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id'), uuidPath('userId')],
      requestBody: jsonBody('RemoveCommunityMemberRequest', false),
      responses: {
        200: inlineResponse('Miembro expulsado', {
          type: 'object',
          properties: { removed: { type: 'boolean', const: true } },
        }),
        403: FORBIDDEN,
        404: NOT_FOUND,
      },
    },
  },
  '/communities/{id}/members/{userId}/role': {
    patch: {
      tags: [COMMUNITY_TAG],
      summary: 'Promover a moderador o degradar a miembro',
      description:
        'Permiso exclusivo del dueño: un moderador no cambia roles. Nadie cambia su propio rol.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id'), uuidPath('userId')],
      requestBody: jsonBody('ChangeCommunityRoleRequest'),
      responses: {
        200: jsonResponse('Rol actualizado', 'CommunityMember'),
        403: FORBIDDEN,
        404: NOT_FOUND,
        409: CONFLICT,
      },
    },
  },
  '/communities/{id}/join': {
    post: {
      tags: [COMMUNITY_TAG],
      summary: 'Unirse a una comunidad (pública, con código, con enlace firmado o por solicitud)',
      description:
        'El ingreso al último cupo se resuelve con cerrojo de fila: si la comunidad está llena devuelve 409 con `ROOM_FULL`. El código y el enlace son la autorización; la solicitud queda pendiente de aprobación. Las cuentas invitadas no participan.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('JoinCommunityRequest'),
      responses: {
        200: jsonResponse('Membresía activa o solicitud registrada', 'JoinCommunityResponse'),
        403: errorResponse('Comunidad privada sin código, enlace inválido o cuenta sin permiso'),
        409: errorResponse('Cupo lleno (`ROOM_FULL`), tope de membresías o estado incompatible'),
        429: RATE_LIMITED,
      },
    },
  },
  '/communities/{id}/leave': {
    post: {
      tags: [COMMUNITY_TAG],
      summary: 'Salir de la comunidad o retirar una solicitud pendiente',
      description: 'El dueño no puede salir: debe transferir la propiedad o disolver.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: inlineResponse('Salida confirmada', {
          type: 'object',
          properties: { left: { type: 'boolean', const: true } },
        }),
        404: NOT_FOUND,
        409: errorResponse('El dueño no puede salir de su propia comunidad'),
      },
    },
  },
  '/communities/{id}/transfer': {
    post: {
      tags: [COMMUNITY_TAG],
      summary: 'Transferir la propiedad a otro miembro activo',
      description: 'El dueño anterior queda como moderador. Siempre queda exactamente un dueño.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('TransferCommunityRequest'),
      responses: {
        200: jsonResponse('Propiedad transferida', 'CommunityDetail'),
        403: FORBIDDEN,
        404: NOT_FOUND,
        409: CONFLICT,
      },
    },
  },
  '/communities/{id}/dissolve': {
    post: {
      tags: [COMMUNITY_TAG],
      summary: 'Disolver la comunidad (exige confirmación literal)',
      description:
        'El cuerpo debe traer `confirmation: "DISOLVER"`. El código de invitación se invalida y la comunidad deja de aparecer en el descubrimiento; el registro se conserva para auditoría.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('DissolveCommunityRequest'),
      responses: {
        200: inlineResponse('Comunidad disuelta', {
          type: 'object',
          properties: { dissolved: { type: 'boolean', const: true } },
        }),
        400: errorResponse('Confirmación ausente o incorrecta'),
        403: FORBIDDEN,
        404: NOT_FOUND,
      },
    },
  },
  '/communities/{id}/code': {
    get: {
      tags: [COMMUNITY_TAG],
      summary: 'Ver el código de invitación de una comunidad privada (dueño y moderadores)',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Código vigente', 'CommunityCodeResponse'),
        403: FORBIDDEN,
      },
    },
  },
  '/communities/{id}/code/rotate': {
    post: {
      tags: [COMMUNITY_TAG],
      summary: 'Rotar el código de invitación (el anterior deja de servir en el acto)',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Código nuevo', 'CommunityCodeResponse'),
        403: FORBIDDEN,
      },
    },
  },
  '/communities/{id}/link': {
    post: {
      tags: [COMMUNITY_TAG],
      summary: 'Generar un enlace de invitación firmado con vencimiento',
      description:
        'La firma es HMAC-SHA256 sobre comunidad, vencimiento e identificador del enlace; no se guarda estado en la base y el vencimiento se aplica al usarlo.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('CommunityLinkRequest', false),
      responses: {
        201: jsonResponse('Enlace firmado y su vencimiento', 'CommunityLinkResponse'),
        403: FORBIDDEN,
      },
    },
  },
  '/communities/{id}/bulletin': {
    get: {
      tags: [BULLETIN_TAG],
      summary: 'Leer el tablón de anuncios y eventos',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id'), intQuery('limit', 1, 50, 20)],
      responses: {
        200: jsonResponse('Publicaciones del tablón', 'BulletinListResponse'),
        403: FORBIDDEN,
      },
    },
    post: {
      tags: [BULLETIN_TAG],
      summary: 'Publicar un anuncio o programar un evento (dueño y moderadores)',
      description:
        'Texto corto sin imágenes ni enlaces externos. Un `EVENT` exige título y fecha futura; un `ANNOUNCEMENT` no los admite. Hay límite de publicaciones por hora.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('CreateBulletinPostRequest'),
      responses: {
        201: inlineResponse('Publicación creada', {
          type: 'object',
          properties: { id: { type: 'string', format: 'uuid' } },
        }),
        400: errorResponse('Contenido rechazado o evento en el pasado'),
        403: FORBIDDEN,
        429: RATE_LIMITED,
      },
    },
  },
  '/communities/{id}/bulletin/{postId}': {
    delete: {
      tags: [BULLETIN_TAG],
      summary: 'Ocultar una publicación del tablón',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id'), uuidPath('postId')],
      responses: {
        200: inlineResponse('Publicación oculta', {
          type: 'object',
          properties: { hidden: { type: 'boolean', const: true } },
        }),
        403: FORBIDDEN,
        404: NOT_FOUND,
      },
    },
  },
  '/communities/{id}/standings': {
    get: {
      tags: [COMMUNITY_TAG],
      summary: 'Clasificación interna derivada de partidas reales',
      description:
        'Sólo cuentan partidas terminadas, no de práctica, sin bots y entre miembros de la comunidad. Los puntos son `victorias × 3 + derrotas`, calculados en el servidor: el cliente no puede enviar resultados.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Clasificación de la comunidad', 'CommunityStandingsResponse'),
        403: FORBIDDEN,
      },
    },
  },
  '/communities/{id}/rooms': {
    get: {
      tags: [COMMUNITY_TAG],
      summary: 'Salas privadas permanentes de la comunidad',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Salas de la comunidad', 'CommunityRoomListResponse'),
        403: FORBIDDEN,
      },
    },
    post: {
      tags: [COMMUNITY_TAG],
      summary: 'Crear una sala permanente (dueño y moderadores)',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('CreateCommunityRoomRequest'),
      responses: {
        201: jsonResponse('Sala creada', 'CommunityRoom'),
        403: FORBIDDEN,
      },
    },
  },
  '/communities/{id}/rooms/{roomId}/queue': {
    post: {
      tags: [COMMUNITY_TAG],
      summary: 'Entrar a la lista de espera de una sala (sólo miembros)',
      description:
        'El tope de la espera se aplica con cerrojo de la sala: dos ingresos simultáneos no pueden pasar del cupo. Repetir la petición es idempotente.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id'), uuidPath('roomId')],
      responses: {
        200: jsonResponse('Posición en la espera', 'JoinRoomQueueResponse'),
        403: FORBIDDEN,
        404: NOT_FOUND,
        409: errorResponse('Sala cerrada o lista de espera llena (`ROOM_FULL`)'),
      },
    },
  },
  '/communities/{id}/teams': {
    get: {
      tags: [TEAM_TAG],
      summary: 'Equipos de una comunidad',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Equipos de la comunidad', 'TeamListResponse'),
        403: FORBIDDEN,
      },
    },
  },
  '/teams': {
    get: {
      tags: [TEAM_TAG],
      summary: 'Listar equipos activos, con filtro por comunidad y modo',
      security: PLAYER_SECURITY,
      parameters: [
        {
          name: 'communityId',
          in: 'query',
          required: false,
          schema: { type: 'string', format: 'uuid' },
        },
        {
          name: 'mode',
          in: 'query',
          required: false,
          schema: { type: 'string', enum: ['1v1', '2v2'] },
        },
      ],
      responses: {
        200: jsonResponse('Equipos', 'TeamListResponse'),
        403: errorResponse('Comunidad privada de la que no soy miembro'),
      },
    },
    post: {
      tags: [TEAM_TAG],
      summary: 'Crear un equipo (el creador es capitán)',
      description:
        'Un jugador tiene un solo equipo activo por modo; la base lo garantiza con un índice único parcial. Dentro de una comunidad, sólo un miembro activo puede crear el equipo.',
      security: PLAYER_SECURITY,
      requestBody: jsonBody('CreateTeamRequest'),
      responses: {
        201: jsonResponse('Equipo creado', 'Team'),
        400: errorResponse('Nombre rechazado por el filtro'),
        403: FORBIDDEN,
        409: CONFLICT,
        429: RATE_LIMITED,
      },
    },
  },
  '/teams/invitations': {
    get: {
      tags: [TEAM_TAG],
      summary: 'Mis invitaciones de equipo pendientes',
      security: PLAYER_SECURITY,
      responses: {
        200: jsonResponse('Invitaciones pendientes', 'TeamInvitationListResponse'),
      },
    },
  },
  '/teams/invitations/{invitationId}/respond': {
    post: {
      tags: [TEAM_TAG],
      summary: 'Aceptar o rechazar una invitación de equipo',
      description:
        'Sólo el invitado puede responder, y una sola vez. Si ya integra otro equipo del mismo modo, la aceptación se rechaza: primero tiene que salir del anterior.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('invitationId')],
      requestBody: jsonBody('RespondTeamInvitationRequest'),
      responses: {
        200: jsonResponse('Equipo con el nuevo integrante', 'Team'),
        403: errorResponse('La invitación no es para esta cuenta'),
        409: errorResponse('Invitación ya respondida, vencida o equipo incompatible'),
      },
    },
  },
  '/teams/{id}': {
    get: {
      tags: [TEAM_TAG],
      summary: 'Detalle del equipo con su plantel y estadísticas',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: { 200: jsonResponse('Equipo', 'Team'), 404: NOT_FOUND },
    },
    delete: {
      tags: [TEAM_TAG],
      summary: 'Disolver el equipo (sólo el capitán)',
      description:
        'El equipo queda `DISBANDED` y el plantel se desactiva; no se borra, para no romper el historial de inscripciones de torneo.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: inlineResponse('Equipo disuelto', {
          type: 'object',
          properties: { disbanded: { type: 'boolean', const: true } },
        }),
        403: FORBIDDEN,
        404: NOT_FOUND,
      },
    },
  },
  '/teams/{id}/invitations': {
    post: {
      tags: [TEAM_TAG],
      summary: 'Invitar a un jugador (sólo el capitán)',
      description:
        'Se rechaza si el equipo está lleno, si la persona ya integra un equipo del mismo modo o si ya está en el plantel. La invitación vence a los siete días.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('InviteTeamMemberRequest'),
      responses: {
        201: jsonResponse('Invitación enviada', 'TeamInviteResponse'),
        403: FORBIDDEN,
        404: errorResponse('La cuenta invitada no existe'),
        409: CONFLICT,
        429: RATE_LIMITED,
      },
    },
  },
  '/teams/{id}/leave': {
    post: {
      tags: [TEAM_TAG],
      summary: 'Salir del equipo',
      description:
        'El capitán no puede salir: debe transferir la capitanía o disolver. Al salir se libera el lugar y la fila del plantel queda como historial.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: inlineResponse('Salida confirmada', {
          type: 'object',
          properties: { left: { type: 'boolean', const: true } },
        }),
        404: NOT_FOUND,
        409: errorResponse('El capitán no puede salir del equipo'),
      },
    },
  },
  '/teams/{id}/members/{userId}': {
    delete: {
      tags: [TEAM_TAG],
      summary: 'Expulsar a un integrante (sólo el capitán)',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id'), uuidPath('userId')],
      responses: {
        200: inlineResponse('Integrante expulsado', {
          type: 'object',
          properties: { removed: { type: 'boolean', const: true } },
        }),
        403: FORBIDDEN,
        404: NOT_FOUND,
      },
    },
  },
  '/admin/communities': {
    get: {
      tags: ['Admin · Comunidades'],
      summary: 'Listar comunidades para moderación (incluye suspendidas y disueltas)',
      description:
        'Requiere el permiso `communities:moderate`. Muestra el dueño, el motivo de la suspensión y los reportes abiertos; no expone datos personales de los miembros.',
      security: ADMIN_SECURITY,
      parameters: [
        {
          name: 'status',
          in: 'query',
          required: false,
          schema: { type: 'string', enum: ['ACTIVE', 'SUSPENDED', 'DISSOLVED'] },
        },
        {
          name: 'search',
          in: 'query',
          required: false,
          schema: { type: 'string', maxLength: 40 },
        },
        intQuery('limit', 1, 100, 50),
      ],
      responses: {
        200: jsonResponse('Comunidades', 'AdminCommunityListResponse'),
        403: errorResponse('Sin el permiso `communities:moderate`'),
      },
    },
  },
  '/admin/communities/{id}/audit': {
    get: {
      tags: ['Admin · Comunidades'],
      summary: 'Bitácora de una comunidad (acciones de dueños y del staff)',
      security: ADMIN_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: inlineResponse('Entradas de auditoría', {
          type: 'object',
          properties: { items: { type: 'array', items: { type: 'object' } } },
        }),
        403: errorResponse('Sin permiso'),
        404: NOT_FOUND,
      },
    },
  },
  '/admin/communities/{id}/suspend': {
    post: {
      tags: ['Admin · Comunidades'],
      summary: 'Suspender una comunidad (reversible, exige motivo)',
      description:
        'Una comunidad suspendida no admite cambios ni ingresos. Queda registrado en la bitácora de la comunidad y en la auditoría del panel.',
      security: ADMIN_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('AdminCommunityModerationRequest'),
      responses: {
        200: jsonResponse('Comunidad suspendida', 'AdminCommunitySummary'),
        403: errorResponse('Sin permiso'),
        404: NOT_FOUND,
        409: CONFLICT,
      },
    },
  },
  '/admin/communities/{id}/unsuspend': {
    post: {
      tags: ['Admin · Comunidades'],
      summary: 'Levantar la suspensión de una comunidad',
      security: ADMIN_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Comunidad reactivada', 'AdminCommunitySummary'),
        403: errorResponse('Sin permiso'),
        409: errorResponse('La comunidad no está suspendida'),
      },
    },
  },
  '/admin/communities/{id}/dissolve': {
    post: {
      tags: ['Admin · Comunidades'],
      summary: 'Disolver una comunidad por decisión de la plataforma (definitivo)',
      description:
        'No se borra nada: la comunidad queda `DISSOLVED`, el código se invalida y el historial se conserva para auditoría.',
      security: ADMIN_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('AdminCommunityModerationRequest'),
      responses: {
        200: jsonResponse('Comunidad disuelta', 'AdminCommunitySummary'),
        403: errorResponse('Sin permiso'),
        409: CONFLICT,
      },
    },
  },
  '/admin/communities/{id}/bulletin/{postId}/hide': {
    post: {
      tags: ['Admin · Comunidades'],
      summary: 'Ocultar una publicación del tablón por moderación de plataforma',
      description:
        'La publicación no se borra: queda marcada como oculta con el motivo, para poder revisar la decisión.',
      security: ADMIN_SECURITY,
      parameters: [uuidPath('id'), uuidPath('postId')],
      requestBody: jsonBody('AdminCommunityModerationRequest'),
      responses: {
        200: inlineResponse('Publicación oculta', {
          type: 'object',
          properties: { hidden: { type: 'boolean', const: true } },
        }),
        403: errorResponse('Sin permiso'),
        404: NOT_FOUND,
      },
    },
  },
  '/teams/{id}/captaincy': {
    post: {
      tags: [TEAM_TAG],
      summary: 'Transferir la capitanía a otro integrante',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['targetUserId'],
              properties: { targetUserId: { type: 'string', format: 'uuid' } },
            },
          },
        },
      },
      responses: {
        200: jsonResponse('Equipo con el nuevo capitán', 'Team'),
        403: FORBIDDEN,
        404: NOT_FOUND,
        409: CONFLICT,
      },
    },
  },
};
