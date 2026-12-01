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
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  BulletinListQuerySchema,
  BulletinListResponseSchema,
  ChangeCommunityRoleRequestSchema,
  CommunityDetailSchema,
  CommunityLinkRequestSchema,
  CommunityLinkResponseSchema,
  CommunityListQuerySchema,
  CommunityListResponseSchema,
  CommunityMemberListQuerySchema,
  CommunityMemberListResponseSchema,
  CommunityCodeResponseSchema,
  CommunityRoomListResponseSchema,
  CommunityStandingsResponseSchema,
  CreateBulletinPostRequestSchema,
  CreateCommunityRequestSchema,
  CreateCommunityRoomRequestSchema,
  DissolveCommunityRequestSchema,
  JoinCommunityRequestSchema,
  JoinCommunityResponseSchema,
  JoinRoomQueueResponseSchema,
  ModerateCommunityMemberRequestSchema,
  RemoveCommunityMemberRequestSchema,
  TransferCommunityRequestSchema,
  UpdateCommunityRequestSchema,
} from '@truco/shared';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { parseWithZod } from '../../common/zod-validation.js';
import { CurrentPrincipal } from '../auth/guards/current-principal.decorator.js';
import {
  type AuthenticatedPrincipal,
  SessionAuthGuard,
  extractClientMeta,
} from '../auth/guards/session-auth.guard.js';
import { CommunitiesService } from './communities.service.js';

const CommunityIdParamSchema = z.object({ id: z.string().uuid() }).strict();
const MemberParamSchema = z.object({ id: z.string().uuid(), userId: z.string().uuid() }).strict();
const PostParamSchema = z.object({ id: z.string().uuid(), postId: z.string().uuid() }).strict();
const RoomParamSchema = z.object({ id: z.string().uuid(), roomId: z.string().uuid() }).strict();

/**
 * Rutas de comunidades para jugadores (M11a).
 *
 * Todas exigen sesión: no hay lectura anónima de comunidades, porque el padrón de miembros
 * es información de personas. La autorización real (rol y permiso) se evalúa en el
 * servicio, no acá: el controlador sólo valida forma.
 *
 * No existe ninguna ruta con precio, cuota ni pago (regla 13).
 */
@Controller('communities')
@UseGuards(SessionAuthGuard)
export class CommunitiesController {
  constructor(@Inject(CommunitiesService) private readonly communities: CommunitiesService) {}

  // ------------------------------------------------------------------ lectura

  @Get()
  async list(@CurrentPrincipal() principal: AuthenticatedPrincipal, @Query() rawQuery: unknown) {
    const query = parseWithZod(CommunityListQuerySchema, rawQuery);
    return CommunityListResponseSchema.parse(await this.communities.list(principal, query));
  }

  @Get(':id')
  async detail(@CurrentPrincipal() principal: AuthenticatedPrincipal, @Param() rawParams: unknown) {
    const { id } = parseWithZod(CommunityIdParamSchema, rawParams);
    return CommunityDetailSchema.parse(await this.communities.detail(principal, id));
  }

  @Get(':id/members')
  async members(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Query() rawQuery: unknown,
  ) {
    const { id } = parseWithZod(CommunityIdParamSchema, rawParams);
    const query = parseWithZod(CommunityMemberListQuerySchema, rawQuery);
    return CommunityMemberListResponseSchema.parse(
      await this.communities.listMembers(principal, id, query),
    );
  }

  @Get(':id/standings')
  async standings(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
  ) {
    const { id } = parseWithZod(CommunityIdParamSchema, rawParams);
    return CommunityStandingsResponseSchema.parse(await this.communities.standings(principal, id));
  }

