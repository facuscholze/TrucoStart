import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  type BulletinPost,
  type CommunityCodeResponse,
  type CommunityDetail,
  type CommunityLinkResponse,
  type CommunityMember,
  type CommunityMemberListResponse,
  type CommunityPermission,
  type CommunityRoom,
  type CommunityRoomListResponse,
  type CommunityStandingsResponse,
  type CommunitySummary,
  type CreateBulletinPostRequest,
  type CreateCommunityRequest,
  type CreateCommunityRoomRequest,
  type JoinCommunityRequest,
  type JoinCommunityResponse,
  type JoinRoomQueueResponse,
  type ModerateCommunityMemberRequest,
  type UpdateCommunityRequest,
  canCommunity,
  canTransitionCommunity,
  communityStandingPoints,
  outranksCommunityRole,
  occupiesCommunitySlot,
} from '@truco/shared';
import { Inject, Injectable } from '@nestjs/common';
import { DomainApiException } from '../../common/api-exception.js';
import {
  RATE_LIMIT_STORE,
  type RateLimitStore,
} from '../../common/rate-limit/rate-limit-store.interface.js';
import { generateUuidV7 } from '../../common/uuidv7.js';
import type { RequestClientMeta } from '../auth/auth.config.js';
import type { AuthenticatedPrincipal } from '../auth/guards/session-auth.guard.js';
import { LobbyRealtimeGateway } from '../lobby/lobby-realtime.gateway.js';
import { COMMUNITIES_RUNTIME_CONFIG, type CommunitiesRuntimeConfig } from './communities.config.js';
import {
  CommunitiesRepository,
  type CommunityMemberRow,
  type CommunityRow,
} from './communities.repository.js';
import {
  checkBulletinBody,
  checkBulletinEventTitle,
  checkCommunityDescription,
  checkDisplayName,
} from './community-content-policy.js';

/**
 * Comunidades (M11a).
 *
 * Decisiones visibles en el código:
 *
 * - **La autorización se evalúa acá, no en el cliente.** `assertPermission` lee el rol
 *   desde la base en cada mutación y lo compara con la matriz compartida
 *   (`communityPermissionsFor`). Un `MEMBER` que fabrica la petición recibe 403 igual.
 * - **El cupo se resuelve con cerrojo de fila.** `lockSlotTx` bloquea la comunidad y
 *   verifica el cupo antes del `INSERT`; el trigger de la base es el que suma el lugar. No
 *   hay ventana entre contar y escribir, y el contador no se puede inflar.
 * - **La solicitud pendiente y la membresía son la misma fila.** El único
 *   `(community, user)` impide la doble aprobación: la segunda aprobación actualiza una
 *   fila que ya está `ACTIVE` y no suma un lugar.
 * - **Cambiar de rol exige más autoridad.** Nadie promueve a alguien de su misma
 *   jerarquía; el dueño no se autoexpulsa y siempre queda un dueño.
 * - **Una comunidad no se paga.** No hay ninguna ruta con precio ni cuota (regla 13).
 */
@Injectable()
export class CommunitiesService {
  constructor(
    @Inject(CommunitiesRepository) private readonly repository: CommunitiesRepository,
    @Inject(COMMUNITIES_RUNTIME_CONFIG) private readonly config: CommunitiesRuntimeConfig,
    @Inject(RATE_LIMIT_STORE) private readonly rateLimitStore: RateLimitStore,
    @Inject(LobbyRealtimeGateway) private readonly realtime: LobbyRealtimeGateway,
  ) {}

  // ------------------------------------------------------------------ lectura

  async list(
    principal: AuthenticatedPrincipal,
    query: {
      readonly scope: 'discover' | 'mine' | 'pending';
      readonly limit?: number | undefined;
      readonly cursor?: string | undefined;
      readonly search?: string | undefined;
    },
  ): Promise<{ items: CommunitySummary[]; nextCursor: string | null }> {
    const limit = query.limit ?? 20;
    let rows: CommunityRow[] = [];

    if (query.scope === 'discover') {
      rows = await this.repository.listDiscoverable({
        limit,
        cursor: query.cursor,
        search: query.search,
        viewerId: principal.userId,
      });
    } else if (query.scope === 'mine') {
      rows = await this.repository.listMine(principal.userId, limit);
    } else {
      rows = await this.repository.listWithPendingRequests(principal.userId, limit);
    }

    const items = await Promise.all(
      rows.slice(0, limit).map((row) => this.toSummary(row, principal.userId)),
    );
    const nextCursor = rows.length > limit ? (rows[limit - 1]?.id ?? null) : null;
    return { items, nextCursor };
  }

  async detail(principal: AuthenticatedPrincipal, communityId: string): Promise<CommunityDetail> {
    const community = await this.requireCommunity(communityId);
    const member = await this.repository.findMember(communityId, principal.userId);
    this.assertCanView(community, member);
    const summary = await this.toSummary(community, principal.userId);
    const [roomCount, bulletinCount, ownedCount] = await Promise.all([
      this.repository
        .listRooms(communityId)
        .then((rooms) => rooms.filter((r) => r.status === 'OPEN').length),
      this.repository.countBulletinPosts(communityId),
      this.repository.countOwned(principal.userId),
    ]);
    return {
      ...summary,
      suspendedReason:
        member !== null && member.status === 'ACTIVE' && member.role !== 'MEMBER'
          ? community.suspendedReason
          : null,
      ownedCount,
      ownedLimit: this.config.maxOwnedPerAccount,
      roomCount,
      bulletinPostCount: bulletinCount,
    };
  }

