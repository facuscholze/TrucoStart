import {
  AdminLeagueAuditSchema,
  CreateLeagueRequestSchema,
  LeagueCloseResultSchema,
  LeagueDetailSchema,
  LeagueListResponseSchema,
  LeagueParticipantStatusSchema,
  LeagueStandingRowSchema,
  LeagueTiebreakerSchema,
  RescheduleLeagueMatchRequestSchema,
  RescheduleLeagueMatchResponseSchema,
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
  uuidPath,
} from './openapi-json-schema.js';

/**
 * OpenAPI de ligas (M10b, entrega 2).
 *
 * Igual que torneos: los cuerpos cerrados salen de `@truco/shared` y sólo los envoltorios del
 * controlador se escriben acá. Los documentos declaran explícitamente lo que el producto **no**
 * tiene: no hay inscripción con costo, no se acepta un precio y los premios son cosméticos o
 * monedas virtuales sin valor económico (regla 13).
 */
export const OPENAPI_M10B_SCHEMAS: Record<string, unknown> = {
  LeagueMode: jsonSchemaOf(LeagueDetailSchema.shape.mode),
  LeagueDivision: jsonSchemaOf(LeagueDetailSchema.shape.division),
  LeagueStatus: jsonSchemaOf(LeagueDetailSchema.shape.status),
  LeagueTiebreaker: jsonSchemaOf(LeagueTiebreakerSchema),
  LeagueParticipantStatus: jsonSchemaOf(LeagueParticipantStatusSchema),
  LeagueStandingRow: jsonSchemaOf(LeagueStandingRowSchema, 'output'),
  CreateLeagueRequest: jsonSchemaOf(CreateLeagueRequestSchema, 'input'),
  LeagueDetail: jsonSchemaOf(LeagueDetailSchema, 'output'),
  LeagueListResponse: jsonSchemaOf(LeagueListResponseSchema, 'output'),
  RescheduleLeagueMatchRequest: jsonSchemaOf(RescheduleLeagueMatchRequestSchema, 'input'),
  RescheduleLeagueMatchResponse: jsonSchemaOf(RescheduleLeagueMatchResponseSchema, 'output'),
  AdminLeagueAudit: jsonSchemaOf(AdminLeagueAuditSchema, 'output'),
  LeagueCloseResult: jsonSchemaOf(LeagueCloseResultSchema, 'output'),
  /** Inscripción: no hay cuerpo, porque no hay precio ni nada que declarar. */
  LeagueJoinResponse: inlineObject({ joined: { type: 'boolean', const: true } }),
  LeagueLeaveResponse: inlineObject({ left: { type: 'boolean', const: true } }),
};