  // ------------------------------------------------------------------ ciclo de vida

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Body() rawBody: unknown,
    @Req() request: FastifyRequest,
  ) {
    const body = parseWithZod(CreateCommunityRequestSchema, rawBody);
    return CommunityDetailSchema.parse(
      await this.communities.create(principal, body, extractClientMeta(request)),
    );
  }

  @Patch(':id')
  async update(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { id } = parseWithZod(CommunityIdParamSchema, rawParams);
    const body = parseWithZod(UpdateCommunityRequestSchema, rawBody);
    return CommunityDetailSchema.parse(await this.communities.update(principal, id, body));
  }

  @Post(':id/join')
  @HttpCode(HttpStatus.OK)
  async join(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
    @Req() request: FastifyRequest,
  ) {
    const { id } = parseWithZod(CommunityIdParamSchema, rawParams);
    const body = parseWithZod(JoinCommunityRequestSchema, rawBody);
    return JoinCommunityResponseSchema.parse(
      await this.communities.join(principal, id, body, extractClientMeta(request)),
    );
  }

  @Post(':id/leave')
  @HttpCode(HttpStatus.OK)
  async leave(@CurrentPrincipal() principal: AuthenticatedPrincipal, @Param() rawParams: unknown) {
    const { id } = parseWithZod(CommunityIdParamSchema, rawParams);
    return this.communities.leave(principal, id);
  }

  // ------------------------------------------------------------------ roles y propiedad

  @Post(':id/members/:userId/decision')
  @HttpCode(HttpStatus.OK)
  async moderateMember(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { id, userId } = parseWithZod(MemberParamSchema, rawParams);
    const body = parseWithZod(ModerateCommunityMemberRequestSchema, rawBody);
    return CommunityMemberListResponseSchema.shape.items.element.parse(
      await this.communities.moderateMembership(principal, id, userId, body),
    );
  }

  @Delete(':id/members/:userId')
  async removeMember(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { id, userId } = parseWithZod(MemberParamSchema, rawParams);
    const body = parseWithZod(RemoveCommunityMemberRequestSchema, rawBody ?? {});
    return this.communities.removeMember(principal, id, userId, body.reason);
  }

  @Patch(':id/members/:userId/role')
  async changeRole(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { id, userId } = parseWithZod(MemberParamSchema, rawParams);
    const body = parseWithZod(ChangeCommunityRoleRequestSchema, rawBody);
    return CommunityMemberListResponseSchema.shape.items.element.parse(
      await this.communities.changeRole(principal, id, userId, body.role),
    );
  }

  @Post(':id/transfer')
  @HttpCode(HttpStatus.OK)
  async transfer(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { id } = parseWithZod(CommunityIdParamSchema, rawParams);
    const body = parseWithZod(TransferCommunityRequestSchema, rawBody);
    return CommunityDetailSchema.parse(
      await this.communities.transferOwnership(principal, id, body.targetUserId),
    );
  }

  @Post(':id/dissolve')
  @HttpCode(HttpStatus.OK)
  async dissolve(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { id } = parseWithZod(CommunityIdParamSchema, rawParams);
    const body = parseWithZod(DissolveCommunityRequestSchema, rawBody);
    return this.communities.dissolve(principal, id, body.confirmation);
  }

  // ------------------------------------------------------------------ código y enlace

  @Get(':id/code')
  async code(@CurrentPrincipal() principal: AuthenticatedPrincipal, @Param() rawParams: unknown) {
    const { id } = parseWithZod(CommunityIdParamSchema, rawParams);
    return CommunityCodeResponseSchema.parse(await this.communities.getCode(principal, id));
  }

  @Post(':id/code/rotate')
  @HttpCode(HttpStatus.OK)
  async rotateCode(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
  ) {
    const { id } = parseWithZod(CommunityIdParamSchema, rawParams);
    return CommunityCodeResponseSchema.parse(await this.communities.rotateCode(principal, id));
  }

  @Post(':id/link')
  @HttpCode(HttpStatus.CREATED)
  async link(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { id } = parseWithZod(CommunityIdParamSchema, rawParams);
    const body = parseWithZod(CommunityLinkRequestSchema, rawBody ?? {});
    return CommunityLinkResponseSchema.parse(
      await this.communities.createLink(principal, id, body.ttlMinutes),
    );
  }

  // ------------------------------------------------------------------ tablón

  @Get(':id/bulletin')
  async bulletin(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Query() rawQuery: unknown,
  ) {
    const { id } = parseWithZod(CommunityIdParamSchema, rawParams);
    const query = parseWithZod(BulletinListQuerySchema, rawQuery);
    return BulletinListResponseSchema.parse(
      await this.communities.listBulletin(principal, id, query),
    );
  }

  @Post(':id/bulletin')
  @HttpCode(HttpStatus.CREATED)
  async publish(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { id } = parseWithZod(CommunityIdParamSchema, rawParams);
    const body = parseWithZod(CreateBulletinPostRequestSchema, rawBody);
    return this.communities.publish(principal, id, body);
  }

  @Delete(':id/bulletin/:postId')
  async hidePost(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { id, postId } = parseWithZod(PostParamSchema, rawParams);
    const raw = (rawBody ?? {}) as { reason?: unknown };
    const reason = typeof raw.reason === 'string' ? raw.reason.slice(0, 140) : 'Sin motivo';
    return this.communities.hidePost(principal, id, postId, reason);
  }

  // ------------------------------------------------------------------ salas

  @Get(':id/rooms')
  async rooms(@CurrentPrincipal() principal: AuthenticatedPrincipal, @Param() rawParams: unknown) {
    const { id } = parseWithZod(CommunityIdParamSchema, rawParams);
    return CommunityRoomListResponseSchema.parse(await this.communities.listRooms(principal, id));
  }

  @Post(':id/rooms')
  @HttpCode(HttpStatus.CREATED)
  async createRoom(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { id } = parseWithZod(CommunityIdParamSchema, rawParams);
    const body = parseWithZod(CreateCommunityRoomRequestSchema, rawBody);
    return await this.communities.createRoom(principal, id, body);
  }

  @Post(':id/rooms/:roomId/queue')
  @HttpCode(HttpStatus.OK)
  async joinQueue(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param() rawParams: unknown,
  ) {
    const { id, roomId } = parseWithZod(RoomParamSchema, rawParams);
    return JoinRoomQueueResponseSchema.parse(
      await this.communities.joinRoomQueue(principal, id, roomId),
    );
  }
}
