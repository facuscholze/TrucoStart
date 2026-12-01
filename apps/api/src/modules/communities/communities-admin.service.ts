import {
  type AdminCommunityListResponse,
  type AdminCommunitySummary,
  canTransitionCommunity,
} from '@truco/shared';
import { Inject, Injectable } from '@nestjs/common';
import { DomainApiException } from '../../common/api-exception.js';
import { generateUuidV7 } from '../../common/uuidv7.js';
import type { AdminPrincipal } from '../admin/admin-auth.service.js';
import { AuditRepository } from '../audit/audit.repository.js';
import { COMMUNITIES_RUNTIME_CONFIG, type CommunitiesRuntimeConfig } from './communities.config.js';
import { CommunitiesRepository, type CommunityRow } from './communities.repository.js';

/**
 * Moderación de comunidades por parte del staff (M11a).
 *
 * Es un camino **distinto** al de los dueños:
 *
 * - El staff no «participa» de la comunidad: no se agrega como miembro ni puede publicar.
 * - Suspender es reversible; disolver es definitivo. Ambas dejan rastro en el registro de
 *   auditoría de la comunidad **y** en el registro de auditoría del panel, con motivo.
 * - Ocultar una publicación no la borra: queda marcada, porque una moderación tiene que
 *   poder revisarse.
 *
 * Un contenido de usuario no se elimina sin dejar rastro en ninguna de las dos acciones.
 */
@Injectable()
export class CommunitiesAdminService {
  constructor(
    @Inject(CommunitiesRepository) private readonly repository: CommunitiesRepository,
    @Inject(COMMUNITIES_RUNTIME_CONFIG) private readonly config: CommunitiesRuntimeConfig,
    @Inject(AuditRepository) private readonly audit: AuditRepository,
  ) {}

  async list(query: {
    readonly status?: 'ACTIVE' | 'SUSPENDED' | 'DISSOLVED' | undefined;
    readonly search?: string | undefined;
    readonly limit?: number | undefined;
  }): Promise<AdminCommunityListResponse> {
    // Se usa la conexión de lectura del repositorio de comunidades: el panel no necesita un
    // camino de consulta paralelo, y así los filtros son los mismos que ve el jugador.
    const rows = await this.repository.listForAdmin({
      status: query.status,
      search: query.search,
      limit: query.limit ?? 50,
    });
    const items: AdminCommunitySummary[] = rows.map((row) => ({
      id: row.id,
      name: row.name,
      ownerId: row.ownerId,
      ownerNickname: row.ownerNickname,
      visibility: row.visibility,
      status: row.status,
      memberCount: row.memberCount,
      maxMembers: row.maxMembers,
      reportCount: row.reportCount,
      createdAt: row.createdAt.toISOString(),
      suspendedReason: row.suspendedReason,
    }));
    return { items, nextCursor: null };
  }

