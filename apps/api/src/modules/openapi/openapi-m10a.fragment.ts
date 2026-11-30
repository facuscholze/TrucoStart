import {
  AdminAdvanceTournamentRequestSchema,
  AdminCancelTournamentRequestSchema,
  AdminCreateTournamentRequestSchema,
  AdminResolveTournamentIncidentRequestSchema,
  CreateTournamentRequestSchema,
  RegisterTeamRequestSchema,
  TournamentDetailResponseSchema,
  TournamentJoinByCodeRequestSchema,
  TournamentListResponseSchema,
  TournamentMatchViewSchema,
  TournamentSummarySchema,
} from '@truco/shared';
import {
  ADMIN_SECURITY,
  errorResponse,
  inlineObject,
  intQuery,
  jsonBody,
  jsonResponse,
  jsonSchemaOf,
  PLAYER_SECURITY,
  schemaRef,
  uuidPath,
} from './openapi-json-schema.js';

/**
 * OpenAPI de torneos (M10a).
 *
 * Los cuerpos con contrato cerrado se derivan de `@truco/shared` (ver `openapi-json-schema.ts`);
 * sólo los envoltorios propios del controlador (`{ tournament }`, `{ withdrawn: true }`,
 * `{ participant, tournament }`) se escriben acá, junto al endpoint que los produce.
 */
export const OPENAPI_M10A_SCHEMAS: Record<string, unknown> = {
  TournamentStatus: jsonSchemaOf(TournamentSummarySchema.shape.status),
  TournamentFormat: jsonSchemaOf(TournamentSummarySchema.shape.format),
  TournamentMode: jsonSchemaOf(TournamentSummarySchema.shape.mode),
  TournamentVisibility: jsonSchemaOf(TournamentSummarySchema.shape.visibility),
  TournamentPrize: jsonSchemaOf(TournamentSummarySchema.shape.prizes.element),
  CreateTournamentRequest: jsonSchemaOf(CreateTournamentRequestSchema, 'input'),
  AdminCreateTournamentRequest: jsonSchemaOf(AdminCreateTournamentRequestSchema, 'input'),
  AdminCancelTournamentRequest: jsonSchemaOf(AdminCancelTournamentRequestSchema, 'input'),
  AdminAdvanceTournamentRequest: jsonSchemaOf(AdminAdvanceTournamentRequestSchema, 'input'),
  AdminResolveTournamentIncidentRequest: jsonSchemaOf(
    AdminResolveTournamentIncidentRequestSchema,
    'input',
  ),
  RegisterTeamRequest: jsonSchemaOf(RegisterTeamRequestSchema, 'input'),
  TournamentJoinByCodeRequest: jsonSchemaOf(TournamentJoinByCodeRequestSchema, 'input'),
  TournamentSummary: jsonSchemaOf(TournamentSummarySchema, 'output'),
  TournamentListResponse: jsonSchemaOf(TournamentListResponseSchema, 'output'),
  TournamentDetailResponse: jsonSchemaOf(TournamentDetailResponseSchema, 'output'),
  TournamentMatchView: jsonSchemaOf(TournamentMatchViewSchema, 'output'),
  /** Envoltorio de la creación y de la creación de staff: `{ tournament }`. */
  CreateTournamentResponse: inlineObject({ tournament: schemaRef('TournamentSummary') }),
  /** Inscripción individual: el asiento y el torneo con los contadores al día. */
  RegisterForTournamentResponse: inlineObject({
    participant: inlineObject({
      userId: { type: 'string', format: 'uuid' },
      nickname: { type: 'string' },
      seed: { type: ['integer', 'null'] },
      status: { type: 'string' },
      registeredAt: { type: 'string' },
      checkedInAt: { type: ['string', 'null'] },
      rating: { type: ['integer', 'null'] },
    }),
    tournament: schemaRef('TournamentSummary'),
  }),
  RegisterTeamResponse: inlineObject({
    teamId: { type: 'string', format: 'uuid' },
    participants: { type: 'integer' },
  }),
  /** Próximo cruce del jugador, o `null` si no tiene ninguno pendiente. */
  MyNextTournamentMatchResponse: inlineObject({
    match: { anyOf: [schemaRef('TournamentMatchView'), { type: 'null' }] },
    tournament: {
      anyOf: [
        inlineObject({ id: { type: 'string', format: 'uuid' }, name: { type: 'string' } }),
        { type: 'null' },
      ],
    },
  }),
  /** El código de acceso sólo resuelve el torneo: no inscribe a nadie. */
  TournamentJoinCodeResolution: inlineObject({
    tournamentId: { type: 'string', format: 'uuid' },
    name: { type: 'string' },
    visibility: schemaRef('TournamentVisibility'),
  }),
  WithdrawnResponse: inlineObject({ withdrawn: { type: 'boolean', const: true } }),
  CheckedInResponse: inlineObject({ checkedIn: { type: 'boolean', const: true } }),
  CancelledTournamentResponse: inlineObject({ cancelled: { type: 'boolean', const: true } }),
  AdvancedTournamentResponse: inlineObject({ advanced: { type: 'boolean', const: true } }),
  ResolvedIncidentResponse: inlineObject({ resolved: { type: 'boolean', const: true } }),
};

