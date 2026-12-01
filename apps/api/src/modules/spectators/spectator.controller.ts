import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  CreateSpectatorLinkRequestSchema,
  DEFAULT_WS_TICKET_TTL_MS,
  signWsAuthTicket,
  SPECTATOR_DEFAULT_DELAY_SECONDS,
  SPECTATOR_MAX_PER_ROOM,
  SpectatorPolicyUpdateRequestSchema,
  type SpectatorAccessResponse,
  type SpectatorDenialReason,
  type SpectatorLinkResponse,
  type SpectatorPolicyResponse,
  type SpectatorPresence,
  type WsTicketResponse,
} from '@truco/shared';
import type { FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DomainApiException } from '../../common/api-exception.js';
import { parseWithZod } from '../../common/zod-validation.js';

/**
 * Cuotas de espectadores, por IP y por cuenta. Son más estrictas que las de auth porque cada
 * consulta de acceso abre una transmisión: 30 consultas y 10 tickets por minuto alcanzan para
 * entrar a mirar y reconectar una vez, y frenan el sondeo de mesas ajenas.
 */
const SPECTATOR_ACCESS_GROUP = 'spectators:access';
const SPECTATOR_TICKET_GROUP = 'spectators:ticket';
const ACCESS_MAX_PER_MINUTE = 30;
const TICKET_MAX_PER_MINUTE = 10;
import { CurrentPrincipal } from '../auth/guards/current-principal.decorator.js';
import { SpectatorRateLimitService } from './spectator-rate-limit.service.js';
import {
  type AuthenticatedPrincipal,
  extractClientMeta,
  SessionAuthGuard,
} from '../auth/guards/session-auth.guard.js';
import { LOBBY_RUNTIME_CONFIG, type LobbyRuntimeConfig } from '../lobby/lobby.config.js';
import { LobbyService } from '../lobby/lobby.service.js';
import { SpectatorPolicyService } from './spectator-policy.service.js';

const TableIdParamSchema = z.object({ id: z.string().uuid() });
const SignedLinkQuerySchema = z.object({
  expires: z.string().optional(),
  link: z.string().optional(),
  sig: z.string().optional(),
});

/**
 * Espectadores (M10c).
 *
 * Todas las rutas son **autenticadas**, incluso para mesas públicas: mirar exige cuenta para poder
 * aplicar sanciones, bloqueos y el tope por usuario. Un espectador anónimo no tiene a quién
 * rendirle cuentas y sería el agujero más cómodo para espiar.
 */
@Controller('tables')
@UseGuards(SessionAuthGuard)
export class SpectatorController {
  constructor(
    @Inject(SpectatorPolicyService) private readonly policy: SpectatorPolicyService,
    @Inject(LOBBY_RUNTIME_CONFIG) private readonly config: LobbyRuntimeConfig,
    @Inject(LobbyService) private readonly lobbyService: LobbyService,
    @Inject(SpectatorRateLimitService) private readonly rateLimiter: SpectatorRateLimitService,
  ) {}