  async listMembers(
    principal: AuthenticatedPrincipal,
    communityId: string,
    query: { readonly limit?: number | undefined; readonly status?: string | undefined },
  ): Promise<CommunityMemberListResponse> {
    const community = await this.requireCommunity(communityId);
    const member = await this.repository.findMember(communityId, principal.userId);
    this.assertCanView(community, member);

    // El padrón completo (incluidas solicitudes pendientes y expulsados) es información de
    // gestión: sólo dueño y moderadores. Un miembro ve la lista de activos y nada más.
    const canModerate = canCommunity(member?.role ?? null, 'community:moderate_members');
    const status = query.status;
    if (status !== undefined && status !== 'ACTIVE' && !canModerate) {
      throw new DomainApiException(
        403,
        'FORBIDDEN',
        'Sólo la moderación de la comunidad ve ese listado.',
      );
    }
    if (!canModerate && status !== undefined && status !== 'ACTIVE') {
      throw new DomainApiException(
        403,
        'FORBIDDEN',
        'Sólo la moderación de la comunidad ve ese listado.',
      );
    }

    const rows = await this.repository.listMembers({
      communityId,
      limit: query.limit ?? 50,
      status: (status ?? 'ACTIVE') as never,
    });
    const items: CommunityMember[] = rows.map((row) => ({
      userId: row.userId,
      nickname: row.nickname,
      role: row.role,
      status: row.status,
      joinedAt: row.joinedAt.toISOString(),
    }));
    return { items, nextCursor: null };
  }

  // ------------------------------------------------------------------ crear