const STATUS_QUERY = {
  name: 'status',
  in: 'query',
  required: false,
  description: 'Uno o varios estados (`?status=REGISTRATION&status=IN_PROGRESS`).',
  schema: {
    type: 'string',
    enum: ['DRAFT', 'REGISTRATION', 'CHECK_IN', 'IN_PROGRESS', 'FINISHED', 'CANCELLED'],
  },
};
const CURSOR_QUERY = {
  name: 'cursor',
  in: 'query',
  required: false,
  schema: { type: ['string', 'null'], maxLength: 200 },
};

export const OPENAPI_M10A_PATHS: Record<string, unknown> = {
  '/tournaments': {
    get: {
      tags: ['Torneos'],
      summary: 'Listar torneos visibles con filtros de estado y paginación por cursor',
      security: PLAYER_SECURITY,
      parameters: [STATUS_QUERY, intQuery('limit', 1, 50, 20), CURSOR_QUERY],
      responses: {
        200: jsonResponse('Página de torneos visibles', 'TournamentListResponse'),
        400: errorResponse('Filtros o cursor inválidos'),
        401: errorResponse('Sesión requerida o expirada'),
      },
    },
    post: {
      tags: ['Torneos'],
      summary: 'Crear un torneo (oficial del staff o privado con código de acceso)',
      description:
        'Topes de producción: 5 torneos por cuenta y 10 por IP cada hora, hasta 3 privados activos por cuenta y una bolsa de premios de 5 000 monedas simbólicas como máximo. Un torneo oficial exige rol de staff. No existe inscripción con costo.',
      security: PLAYER_SECURITY,
      requestBody: jsonBody('CreateTournamentRequest'),
      responses: {
        201: jsonResponse('Torneo creado en estado REGISTRATION', 'CreateTournamentResponse'),
        400: errorResponse('Datos inválidos, bolsa excedida o premios en conflicto'),
        401: errorResponse('Sesión requerida o expirada'),
        403: errorResponse('Torneo oficial pedido sin rol de staff'),
        409: errorResponse('Demasiados torneos privados activos'),
        429: errorResponse('Tope de creación por cuenta o por IP'),
      },
    },
  },
  '/tournaments/mine': {
    get: {
      tags: ['Torneos'],
      summary: 'Listar los torneos en los que participa el jugador actual',
      security: PLAYER_SECURITY,
      responses: {
        200: jsonResponse('Torneos del jugador', 'TournamentListResponse'),
        401: errorResponse('Sesión requerida o expirada'),
      },
    },
  },
  '/tournaments/my-next-match': {
    get: {
      tags: ['Torneos'],
      summary: 'Próximo cruce pendiente del jugador, con su sala, para entrar a jugar',
      security: PLAYER_SECURITY,
      responses: {
        200: jsonResponse('Cruce pendiente o null', 'MyNextTournamentMatchResponse'),
        401: errorResponse('Sesión requerida o expirada'),
      },
    },
  },
  '/tournaments/join-by-code': {
    post: {
      tags: ['Torneos'],
      summary: 'Resolver el código de acceso de un torneo privado',
      description: 'El código sólo identifica el torneo: la inscripción es un paso aparte.',
      security: PLAYER_SECURITY,
      requestBody: jsonBody('TournamentJoinByCodeRequest'),
      responses: {
        200: jsonResponse('Torneo identificado', 'TournamentJoinCodeResolution'),
        400: errorResponse('Código con formato inválido'),
        401: errorResponse('Sesión requerida o expirada'),
        404: errorResponse('Código inexistente o torneo no visible'),
        429: errorResponse('Demasiados intentos de código'),
      },
    },
  },
  '/tournaments/{id}': {
    get: {
      tags: ['Torneos'],
      summary: 'Detalle del torneo: cuadro, participantes, posiciones y próxima partida',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Detalle del torneo', 'TournamentDetailResponse'),
        401: errorResponse('Sesión requerida o expirada'),
        404: errorResponse('Torneo inexistente o no visible para quien consulta'),
      },
    },
  },
  '/tournaments/{id}/register': {
    post: {
      tags: ['Torneos'],
      summary: 'Inscribirse en un torneo 1v1 (sin costo)',
      description:
        'Tope de producción: 20 inscripciones por cuenta y hora, contando los intentos rechazados.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        201: jsonResponse('Inscripción confirmada', 'RegisterForTournamentResponse'),
        401: errorResponse('Sesión requerida o expirada'),
        404: errorResponse('Torneo inexistente o no visible'),
        409: errorResponse('Inscripción cerrada, cupo completo o inscripción duplicada'),
        429: errorResponse('Tope de inscripciones por cuenta'),
      },
    },
  },
  '/tournaments/{id}/teams': {
    post: {
      tags: ['Torneos'],
      summary: 'Inscribir un equipo 2v2: el capitán anota a los dos integrantes juntos',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('RegisterTeamRequest'),
      responses: {
        201: jsonResponse('Equipo inscripto', 'RegisterTeamResponse'),
        400: errorResponse('Nombre o compañero inválido, o torneo que no es 2v2'),
        401: errorResponse('Sesión requerida o expirada'),
        409: errorResponse('Cupo completo, inscripción cerrada o integrante ya inscripto'),
        429: errorResponse('Tope de inscripciones por cuenta'),
      },
    },
  },
  '/tournaments/{id}/unregister': {
    post: {
      tags: ['Torneos'],
      summary: 'Darse de baja de un torneo antes de que empiece',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Baja registrada', 'WithdrawnResponse'),
        401: errorResponse('Sesión requerida o expirada'),
        409: errorResponse('El torneo ya arrancó o no hay inscripción que dar de baja'),
      },
    },
  },
  '/tournaments/{id}/check-in': {
    post: {
      tags: ['Torneos'],
      summary: 'Confirmar presencia dentro de la ventana de check-in',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Presencia confirmada', 'CheckedInResponse'),
        401: errorResponse('Sesión requerida o expirada'),
        409: errorResponse('Fuera de la ventana de check-in o sin inscripción'),
      },
    },
  },
  '/admin/tournaments': {
    get: {
      tags: ['Admin', 'Torneos'],
      summary: 'Listar torneos para el panel (incluye privados de terceros)',
      description: 'Requiere el permiso `tournaments:manage`.',
      security: ADMIN_SECURITY,
      parameters: [STATUS_QUERY, intQuery('limit', 1, 50, 20), CURSOR_QUERY],
      responses: {
        200: jsonResponse('Página de torneos', 'TournamentListResponse'),
        401: errorResponse('Sesión administrativa requerida o expirada'),
        403: errorResponse('Sin permiso tournaments:manage'),
      },
    },
    post: {
      tags: ['Admin', 'Torneos'],
      summary: 'Crear un torneo como staff, con motivo obligatorio auditado',
      description: 'Requiere el permiso `tournaments:manage`.',
      security: ADMIN_SECURITY,
      requestBody: jsonBody('AdminCreateTournamentRequest'),
      responses: {
        201: jsonResponse('Torneo creado', 'CreateTournamentResponse'),
        400: errorResponse('Datos inválidos o motivo demasiado corto'),
        401: errorResponse('Sesión administrativa requerida o expirada'),
        403: errorResponse('Sin permiso tournaments:manage'),
      },
    },
  },
  '/admin/tournaments/{id}/cancel': {
    post: {
      tags: ['Admin', 'Torneos'],
      summary: 'Cancelar un torneo con motivo auditado',
      description: 'Requiere el permiso `tournaments:manage`.',
      security: ADMIN_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('AdminCancelTournamentRequest'),
      responses: {
        200: jsonResponse('Torneo cancelado', 'CancelledTournamentResponse'),
        401: errorResponse('Sesión administrativa requerida o expirada'),
        403: errorResponse('Sin permiso tournaments:manage'),
        409: errorResponse('El torneo ya terminó'),
      },
    },
  },
  '/admin/tournaments/{id}/advance': {
    post: {
      tags: ['Admin', 'Torneos'],
      summary: 'Avanzar la ronda a mano (incidencia operativa) con motivo auditado',
      description: 'Requiere el permiso `tournaments:manage`.',
      security: ADMIN_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('AdminAdvanceTournamentRequest'),
      responses: {
        200: jsonResponse('Ronda avanzada', 'AdvancedTournamentResponse'),
        401: errorResponse('Sesión administrativa requerida o expirada'),
        403: errorResponse('Sin permiso tournaments:manage'),
      },
    },
  },
  '/admin/tournaments/{id}/resolve-incident': {
    post: {
      tags: ['Admin', 'Torneos'],
      summary: 'Resolver un cruce con incidencia: quién avanza, o ninguno',
      description: 'Requiere el permiso `tournaments:manage`.',
      security: ADMIN_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('AdminResolveTournamentIncidentRequest'),
      responses: {
        200: jsonResponse('Incidencia resuelta', 'ResolvedIncidentResponse'),
        400: errorResponse('Ganador ajeno al cruce o motivo inválido'),
        401: errorResponse('Sesión administrativa requerida o expirada'),
        403: errorResponse('Sin permiso tournaments:manage'),
      },
    },
  },
  '/admin/tournaments/{id}/detail': {
    post: {
      tags: ['Admin', 'Torneos'],
      summary: 'Lectura del cuadro completo para el panel, sin los recortes del jugador',
      description: 'Requiere el permiso `tournaments:manage`.',
      security: ADMIN_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Detalle completo del torneo', 'TournamentDetailResponse'),
        401: errorResponse('Sesión administrativa requerida o expirada'),
        403: errorResponse('Sin permiso tournaments:manage'),
        404: errorResponse('Torneo inexistente'),
      },
    },
  },
};