  /** ¿Puedo mirar esta mesa? Es lo que la web consulta antes de abrir el socket. */
  @Get(':id/spectator-access')
  async getAccess(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Query() rawQuery: unknown,
    @Req() req: FastifyRequest,
  ): Promise<SpectatorAccessResponse> {
    const { id } = parseWithZod(TableIdParamSchema, rawParams ?? {});
    const query = parseWithZod(SignedLinkQuerySchema, rawQuery ?? {});
    await this.rateLimiter.enforce({
      group: SPECTATOR_ACCESS_GROUP,
      ip: extractClientMeta(req).ip,
      userId: principal.userId,
      maxPerWindow: ACCESS_MAX_PER_MINUTE,
    });
    const detail = await this.lobbyService.getTableDetailOrNull(principal, id);
    const decided = await this.policy.decide({
      roomId: id,
      viewerUserId: principal.userId,
      viewerRole: principal.role,
      signedLink: { expires: query.expires, linkId: query.link, signature: query.sig },
    });

    const isPlayer =
      (decided.decision.allowed ? false : decided.decision.denialReason === 'SELF_SPECTATING') ||
      Boolean(detail?.mySeat !== null);

    if (!decided.decision.allowed) {
      return {
        allowed: false,
        roomId: id,
        mode: detail?.mode ?? '1v1',
        policy: null,
        denialReason: decided.decision.denialReason,
        delaySeconds: decided.delaySeconds,
        spectatorCount: 0,
        maxSpectators: SPECTATOR_MAX_PER_ROOM,
        isPlayer,
      };
    }

    // Con acceso concedido la mesa se abre en el game-server: el ticket necesita una sala viva
    // del otro lado. Si la sala todavía no existe, el ticket falla al conectar en vez de dejar un
    // socket vacío abierto.
    await this.policy.applyToGameServer({
      roomId: id,
      openToPublic: true,
      policy: decided.decision.policy,
      delaySeconds: decided.delaySeconds,
    });
    const presence = await this.readPresence(id);
    return {
      allowed: true,
      roomId: id,
      mode: detail?.mode ?? '1v1',
      policy: decided.decision.policy,
      denialReason: null,
      delaySeconds: decided.delaySeconds,
      spectatorCount: presence.count,
      maxSpectators: presence.maxSpectators,
      isPlayer,
    };
  }

  /** Ticket de WebSocket de espectador: lleva la sala y el motivo ya resueltos. */
  @Post(':id/spectator-ticket')
  @HttpCode(201)
  async issueTicket(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Query() rawQuery: unknown,
    @Req() req: FastifyRequest,
  ): Promise<WsTicketResponse> {
    const { id } = parseWithZod(TableIdParamSchema, rawParams ?? {});
    const query = parseWithZod(SignedLinkQuerySchema, rawQuery ?? {});
    await this.rateLimiter.enforce({
      group: SPECTATOR_TICKET_GROUP,
      ip: extractClientMeta(req).ip,
      userId: principal.userId,
      maxPerWindow: TICKET_MAX_PER_MINUTE,
    });
    const decided = await this.policy.decide({
      roomId: id,
      viewerUserId: principal.userId,
      viewerRole: principal.role,
      signedLink: { expires: query.expires, linkId: query.link, signature: query.sig },
    });
    if (!decided.decision.allowed) {
      throw new DomainApiException(403, 'FORBIDDEN', denyMessage(decided.decision.denialReason), {
        reason: decided.decision.denialReason,
      });
    }

    await this.policy.applyToGameServer({
      roomId: id,
      openToPublic: true,
      policy: decided.decision.policy,
      delaySeconds: decided.delaySeconds,
    });

    const nowMs = Date.now();
    const expiresAt = nowMs + DEFAULT_WS_TICKET_TTL_MS;
    const ticket = signWsAuthTicket(
      {
        jti: randomUUID(),
        userId: principal.userId,
        sessionId: principal.sessionId,
        nickname: principal.nickname,
        ...(principal.isGuest !== undefined ? { isGuest: principal.isGuest } : {}),
        exp: expiresAt,
        spectatorRoomId: id,
        spectatorPolicy: decided.decision.policy,
      },
      this.config.sessionSecret,
    );
    return { ticket, expiresAt };
  }

  /** El dueño abre o cierra su mesa y fija el retraso. */
  @Post(':id/spectators')
  async updatePolicy(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ): Promise<SpectatorPolicyResponse> {
    const { id } = parseWithZod(TableIdParamSchema, rawParams ?? {});
    const body = parseWithZod(SpectatorPolicyUpdateRequestSchema, rawBody ?? {});
    await this.assertOwner(principal, id, { revealExistence: true });

    // El motivo no se degrada al abrir: una mesa de torneo oficial sigue siendo `TOURNAMENT`.
    const basePolicy = await this.policy.resolveBasePolicy(id);
    await this.policy.applyToGameServer({
      roomId: id,
      openToPublic: body.openToPublic,
      policy: body.openToPublic ? (basePolicy ?? 'OWNER_PERMISSION') : null,
      delaySeconds: body.delaySeconds,
    });
    const presence = await this.readPresence(id);
    return {
      tableId: id,
      openToPublic: body.openToPublic,
      delaySeconds: body.delaySeconds,
      spectatorCount: presence.count,
      maxSpectators: presence.maxSpectators,
      signedLink: null,
    };
  }

