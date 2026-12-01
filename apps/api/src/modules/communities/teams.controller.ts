import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CreateTeamRequestSchema,
  InviteTeamMemberRequestSchema,
  RespondTeamInvitationRequestSchema,
  TeamInvitationListResponseSchema,
  TeamListQuerySchema,
  TeamListResponseSchema,
  TeamSchema,
} from '@truco/shared';
import { z } from 'zod';
import { parseWithZod } from '../../common/zod-validation.js';
import { CurrentPrincipal } from '../auth/guards/current-principal.decorator.js';
import {
  type AuthenticatedPrincipal,
  SessionAuthGuard,
} from '../auth/guards/session-auth.guard.js';
import { CommunitiesService } from './communities.service.js';
import { TeamsService } from './teams.service.js';

const TeamIdParamSchema = z.object({ id: z.string().uuid() }).strict();
const TeamMemberParamSchema = z
  .object({ id: z.string().uuid(), userId: z.string().uuid() })
  .strict();
const InvitationParamSchema = z.object({ invitationId: z.string().uuid() }).strict();

/**
 * Equipos (M11a). Un jugador tiene un solo equipo activo por modo: el servicio lo hace
 * cumplir y la base lo garantiza con un índice único parcial.
 */
@Controller('teams')
@UseGuards(SessionAuthGuard)
export class TeamsController {
  constructor(@Inject(TeamsService) private readonly teams: TeamsService) {}

  @Get()
  async list(@CurrentPrincipal() principal: AuthenticatedPrincipal, @Query() rawQuery: unknown) {
    const query = parseWithZod(TeamListQuerySchema, rawQuery);
    return TeamListResponseSchema.parse(await this.teams.list(principal, query));
  }

  @Get('invitations')
  async invitations(@CurrentPrincipal() principal: AuthenticatedPrincipal) {
    return TeamInvitationListResponseSchema.parse(await this.teams.listInvitations(principal));
  }

  @Get(':id')
  async detail(@Param() rawParams: unknown) {
    const { id } = parseWithZod(TeamIdParamSchema, rawParams);
    return TeamSchema.parse(await this.teams.detail(id));
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@CurrentPrincipal() principal: AuthenticatedPrincipal, @Body() rawBody: unknown) {
    const body = parseWithZod(CreateTeamRequestSchema, rawBody);
    return TeamSchema.parse(await this.teams.create(principal, body));
  }

  @Post(':id/invitations')
  @HttpCode(HttpStatus.CREATED)
  async invite(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { id } = parseWithZod(TeamIdParamSchema, rawParams);
    const body = parseWithZod(InviteTeamMemberRequestSchema, rawBody);
    return this.teams.invite(principal, id, body.userId);
  }

  @Post('invitations/:invitationId/respond')
  @HttpCode(HttpStatus.OK)
  async respond(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { invitationId } = parseWithZod(InvitationParamSchema, rawParams);
    const body = parseWithZod(RespondTeamInvitationRequestSchema, rawBody);
    return TeamSchema.parse(
      await this.teams.respondInvitation(principal, invitationId, body.accept),
    );
  }

  @Post(':id/leave')
  @HttpCode(HttpStatus.OK)
  async leave(@CurrentPrincipal() principal: AuthenticatedPrincipal, @Param() rawParams: unknown) {
    const { id } = parseWithZod(TeamIdParamSchema, rawParams);
    return this.teams.leave(principal, id);
  }

  @Delete(':id/members/:userId')
  async removeMember(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
  ) {
    const { id, userId } = parseWithZod(TeamMemberParamSchema, rawParams);
    return this.teams.removeMember(principal, id, userId);
  }

  @Post(':id/captaincy')
  @HttpCode(HttpStatus.OK)
  async transferCaptaincy(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { id } = parseWithZod(TeamIdParamSchema, rawParams);
    const body = parseWithZod(z.object({ targetUserId: z.string().uuid() }).strict(), rawBody);
    return TeamSchema.parse(await this.teams.transferCaptaincy(principal, id, body.targetUserId));
  }

  @Delete(':id')
  async disband(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
  ) {
    const { id } = parseWithZod(TeamIdParamSchema, rawParams);
    return this.teams.disband(principal, id);
  }
}

/** Equipos de una comunidad concreta (`GET /communities/:id/teams`). */
@Controller('communities/:id/teams')
@UseGuards(SessionAuthGuard)
export class CommunityTeamsController {
  constructor(
    @Inject(TeamsService) private readonly teams: TeamsService,
    @Inject(CommunitiesService) private readonly communities: CommunitiesService,
  ) {}

  @Get()
  async list(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Query() rawQuery: unknown,
  ) {
    const { id } = parseWithZod(TeamIdParamSchema, rawParams);
    const query = parseWithZod(TeamListQuerySchema, rawQuery);
    // El detalle de la comunidad aplica la visibilidad: privada y no miembro ⇒ 403.
    await this.communities.detail(principal, id);
    return TeamListResponseSchema.parse(
      await this.teams.list(principal, { ...query, communityId: id }),
    );
  }
}