  async suspend(
    admin: AdminPrincipal,
    communityId: string,
    reason: string,
  ): Promise<AdminCommunitySummary> {
    const community = await this.requireCommunity(communityId);
    if (!canTransitionCommunity(community.status, 'SUSPENDED')) {
      throw new DomainApiException(
        409,
        'CONFLICT',
        community.status === 'DISSOLVED'
          ? 'Una comunidad disuelta no se puede suspender.'
          : 'La comunidad ya está suspendida.',
      );
    }
    const now = new Date(this.config.nowFn());
    await this.repository.transaction(async (tx) => {
      const locked = await this.repository.lockCommunity(tx, communityId);
      if (locked === null) throw new DomainApiException(404, 'NOT_FOUND', 'Comunidad inexistente.');
      await this.repository.updateCommunity(tx, communityId, {
        status: 'SUSPENDED',
        // `suspended_by` exige un uuid de usuario; el staff no está en `users`, así que se
        // deja nulo y el actor queda en el detalle de la auditoría (que sí acepta null).
        suspendedReason: reason,
        suspendedAt: now,
        updatedAt: now,
      });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: null,
        action: 'PLATFORM_SUSPENDED',
        detail: { reason, adminUserId: admin.userId },
        now,
      });
    });
    await this.recordPanelAudit(admin, communityId, 'community.suspend', { reason });
    return this.one(communityId);
  }

  async unsuspend(admin: AdminPrincipal, communityId: string): Promise<AdminCommunitySummary> {
    const community = await this.requireCommunity(communityId);
    if (!canTransitionCommunity(community.status, 'ACTIVE')) {
      throw new DomainApiException(409, 'CONFLICT', 'La comunidad no está suspendida.');
    }
    const now = new Date(this.config.nowFn());
    await this.repository.transaction(async (tx) => {
      await this.repository.updateCommunity(tx, communityId, {
        status: 'ACTIVE',
        suspendedReason: null,
        suspendedAt: null,
        suspendedBy: null,
        updatedAt: now,
      });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: null,
        action: 'PLATFORM_REACTIVATED',
        detail: { adminUserId: admin.userId },
        now,
      });
    });
    await this.recordPanelAudit(admin, communityId, 'community.unsuspend', {});
    return this.one(communityId);
  }

  async dissolve(
    admin: AdminPrincipal,
    communityId: string,
    reason: string,
  ): Promise<AdminCommunitySummary> {
    const community = await this.requireCommunity(communityId);
    if (!canTransitionCommunity(community.status, 'DISSOLVED')) {
      throw new DomainApiException(409, 'CONFLICT', 'La comunidad ya está disuelta.');
    }
    const now = new Date(this.config.nowFn());
    await this.repository.transaction(async (tx) => {
      await this.repository.updateCommunity(tx, communityId, {
        status: 'DISSOLVED',
        dissolvedAt: now,
        joinCode: null,
        updatedAt: now,
      });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: null,
        action: 'PLATFORM_DISSOLVED',
        detail: { reason, adminUserId: admin.userId },
        now,
      });
    });
    await this.recordPanelAudit(admin, communityId, 'community.dissolve', { reason });
    return this.one(communityId);
  }

  async hidePost(
    admin: AdminPrincipal,
    communityId: string,
    postId: string,
    reason: string,
  ): Promise<{ hidden: boolean }> {
    const post = await this.repository.findBulletinPost(postId);
    if (post === null || post.communityId !== communityId) {
      throw new DomainApiException(404, 'NOT_FOUND', 'Anuncio inexistente en esta comunidad.');
    }
    const now = new Date(this.config.nowFn());
    await this.repository.transaction(async (tx) => {
      await this.repository.hideBulletinPostTx(tx, postId, {
        // `hidden_by` referencia a `users`; el staff no está ahí: se deja nulo y el motivo
        // guarda la trazabilidad del panel.
        hiddenBy: null,
        reason,
        now,
      });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: null,
        action: 'PLATFORM_HID_BULLETIN_POST',
        detail: { postId, reason, adminUserId: admin.userId },
        now,
      });
    });
    await this.recordPanelAudit(admin, communityId, 'community.hide_post', { postId, reason });
    return { hidden: true };
  }

  async auditLog(communityId: string): Promise<{ items: Record<string, unknown>[] }> {
    await this.requireCommunity(communityId);
    const rows = await this.repository.listAudit(communityId, 100);
    return {
      items: rows.map((row) => ({
        id: row.id,
        action: row.action,
        actorId: row.actorId,
        targetUserId: row.targetUserId,
        detail: row.detail,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  // ------------------------------------------------------------------ auxiliares

  private async requireCommunity(communityId: string): Promise<CommunityRow> {
    const community = await this.repository.findById(communityId);
    if (community === null) {
      throw new DomainApiException(404, 'NOT_FOUND', 'Comunidad inexistente.');
    }
    return community;
  }

  private async one(communityId: string): Promise<AdminCommunitySummary> {
    const rows = await this.repository.listForAdmin({ limit: 1, ids: [communityId] });
    const row = rows[0];
    if (row === undefined) {
      throw new DomainApiException(404, 'NOT_FOUND', 'Comunidad inexistente.');
    }
    return {
      id: row.id,
      name: row.name,
      ownerId: row.ownerId,
      ownerNickname: row.ownerNickname,
      visibility: row.visibility,
      status: row.status,
      memberCount: row.memberCount,
      maxMembers: row.maxMembers,
      reportCount: row.reportCount,
      createdAt: row.createdAt.toISOString(),
      suspendedReason: row.suspendedReason,
    };
  }

  /**
   * Registro del panel: deja constancia de quién del staff hizo qué.
   *
   * `audit_logs.actor_id` tiene clave foránea contra `users`, así que se usa el **usuario**
   * del administrador (`admin.userId`), no el identificador de la fila de administrador: ese
   * último no existe en `users` y la base rechaza el insert (defecto detectado por estos
   * tests). El id de la sesión administrativa se guarda aparte, en `adminSessionId`.
   */
  private async recordPanelAudit(
    admin: AdminPrincipal,
    communityId: string,
    action: string,
    detail: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.record({
      actorId: admin.userId,
      adminSessionId: admin.sessionId,
      action,
      entity: 'community',
      entityId: communityId,
      reason: typeof detail['reason'] === 'string' ? detail['reason'] : undefined,
      afterState: detail,
      now: new Date(this.config.nowFn()),
    });
  }
}
