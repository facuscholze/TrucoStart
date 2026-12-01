import {
  Body,
  Controller,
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
  AdminCommunityAuditResponseSchema,
  AdminCommunityListQuerySchema,
  AdminCommunityListResponseSchema,
  AdminCommunityModerationRequestSchema,
  AdminCommunitySummarySchema,
} from '@truco/shared';
import { z } from 'zod';
import { parseWithZod } from '../../common/zod-validation.js';
import type { AdminPrincipal } from '../admin/admin-auth.service.js';
import { CurrentAdmin } from '../admin/guards/current-admin.decorator.js';
import { AdminAuthGuard, RequirePermission } from '../admin/guards/admin-auth.guard.js';
import { CommunitiesAdminService } from './communities-admin.service.js';

const IdParamSchema = z.object({ id: z.string().uuid() }).strict();
const PostParamSchema = z.object({ id: z.string().uuid(), postId: z.string().uuid() }).strict();

/**
 * Moderación de comunidades desde el panel (M11a).
 *
 * Todas las acciones exigen `communities:moderate`, un motivo explícito de al menos cinco
 * caracteres y quedan registradas dos veces: en la bitácora de la comunidad (lo que ve el
 * dueño) y en la auditoría del panel (lo que ve el staff). Ninguna acción borra datos.
 */
@Controller('admin/communities')
@UseGuards(AdminAuthGuard)
export class AdminCommunitiesController {
  constructor(
    @Inject(CommunitiesAdminService) private readonly communities: CommunitiesAdminService,
  ) {}

  @Get()
  @RequirePermission('communities:moderate')
  async list(@Query() rawQuery: unknown) {
    const query = parseWithZod(AdminCommunityListQuerySchema, rawQuery);
    return AdminCommunityListResponseSchema.parse(await this.communities.list(query));
  }

  @Get(':id/audit')
  @RequirePermission('communities:moderate')
  async audit(@Param() rawParams: unknown) {
    const { id } = parseWithZod(IdParamSchema, rawParams);
    return AdminCommunityAuditResponseSchema.parse(await this.communities.auditLog(id));
  }

  @Post(':id/suspend')
  @RequirePermission('communities:moderate')
  @HttpCode(HttpStatus.OK)
  async suspend(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { id } = parseWithZod(IdParamSchema, rawParams);
    const body = parseWithZod(AdminCommunityModerationRequestSchema, rawBody);
    return AdminCommunitySummarySchema.parse(
      await this.communities.suspend(admin, id, body.reason),
    );
  }

  @Post(':id/unsuspend')
  @RequirePermission('communities:moderate')
  @HttpCode(HttpStatus.OK)
  async unsuspend(@CurrentAdmin() admin: AdminPrincipal, @Param() rawParams: unknown) {
    const { id } = parseWithZod(IdParamSchema, rawParams);
    return AdminCommunitySummarySchema.parse(await this.communities.unsuspend(admin, id));
  }

  @Post(':id/dissolve')
  @RequirePermission('communities:moderate')
  @HttpCode(HttpStatus.OK)
  async dissolve(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { id } = parseWithZod(IdParamSchema, rawParams);
    const body = parseWithZod(AdminCommunityModerationRequestSchema, rawBody);
    return AdminCommunitySummarySchema.parse(
      await this.communities.dissolve(admin, id, body.reason),
    );
  }

  @Post(':id/bulletin/:postId/hide')
  @RequirePermission('communities:moderate')
  @HttpCode(HttpStatus.OK)
  async hidePost(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param() rawParams: unknown,
    @Body() rawBody: unknown,
  ) {
    const { id, postId } = parseWithZod(PostParamSchema, rawParams);
    const body = parseWithZod(AdminCommunityModerationRequestSchema, rawBody);
    return this.communities.hidePost(admin, id, postId, body.reason);
  }
}