  /** Enlace firmado con vencimiento para una mesa privada. */
  @Post(':id/spectators/link')
  @HttpCode(201)
  async createLink(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ): Promise<SpectatorLinkResponse> {
    const { id } = parseWithZod(TableIdParamSchema, rawParams ?? {});
    const body = parseWithZod(CreateSpectatorLinkRequestSchema, rawBody ?? {});
    await this.assertOwner(principal, id);
    return this.policy.createSignedLink(id, body.ttlMinutes);
  }

  /** Quién está mirando (dueño y staff). */
  @Get(':id/spectators')
  async listSpectators(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
  ): Promise<SpectatorPresence> {
    const { id } = parseWithZod(TableIdParamSchema, rawParams ?? {});
    await this.assertOwner(principal, id, { allowStaff: true });
    const presence = await this.readPresence(id);
    return { roomId: id, ...presence };
  }

  /** Retraso por defecto del producto, para que la interfaz lo muestre sin adivinarlo. */
  @Get('spectators/defaults')
  getDefaults(): { delaySeconds: number; maxSpectators: number } {
    return {
      delaySeconds: this.config.spectatorDefaultDelaySeconds ?? SPECTATOR_DEFAULT_DELAY_SECONDS,
      maxSpectators: SPECTATOR_MAX_PER_ROOM,
    };
  }

  /**
   * Exige ser dueño de la mesa (o staff, donde se permite).
   *
   * `revealExistence` distingue dos situaciones que parecen la misma y no lo son: negarse a
   * administrar una mesa privada **ajena** tiene que responder «no existe» (si no, la respuesta
   * confirma que la mesa existe), mientras que negarse por falta de permiso en una mesa que el
   * llamador ya puede ver merece un 403 explícito.
   */
  private async assertOwner(
    principal: AuthenticatedPrincipal,
    tableId: string,
    options: { readonly allowStaff?: boolean; readonly revealExistence?: boolean } = {},
  ): Promise<void> {
    const detail = await this.lobbyService.getTableDetailOrNull(principal, tableId);
    if (!detail) {
      throw new DomainApiException(404, 'NOT_FOUND', 'La mesa no existe.');
    }
    const isStaff = principal.role === 'ADMIN' || principal.role === 'MODERATOR';
    if (!detail.isOwner && !(options.allowStaff && isStaff)) {
      if (options.revealExistence) {
        throw new DomainApiException(404, 'NOT_FOUND', 'La mesa no existe.');
      }
      throw new DomainApiException(
        403,
        'FORBIDDEN',
        'Sólo el dueño de la mesa puede administrar los espectadores.',
      );
    }
  }

  private async readPresence(roomId: string): Promise<{
    count: number;
    maxSpectators: number;
    spectators: SpectatorPresence['spectators'];
  }> {
    const described = await this.policy.readPresence(roomId);
    return described;
  }
}

function denyMessage(reason: SpectatorDenialReason): string {
  switch (reason) {
    case 'SELF_SPECTATING':
      return 'Estás jugando esta mesa: no podés mirarla como espectador.';
    case 'ROOM_NOT_FOUND':
      return 'La mesa no existe o no está disponible para mirar.';
    case 'SUSPENDED':
      return 'Tu cuenta tiene una sanción vigente.';
    case 'LINK_EXPIRED':
      return 'El enlace de la mesa venció.';
    case 'LINK_INVALID':
      return 'El enlace de la mesa no es válido.';
    case 'ROOM_FULL':
      return 'La mesa ya tiene el máximo de espectadores.';
    case 'USER_LIMIT':
      return 'Ya estás mirando el máximo de mesas permitido.';
    default:
      return 'No podés mirar esta mesa.';
  }
}
