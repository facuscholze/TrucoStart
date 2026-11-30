import {
  CreateSpectatorLinkRequestSchema,
  SpectatorAccessResponseSchema,
  SpectatorLinkResponseSchema,
  SpectatorPolicyResponseSchema,
  SpectatorPolicyUpdateRequestSchema,
  SpectatorPresenceSchema,
  WsTicketResponseSchema,
} from '@truco/shared';
import {
  ADMIN_SECURITY,
  errorResponse,
  inlineObject,
  jsonBody,
  jsonResponse,
  jsonSchemaOf,
  PLAYER_SECURITY,
  uuidPath,
} from './openapi-json-schema.js';

/**
 * OpenAPI de espectadores (M10c).
 *
 * El contrato dice en voz alta lo que el producto garantiza: todo lo que un espectador puede ver
 * está en `SpectatorAccessResponse` y en los snapshots del WebSocket, y **ninguno de los dos
 * incluye cartas no jugadas ni señas**. El retraso por defecto (60 s) es parte del contrato, no un
 * detalle de implementación, porque es lo que hace que mirar no sirva para espiar.
 */
export const OPENAPI_M10C_SCHEMAS: Record<string, unknown> = {
  SpectatorAccess: jsonSchemaOf(SpectatorAccessResponseSchema, 'output'),
  SpectatorPolicy: jsonSchemaOf(SpectatorPolicyResponseSchema, 'output'),
  SpectatorPolicyUpdate: jsonSchemaOf(SpectatorPolicyUpdateRequestSchema, 'input'),
  SpectatorPresence: jsonSchemaOf(SpectatorPresenceSchema, 'output'),
  SpectatorLink: jsonSchemaOf(SpectatorLinkResponseSchema, 'output'),
  CreateSpectatorLink: jsonSchemaOf(CreateSpectatorLinkRequestSchema, 'input'),
  CompetitionSweepRequest: inlineObject({
    sinceHours: { type: 'integer', minimum: 1, maximum: 720, default: 72 },
  }),
  SpectatorWsTicket: jsonSchemaOf(WsTicketResponseSchema, 'output'),
  CompetitionSweepResult: inlineObject({
    matchesScanned: { type: 'integer', minimum: 0 },
    signalsFound: { type: 'integer', minimum: 0 },
  }),
  /** Retraso y tope vigentes del producto (no dependen de la mesa). */
  SpectatorDefaults: inlineObject({
    delaySeconds: { type: 'integer', minimum: 30, maximum: 300, example: 60 },
    maxSpectators: { type: 'integer', minimum: 1, example: 50 },
  }),
};

const LINK_PARAMETERS = [
  {
    name: 'expires',
    in: 'query',
    required: false,
    description: 'Vencimiento del enlace firmado, en milisegundos desde epoch.',
    schema: { type: 'string' },
  },
  {
    name: 'link',
    in: 'query',
    required: false,
    description: 'Identificador del enlace firmado.',
    schema: { type: 'string' },
  },
  {
    name: 'sig',
    in: 'query',
    required: false,
    description: 'Firma HMAC del enlace. Sin firma válida y vigente no hay acceso.',
    schema: { type: 'string' },
  },
];

export const OPENAPI_M10C_PATHS: Record<string, unknown> = {
  '/tables/spectators/defaults': {
    get: {
      tags: ['Espectadores'],
      summary: 'Retraso y tope de espectadores que aplica el producto',
      security: PLAYER_SECURITY,
      responses: {
        200: jsonResponse('Defaults de espectadores', 'SpectatorDefaults'),
      },
    },
  },
  '/tables/{id}/spectator-access': {
    get: {
      tags: ['Espectadores'],
      summary: 'Consultar si la mesa se puede mirar, con qué motivo y con cuánto retraso',
      description:
        'La respuesta nunca incluye cartas. Una mesa privada sin permiso responde igual que una ' +
        'mesa inexistente (`ROOM_NOT_FOUND`): la negativa no confirma que la mesa exista.',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id'), ...LINK_PARAMETERS],
      responses: {
        200: jsonResponse('Resolución de acceso', 'SpectatorAccess'),
        401: errorResponse('No autenticado'),
        429: errorResponse('Demasiadas consultas de acceso'),
      },
    },
  },
  '/tables/{id}/spectator-ticket': {
    post: {
      tags: ['Espectadores'],
      summary: 'Emitir el ticket de WebSocket de espectador (sala y motivo ya resueltos)',
      description:
        'El ticket sólo sirve para mirar: el socket que lo presenta no puede enviar acciones de ' +
        'juego. Al conectarse recibe snapshots con 60 s de retraso (configurable por el dueño).',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id'), ...LINK_PARAMETERS],
      responses: {
        201: jsonResponse('Ticket de espectador', 'SpectatorWsTicket'),
        403: errorResponse('Sin acceso a esa mesa'),
        429: errorResponse('Demasiados tickets pedidos'),
      },
    },
  },
  '/tables/{id}/spectators': {
    get: {
      tags: ['Espectadores'],
      summary: 'Listar quién está mirando la mesa (dueño y staff)',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      responses: {
        200: jsonResponse('Espectadores presentes', 'SpectatorPresence'),
        403: errorResponse('Sólo el dueño y el staff'),
      },
    },
    post: {
      tags: ['Espectadores'],
      summary: 'El dueño abre o cierra su mesa al público y fija el retraso',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('SpectatorPolicyUpdate'),
      responses: {
        201: jsonResponse('Política aplicada', 'SpectatorPolicy'),
        403: errorResponse('Sólo el dueño'),
        404: errorResponse('La mesa no existe para quien llama'),
      },
    },
  },
  /**
   * Barrido de colusión (M10c). No sanciona: abre casos en la cola de revisión humana que ya
   * consume `/admin/competitive-reviews`.
   */
  '/admin/competitive-reviews/sweep': {
    post: {
      tags: ['Admin · Revisión competitiva'],
      summary: 'Analizar cruces de torneo y partidas de liga recientes y abrir casos de revisión',
      description:
        'Sólo genera señales para revisión humana (cruces repetidos, resultados que favorecen a ' +
        'un tercero, desempeño anómalo). No aplica sanciones ni altera resultados.',
      security: ADMIN_SECURITY,
      requestBody: jsonBody('CompetitionSweepRequest', false),
      responses: {
        200: jsonResponse('Partidas analizadas y señales encontradas', 'CompetitionSweepResult'),
        403: errorResponse('Sin permiso `competitive:review`'),
      },
    },
  },
  '/tables/{id}/spectators/link': {
    post: {
      tags: ['Espectadores'],
      summary: 'Generar un enlace firmado con vencimiento para una mesa privada',
      security: PLAYER_SECURITY,
      parameters: [uuidPath('id')],
      requestBody: jsonBody('CreateSpectatorLink'),
      responses: {
        201: jsonResponse('Enlace firmado', 'SpectatorLink'),
        403: errorResponse('Sólo el dueño'),
      },
    },
  },
};