export const OPENAPI_M10B_PATHS: Record<string, unknown> = {
  '/leagues': {
    get: {
      tags: ['Ligas'],
      summary: 'Listar ligas por temporada con su división, modo y estado',
      security: PLAYER_SECURITY,
      parameters: [
        {
          name: 'mode',
          in: 'query',
          required: false,
          schema: { type: 'string', enum: ['1v1', '2v2'] },
        },
        {
          name: 'division',
          in: 'query',
          required: false,
          schema: { type: 'string', enum: ['BRONCE', 'PLATA', 'ORO', 'PLATINO'] },
        },
        {
          name: 'status',
          in: 'query',
          required: false,
          description: 'Uno o varios estados (`?status=REGISTRATION&status=ACTIVE`).',
          schema: {
            type: 'string',
            enum: ['DRAFT', 'REGISTRATION', 'ACTIVE', 'CLOSING', 'FINISHED', 'CANCELLED'],
          },
        },
        intQuery('limit', 1, 50, 20),
        {
          name: 'cursor',
          in: 'query',
          required: false,
          schema: { type: ['string', 'null'], maxLength: 200 },
        },
      ],
      responses: {
        200: jsonResponse('Página de ligas visibles', 'LeagueListResponse'),
        400: errorResponse('Filtros o cursor inválidos'),
        401: errorResponse('Sesión requerida o expirada'),
      },
    },
    post: {
      tags: ['Ligas'],
      summary: 'Crear una liga de una división y temporada (sin inscripción con costo)',
      description:
        'Una sola liga por división, modo y temporada. Topes de producción: 5 ligas por cuenta y 10 por IP cada hora, hasta 3 ligas activas por organizador y 20 000 monedas simbólicas de premios. No existe inscripción con costo ni un campo de precio (regla 13).',
      security: PLAYER_SECURITY,
      requestBody: jsonBody('CreateLeagueRequest'),
      responses: {
        201: jsonResponse('Liga creada en estado REGISTRATION', 'LeagueDetail'),
        400: errorResponse('Datos inválidos, premios en conflicto o bolsa excedida'),
        401: errorResponse('Sesión requerida o expirada'),
        403: errorResponse('Liga oficial pedida sin rol de staff'),
        409: errorResponse('Ya existe una liga para esa división y temporada'),
        429: errorResponse('Tope de creación por cuenta o por IP'),
      },
    },
  },
  '/leagues/{id}': {
    get: {
      tags: ['Ligas'],
      summary: 'Detalle de la liga: tabla, jornadas, premios y «mi próxima partida»',
      description:
        'El detalle esconde las partidas de terceros salvo que quien mire organice la liga. La tabla es la misma función pura que usa el cierre de temporada.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Detalle de la liga', 'LeagueDetail'),
        401: errorResponse('Sesión requerida o expirada'),
        404: errorResponse('Liga inexistente o no visible para quien consulta'),
      },
    },
  },
  '/leagues/{id}/join': {
    post: {
      tags: ['Ligas'],
      summary: 'Inscribirse en una liga abierta (sin costo y sin cuerpo)',
      description:
        'La inscripción no acepta precio ni pago: el producto no tiene inscripción con costo. El tope de producción es de 30 inscripciones por cuenta y hora.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        201: jsonResponse('Inscripción confirmada', 'LeagueJoinResponse'),
        401: errorResponse('Sesión requerida o expirada'),
        404: errorResponse('Liga inexistente'),
        409: errorResponse('Inscripción cerrada, cupo completo o inscripción duplicada'),
        429: errorResponse('Tope de inscripciones por cuenta'),
      },
    },
  },
  '/leagues/{id}/leave': {
    post: {
      tags: ['Ligas'],
      summary: 'Darse de baja de una liga antes de que arranque',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Baja registrada', 'LeagueLeaveResponse'),
        401: errorResponse('Sesión requerida o expirada'),
        409: errorResponse('La liga ya arrancó o no hay inscripción que dar de baja'),
      },
    },
  },
  '/leagues/{id}/start': {
    post: {
      tags: ['Ligas'],
      summary: 'Arrancar la liga: cierra la inscripción y arma calendario, jornadas y partidas',
      description:
        'Lo mismo que hace el barrido automático al llegar la fecha; la ruta existe para el organizador. Las salas se aprovisionan con el flujo existente y nunca contra bots.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Liga activa con calendario', 'LeagueDetail'),
        401: errorResponse('Sesión requerida o expirada'),
        403: errorResponse('Quien pide no organiza la liga'),
        409: errorResponse('La liga ya arrancó o no tiene participantes suficientes'),
      },
    },
  },
  '/leagues/matches/{matchId}/reschedule': {
    post: {
      tags: ['Ligas'],
      summary: 'Reprogramar una partida propia dentro de los topes de la liga',
      description:
        'Motivo obligatorio. La anticipación mínima, las veces por partida y las horas extra las define la liga; el tope de producción es de 10 reprogramaciones por cuenta y hora.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('matchId')],
      requestBody: jsonBody('RescheduleLeagueMatchRequest'),
      responses: {
        200: jsonResponse('Partida reprogramada', 'RescheduleLeagueMatchResponse'),
        400: errorResponse('Motivo inválido'),
        401: errorResponse('Sesión requerida o expirada'),
        404: errorResponse('Partida inexistente o ajena'),
        409: errorResponse('Sin reprogramaciones disponibles, fuera de plazo o plazo vencido'),
        429: errorResponse('Tope de reprogramaciones por cuenta'),
      },
    },
  },
  '/admin/leagues': {
    get: {
      tags: ['Admin', 'Ligas'],
      summary: 'Listar ligas para el panel de operación',
      description: 'Requiere el permiso `leagues:manage`.',
      security: ADMIN_SECURITY,
      responses: {
        200: jsonResponse('Ligas visibles para el panel', 'LeagueListResponse'),
        401: errorResponse('Sesión administrativa requerida o expirada'),
        403: errorResponse('Sin permiso leagues:manage'),
      },
    },
  },
  '/admin/leagues/{id}/audit': {
    get: {
      tags: ['Admin', 'Ligas'],
      summary: 'Auditoría de la liga: cierre, movimientos y jornada abierta con su plazo',
      description: 'Requiere el permiso `leagues:manage`.',
      security: ADMIN_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Auditoría de la liga', 'AdminLeagueAudit'),
        401: errorResponse('Sesión administrativa requerida o expirada'),
        403: errorResponse('Sin permiso leagues:manage'),
        404: errorResponse('Liga inexistente'),
      },
    },
  },
  '/admin/leagues/{id}/start': {
    post: {
      tags: ['Admin', 'Ligas'],
      summary: 'Arrancar una liga desde el panel',
      description: 'Requiere el permiso `leagues:manage`.',
      security: ADMIN_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Liga activa', 'LeagueDetail'),
        401: errorResponse('Sesión administrativa requerida o expirada'),
        403: errorResponse('Sin permiso leagues:manage'),
        409: errorResponse('La liga ya está activa o no tiene participantes suficientes'),
      },
    },
  },
  '/admin/leagues/rounds/{roundId}/close': {
    post: {
      tags: ['Admin', 'Ligas'],
      summary: 'Cerrar una jornada: define lo pendiente y aplica la tabla',
      description:
        'Requiere el permiso `leagues:manage`. El cierre manual define **todas** las partidas pendientes de la jornada, no sólo las vencidas, para no dejar cruces imposibles de jugar. Es idempotente.',
      security: ADMIN_SECURITY,
      parameters: [uuidPath('roundId')],
      responses: {
        200: jsonResponse('Jornada cerrada', 'LeagueCloseResult'),
        401: errorResponse('Sesión administrativa requerida o expirada'),
        403: errorResponse('Sin permiso leagues:manage'),
        404: errorResponse('Jornada inexistente'),
        409: errorResponse('La jornada ya estaba cerrada'),
      },
    },
  },
  '/admin/leagues/{id}/close': {
    post: {
      tags: ['Admin', 'Ligas'],
      summary: 'Cerrar la temporada: congela la tabla, mueve divisiones y paga premios',
      description:
        'Requiere el permiso `leagues:manage`. Transacción con bloqueo: congela la tabla, aplica ascensos y descensos (`TIE_AT_CUT` mueve la banda del corte) y acredita premios por el libro mayor con clave idempotente. Un reintento devuelve el mismo resultado con `awardedPrizes: 0`.',
      security: ADMIN_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse(
          'Temporada cerrada (o el mismo cierre, en un reintento)',
          'LeagueCloseResult',
        ),
        401: errorResponse('Sesión administrativa requerida o expirada'),
        403: errorResponse('Sin permiso leagues:manage'),
        409: errorResponse('La liga no está en condiciones de cerrar'),
      },
    },
  },
};