  async create(
    principal: AuthenticatedPrincipal,
    body: CreateCommunityRequest,
    meta: RequestClientMeta,
  ): Promise<CommunityDetail> {
    this.assertAccountCanUseSocialFeatures(principal);
    await this.consumeLimit(
      `communities:create:account:${principal.userId}`,
      this.config.createPerAccountMax,
    );
    await this.consumeLimit(`communities:create:ip:${meta.ip}`, this.config.createPerIpMax);

    const owned = await this.repository.countOwned(principal.userId);
    if (owned >= this.config.maxOwnedPerAccount) {
      throw new DomainApiException(
        409,
        'CONFLICT',
        `Podés tener hasta ${this.config.maxOwnedPerAccount} comunidades activas a la vez.`,
      );
    }

    const nameCheck = checkDisplayName(body.name, this.config.extraBlockedTerms);
    this.assertContentOk(nameCheck);
    const descriptionCheck = checkCommunityDescription(
      body.description,
      this.config.extraBlockedTerms,
    );
    this.assertContentOk(descriptionCheck);

    if (await this.repository.existsActiveName(body.name)) {
      throw new DomainApiException(409, 'CONFLICT', 'Ya existe una comunidad con ese nombre.');
    }

    const communityId = generateUuidV7();
    const now = new Date(this.config.nowFn());
    const joinCode = body.visibility === 'PRIVATE' ? await this.generateJoinCode() : null;

    await this.repository.transaction(async (tx) => {
      await this.repository.insertCommunity(tx, {
        id: communityId,
        ownerMemberId: generateUuidV7(),
        name: body.name.trim(),
        description: body.description.trim(),
        tag: body.tag ?? null,
        visibility: body.visibility,
        ownerId: principal.userId,
        joinCode,
        maxMembers: Math.min(this.config.defaultMaxMembers, this.config.hardMaxMembers),
        now,
      });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: principal.userId,
        action: 'COMMUNITY_CREATED',
        now,
      });
    });

    return this.detail(principal, communityId);
  }

  async update(
    principal: AuthenticatedPrincipal,
    communityId: string,
    body: UpdateCommunityRequest,
  ): Promise<CommunityDetail> {
    const community = await this.requireCommunity(communityId);
    await this.assertPermission(community, principal, 'community:edit');
    this.assertCommunityOperational(community);

    const patch: Record<string, unknown> = { updatedAt: new Date(this.config.nowFn()) };
    if (body.name !== undefined) {
      this.assertContentOk(checkDisplayName(body.name, this.config.extraBlockedTerms));
      if (await this.repository.existsActiveName(body.name, communityId)) {
        throw new DomainApiException(409, 'CONFLICT', 'Ya existe una comunidad con ese nombre.');
      }
      patch['name'] = body.name.trim();
    }
    if (body.description !== undefined) {
      this.assertContentOk(
        checkCommunityDescription(body.description, this.config.extraBlockedTerms),
      );
      patch['description'] = body.description.trim();
    }
    if (body.tag !== undefined) patch['tag'] = body.tag;
    if (body.visibility !== undefined) {
      // Pasar a privada sin código dejaría la comunidad sin forma de entrar salvo solicitud:
      // se genera uno en el acto para que el dueño lo tenga.
      if (body.visibility === 'PRIVATE' && community.joinCode === null) {
        patch['joinCode'] = await this.generateJoinCode();
        patch['joinCodeRotatedAt'] = new Date(this.config.nowFn());
      }
      patch['visibility'] = body.visibility;
    }

    const now = new Date(this.config.nowFn());
    await this.repository.transaction(async (tx) => {
      const locked = await this.repository.lockCommunity(tx, communityId);
      if (locked === null) throw new DomainApiException(404, 'NOT_FOUND', 'Comunidad inexistente.');
      await this.repository.updateCommunity(tx, communityId, patch as never);
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: principal.userId,
        action: 'COMMUNITY_UPDATED',
        detail: { fields: Object.keys(body) },
        now,
      });
    });

    return this.detail(principal, communityId);
  }

  // ------------------------------------------------------------------ unirse

  async join(
    principal: AuthenticatedPrincipal,
    communityId: string,
    body: JoinCommunityRequest,
    meta: RequestClientMeta,
  ): Promise<JoinCommunityResponse> {
    this.assertAccountCanUseSocialFeatures(principal);
    const community = await this.requireCommunity(communityId);
    this.assertCommunityOperational(community);

    const limitKey =
      body.method === 'code'
        ? `communities:join-code:account:${principal.userId}`
        : `communities:join:account:${principal.userId}`;
    const limitMax =
      body.method === 'code' ? this.config.joinByCodePerAccountMax : this.config.joinPerAccountMax;
    await this.consumeLimit(limitKey, limitMax);
    await this.consumeLimit(`communities:join:ip:${meta.ip}`, this.config.joinPerAccountMax * 2);

    // Verificación del método ANTES de tocar la membresía: un código inválido no debe
    // consumir cupo ni crear una solicitud.
    if (body.method === 'code') {
      this.assertJoinCode(community, body.code);
    } else if (body.method === 'link') {
      this.assertSignedLink(communityId, body);
    } else if (body.method === 'public') {
      // Entrar «sin más» sólo vale en una comunidad pública. En una privada el jugador
      // tiene que pedirlo con `request`: no se convierte una entrada en una solicitud sin
      // que lo sepa, porque cambiaría lo que ve en pantalla.
      if (community.visibility !== 'PUBLIC') {
        throw new DomainApiException(
          403,
          'FORBIDDEN',
          'Esta comunidad es privada: necesitás el código, un enlace de invitación o pedir ingreso.',
        );
      }
    } else if (body.method === 'request') {
      if (community.visibility !== 'PRIVATE') {
        throw new DomainApiException(
          409,
          'CONFLICT',
          'Esta comunidad es pública: podés unirte directamente.',
        );
      }
    }

    const existing = await this.repository.findMember(communityId, principal.userId);
    if (existing !== null && occupiesCommunitySlot(existing.status)) {
      return {
        communityId,
        status: existing.status,
        alreadyMember: existing.status === 'ACTIVE',
      };
    }
    // Si lo expulsaron antes, no vuelve a entrar solo: tiene que pedirlo y que lo aprueben.
    if (existing !== null && existing.status === 'REMOVED') {
      throw new DomainApiException(
        403,
        'FORBIDDEN',
        'Fuiste expulsado de esta comunidad: sólo un moderador puede readmitirte.',
      );
    }

    // A esta altura `public` sólo llegó si la comunidad es pública; `code` y `link` entran
    // directo (el código y la firma son la autorización); `request` siempre espera.
    const needsApproval = body.method === 'request';
    const status = needsApproval ? 'PENDING' : 'ACTIVE';
    const now = new Date(this.config.nowFn());

    const result = await this.repository.transaction(async (tx) => {
      // El tope de membresías por cuenta se cuenta **dentro** de la transacción y antes del
      // cerrojo: así no se pide una segunda conexión con la fila de la comunidad bloqueada.
      const memberships = await this.repository.countMemberships(
        principal.userId,
        ['ACTIVE', 'PENDING'],
        tx,
      );
      if (memberships >= this.config.maxMembershipsPerAccount) {
        throw new DomainApiException(
          409,
          'CONFLICT',
          `Podés participar en hasta ${this.config.maxMembershipsPerAccount} comunidades.`,
        );
      }

      // Cerrojo de fila + verificación de cupo en un solo paso: el `INSERT` que sigue es el
      // que ocupa el lugar (lo contabiliza el trigger). Si el cupo está lleno, no se escribe
      // nada y el contador queda intacto.
      const slot = await this.repository.lockSlotTx(tx, communityId);
      if (slot.ok === false) {
        throw new DomainApiException(
          409,
          'ROOM_FULL',
          'La comunidad llegó a su cupo máximo de miembros.',
          { maxMembers: slot.maxMembers, memberCount: slot.memberCount },
        );
      }
      await this.repository.upsertMemberTx(tx, {
        id: generateUuidV7(),
        communityId,
        userId: principal.userId,
        role: 'MEMBER',
        status,
        now,
        requestMessage: body.method === 'request' ? (body.message ?? null) : null,
      });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: principal.userId,
        action: status === 'ACTIVE' ? 'MEMBER_JOINED' : 'MEMBERSHIP_REQUESTED',
        targetUserId: principal.userId,
        detail: { method: body.method },
        now,
      });
      return status;
    });

    return { communityId, status: result, alreadyMember: false };
  }

  async leave(principal: AuthenticatedPrincipal, communityId: string): Promise<{ left: boolean }> {
    await this.requireCommunity(communityId);
    const member = await this.repository.findMember(communityId, principal.userId);
    if (member === null || !occupiesCommunitySlot(member.status)) {
      throw new DomainApiException(404, 'NOT_FOUND', 'No participás de esta comunidad.');
    }
    if (member.role === 'OWNER') {
      throw new DomainApiException(
        409,
        'CONFLICT',
        'El dueño no puede salir: transferí la propiedad o disolvé la comunidad.',
      );
    }
    const now = new Date(this.config.nowFn());
    await this.repository.transaction(async (tx) => {
      const locked = await this.repository.lockCommunity(tx, communityId);
      if (locked === null) throw new DomainApiException(404, 'NOT_FOUND', 'Comunidad inexistente.');
      // Cancelar una solicitud pendiente libera su lugar igual que una salida.
      await this.repository.updateMemberTx(tx, member.id, {
        status: 'LEFT',
        updatedAt: now,
      });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: principal.userId,
        action: member.status === 'PENDING' ? 'MEMBERSHIP_WITHDRAWN' : 'MEMBER_LEFT',
        targetUserId: principal.userId,
        now,
      });
    });
    return { left: true };
  }

  // ------------------------------------------------------------------ moderación interna

  async moderateMembership(
    principal: AuthenticatedPrincipal,
    communityId: string,
    targetUserId: string,
    body: ModerateCommunityMemberRequest,
  ): Promise<CommunityMember> {
    const community = await this.requireCommunity(communityId);
    const actor = await this.assertPermission(community, principal, 'community:moderate_members');
    this.assertCommunityOperational(community);

    const target = await this.repository.findMember(communityId, targetUserId);
    if (target === null)
      throw new DomainApiException(404, 'NOT_FOUND', 'Esa cuenta no está en la comunidad.');
    if (
      target.role === 'OWNER' ||
      (target.role === 'MODERATOR' && !outranksCommunityRole(actor.role, target.role))
    ) {
      throw new DomainApiException(
        403,
        'FORBIDDEN',
        'No podés moderar a alguien de tu misma jerarquía o superior.',
      );
    }
    if (target.status !== 'PENDING') {
      throw new DomainApiException(
        409,
        'CONFLICT',
        target.status === 'ACTIVE'
          ? 'Esa persona ya es miembro: no hay solicitud que resolver.'
          : 'Sólo se aprueban o rechazan solicitudes pendientes.',
      );
    }
    if (body.decision === 'REJECT' && (body.reason ?? '').trim().length === 0) {
      throw new DomainApiException(
        400,
        'VALIDATION_ERROR',
        'Rechazar una solicitud requiere un motivo.',
      );
    }

    const now = new Date(this.config.nowFn());
    const newStatus = body.decision === 'APPROVE' ? 'ACTIVE' : 'REJECTED';

    const applied = await this.repository.transaction(async (tx) => {
      const locked = await this.repository.lockCommunity(tx, communityId);
      if (locked === null) throw new DomainApiException(404, 'NOT_FOUND', 'Comunidad inexistente.');
      // Se vuelve a leer bajo el cerrojo: si otro moderador ya la resolvió, no se aplica dos veces.
      const fresh = await this.repository.findMember(communityId, targetUserId, tx);
      if (fresh === null || fresh.status !== 'PENDING') return false;

      await this.repository.updateMemberTx(tx, fresh.id, {
        status: newStatus,
        decisionReason: body.reason ?? null,
        decidedBy: principal.userId,
        decidedAt: now,
        updatedAt: now,
      });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: principal.userId,
        action: body.decision === 'APPROVE' ? 'MEMBERSHIP_APPROVED' : 'MEMBERSHIP_REJECTED',
        targetUserId,
        detail: body.reason === undefined ? null : { reason: body.reason },
        now,
      });
      return true;
    });

    if (!applied) {
      throw new DomainApiException(409, 'CONFLICT', 'Esa solicitud ya había sido resuelta.');
    }

    await this.notify(targetUserId, {
      type:
        body.decision === 'APPROVE' ? 'COMMUNITY_REQUEST_APPROVED' : 'COMMUNITY_REQUEST_REJECTED',
      referenceId: communityId,
      payload: { communityId, communityName: community.name, reason: body.reason ?? null },
    });

    const refreshed = await this.repository.findMember(communityId, targetUserId);
    return this.toMember(refreshed!, targetUserId);
  }

  async removeMember(
    principal: AuthenticatedPrincipal,
    communityId: string,
    targetUserId: string,
    reason: string | undefined,
  ): Promise<{ removed: boolean }> {
    const community = await this.requireCommunity(communityId);
    const actor = await this.assertPermission(community, principal, 'community:moderate_members');
    this.assertCommunityOperational(community);

    if (targetUserId === principal.userId) {
      throw new DomainApiException(409, 'CONFLICT', 'Para irte, usá «Salir de la comunidad».');
    }
    const target = await this.repository.findMember(communityId, targetUserId);
    if (target === null || !occupiesCommunitySlot(target.status)) {
      throw new DomainApiException(404, 'NOT_FOUND', 'Esa cuenta no es miembro activo.');
    }
    if (!outranksCommunityRole(actor.role, target.role)) {
      throw new DomainApiException(
        403,
        'FORBIDDEN',
        'No podés expulsar a alguien de tu misma jerarquía o superior.',
      );
    }

    const now = new Date(this.config.nowFn());
    await this.repository.transaction(async (tx) => {
      await this.repository.updateMemberTx(tx, target.id, {
        // Expulsar una solicitud pendiente la rechaza; expulsar un miembro lo marca REMOVED
        // (y no puede volver a entrar solo: tiene que ser readmitido).
        status: target.status === 'PENDING' ? 'REJECTED' : 'REMOVED',
        decisionReason: reason ?? null,
        decidedBy: principal.userId,
        decidedAt: now,
        updatedAt: now,
      });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: principal.userId,
        action: 'MEMBER_REMOVED',
        targetUserId,
        detail: reason === undefined ? null : { reason },
        now,
      });
    });
    return { removed: true };
  }

  async changeRole(
    principal: AuthenticatedPrincipal,
    communityId: string,
    targetUserId: string,
    role: 'MODERATOR' | 'MEMBER',
  ): Promise<CommunityMember> {
    const community = await this.requireCommunity(communityId);
    const actor = await this.assertPermission(community, principal, 'community:manage_roles');
    this.assertCommunityOperational(community);

    if (targetUserId === principal.userId) {
      throw new DomainApiException(409, 'CONFLICT', 'No podés cambiarte el rol a vos mismo.');
    }
    const target = await this.repository.findMember(communityId, targetUserId);
    if (target === null || target.status !== 'ACTIVE') {
      throw new DomainApiException(404, 'NOT_FOUND', 'Esa cuenta no es miembro activo.');
    }
    if (!outranksCommunityRole(actor.role, target.role)) {
      throw new DomainApiException(
        403,
        'FORBIDDEN',
        'No podés cambiar el rol de alguien de tu misma jerarquía o superior.',
      );
    }

    const now = new Date(this.config.nowFn());
    await this.repository.transaction(async (tx) => {
      await this.repository.updateMemberTx(tx, target.id, { role, updatedAt: now });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: principal.userId,
        action: 'MEMBER_ROLE_CHANGED',
        targetUserId,
        detail: { from: target.role, to: role },
        now,
      });
    });

    await this.notify(targetUserId, {
      type: 'COMMUNITY_ROLE_CHANGED',
      referenceId: communityId,
      payload: { communityId, communityName: community.name, role },
    });

    return this.toMember({ ...target, role }, targetUserId);
  }

  async transferOwnership(
    principal: AuthenticatedPrincipal,
    communityId: string,
    targetUserId: string,
  ): Promise<CommunityDetail> {
    const community = await this.requireCommunity(communityId);
    await this.assertPermission(community, principal, 'community:transfer');
    this.assertCommunityOperational(community);
    if (targetUserId === principal.userId) {
      throw new DomainApiException(409, 'CONFLICT', 'Ya sos el dueño de esta comunidad.');
    }
    const target = await this.repository.findMember(communityId, targetUserId);
    if (target === null || target.status !== 'ACTIVE') {
      throw new DomainApiException(
        404,
        'NOT_FOUND',
        'Sólo un miembro activo puede recibir la comunidad.',
      );
    }

    const now = new Date(this.config.nowFn());
    await this.repository.transaction(async (tx) => {
      const locked = await this.repository.lockCommunity(tx, communityId);
      if (locked === null) throw new DomainApiException(404, 'NOT_FOUND', 'Comunidad inexistente.');
      const current = await this.repository.findMember(communityId, principal.userId, tx);
      if (current === null) {
        throw new DomainApiException(403, 'FORBIDDEN', 'Ya no sos miembro de esta comunidad.');
      }
      // Primero se baja al dueño actual: el único parcial "un OWNER por comunidad" exige
      // que no haya dos al mismo tiempo.
      await this.repository.updateMemberTx(tx, current.id, { role: 'MODERATOR', updatedAt: now });
      await this.repository.updateMemberTx(tx, target.id, { role: 'OWNER', updatedAt: now });
      await this.repository.updateCommunity(tx, communityId, {
        ownerId: targetUserId,
        updatedAt: now,
      });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: principal.userId,
        action: 'OWNERSHIP_TRANSFERRED',
        targetUserId,
        now,
      });
    });

    return this.detail(principal, communityId);
  }

  async dissolve(
    principal: AuthenticatedPrincipal,
    communityId: string,
    confirmation: string,
  ): Promise<{ dissolved: boolean }> {
    if (confirmation !== 'DISOLVER') {
      throw new DomainApiException(400, 'VALIDATION_ERROR', 'Confirmación inválida.');
    }
    const community = await this.requireCommunity(communityId);
    await this.assertPermission(community, principal, 'community:dissolve');
    if (!canTransitionCommunity(community.status, 'DISSOLVED')) {
      throw new DomainApiException(409, 'CONFLICT', 'Esta comunidad ya está disuelta.');
    }

    const now = new Date(this.config.nowFn());
    const members = await this.repository.listActiveMemberIds(communityId);
    await this.repository.transaction(async (tx) => {
      const locked = await this.repository.lockCommunity(tx, communityId);
      if (locked === null) throw new DomainApiException(404, 'NOT_FOUND', 'Comunidad inexistente.');
      await this.repository.updateCommunity(tx, communityId, {
        status: 'DISSOLVED',
        dissolvedAt: now,
        // El código se invalida para que un enlace viejo no intente entrar a una comunidad
        // que ya no existe.
        joinCode: null,
        updatedAt: now,
      });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: principal.userId,
        action: 'COMMUNITY_DISSOLVED',
        detail: { members: members.length },
        now,
      });
    });
    return { dissolved: true };
  }

  // ------------------------------------------------------------------ código y enlace

  async rotateCode(
    principal: AuthenticatedPrincipal,
    communityId: string,
  ): Promise<CommunityCodeResponse> {
    const community = await this.requireCommunity(communityId);
    await this.assertPermission(community, principal, 'community:edit');
    const now = new Date(this.config.nowFn());
    const code = await this.generateJoinCode();
    await this.repository.transaction(async (tx) => {
      await this.repository.updateCommunity(tx, communityId, {
        joinCode: code,
        joinCodeRotatedAt: now,
        updatedAt: now,
      });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: principal.userId,
        action: 'JOIN_CODE_ROTATED',
        now,
      });
    });
    return { code, rotatedAt: now.toISOString() };
  }

  async getCode(
    principal: AuthenticatedPrincipal,
    communityId: string,
  ): Promise<CommunityCodeResponse> {
    const community = await this.requireCommunity(communityId);
    await this.assertPermission(community, principal, 'community:edit');
    if (community.joinCode === null) {
      // Sin código no hay enlace que compartir: se genera uno al pedirlo.
      return this.rotateCode(principal, communityId);
    }
    return {
      code: community.joinCode,
      rotatedAt: (community.joinCodeRotatedAt ?? community.createdAt).toISOString(),
    };
  }

  /**
   * Enlace firmado de entrada, con vencimiento.
   *
   * HMAC-SHA256 sobre `communityId|exp|linkId` con el secreto de sesión: sin estado en base
   * y sin posibilidad de adivinar. El `linkId` permite revocar un enlace mirando logs sin
   * invalidar los demás.
   */
  async createLink(
    principal: AuthenticatedPrincipal,
    communityId: string,
    ttlMinutes: number,
  ): Promise<CommunityLinkResponse> {
    const community = await this.requireCommunity(communityId);
    await this.assertPermission(community, principal, 'community:edit');
    this.assertCommunityOperational(community);

    const bounded = Math.min(Math.max(ttlMinutes, 1), this.config.linkMaxTtlMinutes);
    const exp = this.config.nowFn() + bounded * 60_000;
    const linkId = randomUUID();
    const sig = this.signLink({ communityId, exp, linkId });
    const params = new URLSearchParams({ expires: String(exp), link: linkId, sig });
    return {
      path: `/comunidades/${communityId}?${params.toString()}`,
      expiresAt: new Date(exp).toISOString(),
    };
  }

  // ------------------------------------------------------------------ tablón

  async listBulletin(
    principal: AuthenticatedPrincipal,
    communityId: string,
    query: {
      readonly limit?: number | undefined;
      readonly cursor?: string | undefined;
      readonly includeHidden?: boolean | undefined;
    },
  ): Promise<{ items: BulletinPost[]; nextCursor: string | null }> {
    const community = await this.requireCommunity(communityId);
    const member = await this.repository.findMember(communityId, principal.userId);
    this.assertCanView(community, member);
    const canModerate = canCommunity(member?.role ?? null, 'community:publish');

    const rows = await this.repository.listBulletin({
      communityId,
      limit: query.limit ?? 20,
      cursor: query.cursor,
      // Ocultar por moderación es visible sólo para quien puede moderar el contenido.
      includeHidden: Boolean(query.includeHidden) && canModerate,
    });
    const limit = query.limit ?? 20;
    const items: BulletinPost[] = rows.slice(0, limit).map((row) => ({
      id: row.id,
      communityId: row.communityId,
      kind: row.kind,
      body: row.body,
      eventTitle: row.eventTitle,
      eventStartsAt: row.eventStartsAt?.toISOString() ?? null,
      authorUserId: row.authorId,
      authorNickname: row.authorNickname,
      hidden: row.hidden,
      createdAt: row.createdAt.toISOString(),
    }));
    return { items, nextCursor: rows.length > limit ? (rows[limit - 1]?.id ?? null) : null };
  }

  async publish(
    principal: AuthenticatedPrincipal,
    communityId: string,
    body: CreateBulletinPostRequest,
  ): Promise<BulletinPost> {
    const community = await this.requireCommunity(communityId);
    const actor = await this.assertPermission(community, principal, 'community:publish');
    this.assertCommunityOperational(community);
    void actor;

    await this.consumeLimit(
      `communities:publish:account:${principal.userId}`,
      this.config.bulletinPublishPerAccountMax,
    );

    this.assertContentOk(checkBulletinBody(body.body, this.config.extraBlockedTerms));
    if (body.kind === 'EVENT' && body.eventTitle !== undefined) {
      this.assertContentOk(checkBulletinEventTitle(body.eventTitle, this.config.extraBlockedTerms));
    }

    const now = new Date(this.config.nowFn());
    let eventStartsAt: Date | null = null;
    if (body.kind === 'EVENT' && body.eventStartsAt !== undefined) {
      eventStartsAt = new Date(body.eventStartsAt);
      if (eventStartsAt.getTime() <= now.getTime()) {
        throw new DomainApiException(400, 'VALIDATION_ERROR', 'Un evento se programa a futuro.');
      }
    }

    const id = generateUuidV7();
    await this.repository.transaction(async (tx) => {
      await this.repository.insertBulletinPostTx(tx, {
        id,
        communityId,
        authorId: principal.userId,
        kind: body.kind,
        body: body.body.trim(),
        eventTitle: body.kind === 'EVENT' ? (body.eventTitle ?? null) : null,
        eventStartsAt,
        now,
      });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: principal.userId,
        action: 'BULLETIN_PUBLISHED',
        detail: { kind: body.kind, postId: id },
        now,
      });
    });

    return {
      id,
      communityId,
      kind: body.kind,
      body: body.body.trim(),
      eventTitle: body.kind === 'EVENT' ? (body.eventTitle ?? null) : null,
      eventStartsAt: eventStartsAt?.toISOString() ?? null,
      authorUserId: principal.userId,
      authorNickname: principal.nickname,
      hidden: false,
      createdAt: now.toISOString(),
    };
  }

  /** Ocultar un anuncio: lo puede hacer la moderación interna o la plataforma. */
  async hidePost(
    principal: AuthenticatedPrincipal,
    communityId: string,
    postId: string,
    reason: string,
  ): Promise<{ hidden: boolean }> {
    const community = await this.requireCommunity(communityId);
    await this.assertPermission(community, principal, 'community:publish');
    const post = await this.repository.findBulletinPost(postId);
    if (post === null || post.communityId !== communityId) {
      throw new DomainApiException(404, 'NOT_FOUND', 'Anuncio inexistente en esta comunidad.');
    }
    const now = new Date(this.config.nowFn());
    await this.repository.transaction(async (tx) => {
      await this.repository.hideBulletinPostTx(tx, postId, {
        hiddenBy: principal.userId,
        reason,
        now,
      });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: principal.userId,
        action: 'BULLETIN_HIDDEN',
        detail: { postId, reason },
        now,
      });
    });
    return { hidden: true };
  }

  // ------------------------------------------------------------------ clasificación

  async standings(
    principal: AuthenticatedPrincipal,
    communityId: string,
  ): Promise<CommunityStandingsResponse> {
    const community = await this.requireCommunity(communityId);
    const member = await this.repository.findMember(communityId, principal.userId);
    this.assertCanView(community, member);

    const since = new Date(
      this.config.nowFn() - this.config.standingsWindowDays * 24 * 60 * 60 * 1000,
    );
    const rows = await this.repository.standings({
      communityId,
      since,
      limit: this.config.standingsMaxRows,
    });
    return {
      items: rows.map((row) => ({
        userId: row.userId,
        nickname: row.nickname,
        played: Number(row.played),
        won: Number(row.won),
        lost: Number(row.lost),
        points: communityStandingPoints(Number(row.won), Number(row.lost)),
      })),
      windowDays: this.config.standingsWindowDays,
      generatedAt: new Date(this.config.nowFn()).toISOString(),
    };
  }

  // ------------------------------------------------------------------ salas

  async listRooms(
    principal: AuthenticatedPrincipal,
    communityId: string,
  ): Promise<CommunityRoomListResponse> {
    const community = await this.requireCommunity(communityId);
    const member = await this.repository.findMember(communityId, principal.userId);
    this.assertCanView(community, member);

    const rooms = await this.repository.listRooms(communityId);
    const counts = await this.repository.countWaitlist(rooms.map((room) => room.id));
    const items: CommunityRoom[] = rooms.map((room) => ({
      id: room.id,
      communityId: room.communityId,
      name: room.name,
      mode: room.mode,
      status: room.status,
      activeTableId: room.activeTableId,
      activeJoinCode: room.activeJoinCode,
      waitingCount: counts.get(room.id) ?? 0,
      maxWaiting: room.maxWaiting,
      createdBy: room.createdBy,
      createdAt: room.createdAt.toISOString(),
    }));
    return { items };
  }

  async createRoom(
    principal: AuthenticatedPrincipal,
    communityId: string,
    body: CreateCommunityRoomRequest,
  ): Promise<CommunityRoom> {
    const community = await this.requireCommunity(communityId);
    await this.assertPermission(community, principal, 'community:reserve_rooms');
    this.assertCommunityOperational(community);

    const now = new Date(this.config.nowFn());
    const id = generateUuidV7();
    await this.repository.transaction(async (tx) => {
      await this.repository.insertRoomTx(tx, {
        id,
        communityId,
        name: body.name.trim(),
        mode: body.mode,
        maxWaiting: this.config.roomMaxWaiting,
        createdBy: principal.userId,
        now,
      });
      await this.repository.appendAuditTx(tx, {
        id: generateUuidV7(),
        communityId,
        actorId: principal.userId,
        action: 'ROOM_CREATED',
        detail: { roomId: id, mode: body.mode },
        now,
      });
    });

    return {
      id,
      communityId,
      name: body.name.trim(),
      mode: body.mode,
      status: 'OPEN',
      activeTableId: null,
      activeJoinCode: null,
      waitingCount: 0,
      maxWaiting: this.config.roomMaxWaiting,
      createdBy: principal.userId,
      createdAt: now.toISOString(),
    };
  }

  /**
   * Entrar a la lista de espera de una sala permanente.
   *
   * El tope se aplica bajo `FOR UPDATE` de la sala: dos personas no pueden pasar del cupo
   * de la espera aunque lo pidan al mismo tiempo.
   */
  async joinRoomQueue(
    principal: AuthenticatedPrincipal,
    communityId: string,
    roomId: string,
  ): Promise<JoinRoomQueueResponse> {
    const community = await this.requireCommunity(communityId);
    const member = await this.repository.findMember(communityId, principal.userId);
    if (member === null || member.status !== 'ACTIVE') {
      throw new DomainApiException(
        403,
        'FORBIDDEN',
        'Esta sala es sólo para miembros de la comunidad.',
      );
    }
    this.assertCommunityOperational(community);

    const now = new Date(this.config.nowFn());
    const result = await this.repository.transaction(async (tx) => {
      const room = await this.repository.lockRoom(tx, roomId);
      if (room === null || room.communityId !== communityId) {
        throw new DomainApiException(404, 'NOT_FOUND', 'Sala inexistente en esta comunidad.');
      }
      if (room.status !== 'OPEN') {
        throw new DomainApiException(409, 'CONFLICT', 'La sala está cerrada.');
      }
      // La cuenta de la espera se lee **después** del cerrojo de la sala: dentro de la misma
      // transacción, dos ingresos simultáneos no pueden ver los dos el mismo último lugar.
      const counts = await this.repository.countWaitlist([roomId], tx);
      const current = counts.get(roomId) ?? 0;
      // El tope se comprueba ANTES del `INSERT`: al revés, la fila se insertaba y después se
      // lanzaba el error, dejando a la persona en la espera que el error decía que estaba llena.
      if (current >= room.maxWaiting) {
        throw new DomainApiException(
          409,
          'ROOM_FULL',
          'La lista de espera de la sala está llena.',
          { maxWaiting: room.maxWaiting },
        );
      }
      const added = await this.repository.enqueueWaitlistTx(tx, {
        id: generateUuidV7(),
        roomId,
        userId: principal.userId,
        now,
      });
      // `added === false`: ya estaba en la espera. Es idempotente, no un error.
      if (!added) return { waitingCount: current, position: 0 };
      return { waitingCount: current + 1, position: current + 1 };
    });

    return { roomId, waitingCount: result.waitingCount, position: result.position };
  }

  // ------------------------------------------------------------------ autorización

  /** Resuelve el rol del jugador en la comunidad y exige un permiso concreto. */
  private async assertPermission(
    community: CommunityRow,
    principal: AuthenticatedPrincipal,
    permission: CommunityPermission,
  ): Promise<CommunityMemberRow> {
    const member = await this.repository.findMember(community.id, principal.userId);
    if (member === null || member.status !== 'ACTIVE') {
      throw new DomainApiException(
        403,
        'FORBIDDEN',
        'Necesitás ser miembro activo de la comunidad para hacer esto.',
      );
    }
    if (!canCommunity(member.role, permission)) {
      throw new DomainApiException(
        403,
        'FORBIDDEN',
        'Tu rol en la comunidad no permite esta acción.',
        { requiredPermission: permission, role: member.role },
      );
    }
    return member;
  }

  /**
   * Quién puede ver la comunidad: los miembros siempre; una comunidad pública activa la ve
   * cualquiera. Una privada suspendida no se muestra ni a los no miembros.
   */
  private assertCanView(community: CommunityRow, member: CommunityMemberRow | null): void {
    if (community.status === 'DISSOLVED') {
      throw new DomainApiException(404, 'NOT_FOUND', 'Comunidad inexistente.');
    }
    const isActiveMember = member !== null && member.status === 'ACTIVE';
    if (isActiveMember) return;
    if (community.visibility === 'PUBLIC' && community.status === 'ACTIVE') return;
    throw new DomainApiException(403, 'FORBIDDEN', 'Esta comunidad es privada.');
  }

  /** Una comunidad suspendida o disuelta no acepta mutaciones de miembros. */
  private assertCommunityOperational(community: CommunityRow): void {
    if (community.status === 'DISSOLVED') {
      throw new DomainApiException(404, 'NOT_FOUND', 'Comunidad inexistente.');
    }
    if (community.status === 'SUSPENDED') {
      throw new DomainApiException(
        403,
        'FORBIDDEN',
        'La comunidad está suspendida por moderación: no admite cambios.',
        { reason: community.suspendedReason },
      );
    }
  }

  /**
   * Las cuentas invitadas no participan de comunidades: sin email verificado no hay forma
   * de recuperar una cuenta ni de responder por lo que publica.
   */
  private assertAccountCanUseSocialFeatures(principal: AuthenticatedPrincipal): void {
    if (principal.isGuest) {
      throw new DomainApiException(
        403,
        'FORBIDDEN',
        'Las cuentas invitadas no pueden participar de comunidades. Creá una cuenta.',
      );
    }
    if (typeof principal.mutedUntil === 'string' && principal.mutedUntil.length > 0) {
      const until = Date.parse(principal.mutedUntil);
      if (Number.isFinite(until) && until > this.config.nowFn()) {
        throw new DomainApiException(
          403,
          'FORBIDDEN',
          'Tenés el chat silenciado: no podés publicar.',
        );
      }
    }
  }

  private assertContentOk(result: { ok: boolean; message?: string }): void {
    if (!result.ok) {
      throw new DomainApiException(
        400,
        'VALIDATION_ERROR',
        result.message ?? 'Contenido no permitido.',
      );
    }
  }

  private assertJoinCode(community: CommunityRow, code: string): void {
    if (community.visibility !== 'PRIVATE') {
      throw new DomainApiException(
        409,
        'CONFLICT',
        'Esta comunidad es pública: no necesita código.',
      );
    }
    if (community.joinCode === null) {
      throw new DomainApiException(
        409,
        'CONFLICT',
        'Esta comunidad no tiene código de invitación.',
      );
    }
    const provided = Buffer.from(code.trim().toUpperCase());
    const expected = Buffer.from(community.joinCode.toUpperCase());
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      throw new DomainApiException(403, 'FORBIDDEN', 'Código de invitación inválido.');
    }
  }

  private assertSignedLink(
    communityId: string,
    body: { readonly expires: string; readonly link: string; readonly sig: string },
  ): void {
    const exp = Number(body.expires);
    if (!Number.isFinite(exp) || exp <= this.config.nowFn()) {
      throw new DomainApiException(403, 'FORBIDDEN', 'El enlace de invitación venció.');
    }
    const expected = Buffer.from(this.signLink({ communityId, exp, linkId: body.link }));
    const provided = Buffer.from(body.sig);
    if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
      throw new DomainApiException(403, 'FORBIDDEN', 'El enlace de invitación no es válido.');
    }
  }

  private signLink(claims: {
    readonly communityId: string;
    readonly exp: number;
    readonly linkId: string;
  }): string {
    const secret = process.env['SESSION_SECRET'] ?? '';
    return createHmac('sha256', secret)
      .update(`${claims.communityId}|${claims.exp}|${claims.linkId}`)
      .digest('base64url');
  }

  // ------------------------------------------------------------------ auxiliares

  private async requireCommunity(id: string): Promise<CommunityRow> {
    const community = await this.repository.findById(id);
    if (community === null) {
      throw new DomainApiException(404, 'NOT_FOUND', 'Comunidad inexistente.');
    }
    return community;
  }

  private async toSummary(community: CommunityRow, viewerId: string): Promise<CommunitySummary> {
    const member = await this.repository.findMember(community.id, viewerId);
    return {
      id: community.id,
      name: community.name,
      tag: community.tag,
      description: community.description,
      visibility: community.visibility,
      status: community.status,
      memberCount: community.memberCount,
      maxMembers: community.maxMembers,
      myRole: member !== null && member.status === 'ACTIVE' ? member.role : null,
      myRequestPending: member !== null && member.status === 'PENDING',
      createdAt: community.createdAt.toISOString(),
    };
  }

  private toMember(member: CommunityMemberRow, userId: string): CommunityMember {
    return {
      userId,
      nickname: '',
      role: member.role,
      status: member.status,
      joinedAt: member.joinedAt.toISOString(),
    };
  }

  private async generateJoinCode(): Promise<string> {
    // Alfabeto sin caracteres ambiguos (0/O, 1/I/L) para poder dictarlo por teléfono.
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    for (let attempt = 0; attempt < 8; attempt++) {
      let code = '';
      const bytes = randomUUID().replace(/-/g, '');
      for (let index = 0; index < 8; index++) {
        const nibble = Number.parseInt(bytes.slice(index * 2, index * 2 + 2), 16);
        code += alphabet[nibble % alphabet.length];
      }
      if ((await this.repository.findByJoinCode(code)) === null) return code;
    }
    throw new DomainApiException(500, 'INTERNAL_ERROR', 'No se pudo generar un código único.');
  }

  private async consumeLimit(key: string, max: number): Promise<void> {
    const result = await this.rateLimitStore.consumeWindow(key, max, this.config.rateLimitWindowMs);
    if (!result.allowed) {
      throw new DomainApiException(
        429,
        'RATE_LIMITED',
        'Demasiadas acciones seguidas. Esperá un momento e intentá de nuevo.',
        { retryAfterMs: result.retryAfterMs },
      );
    }
  }

  /**
   * Persiste el aviso en la cola social de M9a y lo emite en vivo.
   *
   * `referenceId` es la comunidad: la base tiene único `(usuario, tipo, referencia)`, así
   * que aprobar dos veces no duplica el aviso. El rol va en el `payload`, no en la
   * referencia, porque `reference_id` es un uuid y el contrato lo exige.
   */
  private async notify(
    userId: string,
    notification: {
      readonly type:
        'COMMUNITY_REQUEST_APPROVED' | 'COMMUNITY_REQUEST_REJECTED' | 'COMMUNITY_ROLE_CHANGED';
      readonly referenceId: string;
      readonly payload: Record<string, unknown>;
    },
  ): Promise<void> {
    const inserted = await this.repository.insertSocialNotification({
      id: generateUuidV7(),
      userId,
      type: notification.type,
      referenceId: notification.referenceId,
      payload: notification.payload,
      now: new Date(this.config.nowFn()),
    });
    if (inserted === null) return;
    this.realtime.emitSocialNotification(userId, {
      id: inserted,
      type: notification.type,
      actorUserId: null,
      actorNickname: null,
      referenceId: notification.referenceId,
      tableId: null,
      createdAt: new Date(this.config.nowFn()).toISOString(),
      readAt: null,
    });
  }
}
