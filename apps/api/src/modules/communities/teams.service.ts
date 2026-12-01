import {
  type CreateTeamRequest,
  type Team,
  type TeamInvitation,
  type TeamInvitationListResponse,
  type TeamMember,
  type TeamMode,
  type TeamListResponse,
} from '@truco/shared';
import { Inject, Injectable } from '@nestjs/common';
import { DomainApiException } from '../../common/api-exception.js';
import {
  RATE_LIMIT_STORE,
  type RateLimitStore,
} from '../../common/rate-limit/rate-limit-store.interface.js';
import { generateUuidV7 } from '../../common/uuidv7.js';
import type { AuthenticatedPrincipal } from '../auth/guards/session-auth.guard.js';
import { LobbyRealtimeGateway } from '../lobby/lobby-realtime.gateway.js';
import { COMMUNITIES_RUNTIME_CONFIG, type CommunitiesRuntimeConfig } from './communities.config.js';
import { checkDisplayName } from './community-content-policy.js';
import { CommunitiesRepository } from './communities.repository.js';
import { TeamsRepository, type TeamRow } from './teams.repository.js';

/**
 * Equipos o clanes (M11a).
 *
 * Reglas que el servidor hace cumplir:
 *
 * - **Un jugador, un equipo activo por modo.** Es un único parcial en la base
 *   (`team_members_one_active_per_mode_uniq`); el servicio lo comprueba antes para poder
 *   devolver un error legible en vez de un 500 por violación de restricción.
 * - **Sólo el capitán invita, acepta, expulsa y disuelve.** El plantel se lee desde la
 *   base en cada operación.
 * - **Las estadísticas se derivan de partidas reales.** Se recalculan desde
 *   `matches`/`match_players`; nunca se aceptan del cliente. Un equipo no «declara» que
 *   ganó.
 * - **Disolver no borra.** El equipo queda `DISBANDED` para no romper el historial de las
 *   inscripciones de torneo de M10a, que apuntan a su id.
 */
@Injectable()
export class TeamsService {
  constructor(
    @Inject(TeamsRepository) private readonly teams: TeamsRepository,
    @Inject(CommunitiesRepository) private readonly communities: CommunitiesRepository,
    @Inject(COMMUNITIES_RUNTIME_CONFIG) private readonly config: CommunitiesRuntimeConfig,
    @Inject(RATE_LIMIT_STORE) private readonly rateLimitStore: RateLimitStore,
    @Inject(LobbyRealtimeGateway) private readonly realtime: LobbyRealtimeGateway,
  ) {}

  /**
   * Listado de equipos.
   *
   * Ver el plantel de un equipo de una comunidad privada es información de sus miembros,
   * así que el filtro por comunidad sólo se acepta para quien pertenece a esa comunidad.
   */
  async list(
    principal: AuthenticatedPrincipal,
    query: { readonly communityId?: string | undefined; readonly mode?: TeamMode | undefined },
  ): Promise<TeamListResponse> {
    if (query.communityId !== undefined) {
      const community = await this.communities.findById(query.communityId);
      if (community === null || community.status === 'DISSOLVED') {
        throw new DomainApiException(404, 'NOT_FOUND', 'Comunidad inexistente.');
      }
      const member = await this.communities.findMember(query.communityId, principal.userId);
      const isMember = member !== null && member.status === 'ACTIVE';
      if (!isMember && community.visibility !== 'PUBLIC') {
        throw new DomainApiException(403, 'FORBIDDEN', 'Esta comunidad es privada.');
      }
    }
    const rows = await this.teams.listTeams({
      communityId: query.communityId,
      mode: query.mode,
      limit: 50,
    });
    const members = await this.teams.listActiveMembers(rows.map((row) => row.id));
    const items = await Promise.all(rows.map((row) => this.toTeam(row, members.get(row.id) ?? [])));
    return { items, nextCursor: null };
  }

  async detail(teamId: string): Promise<Team> {
    const team = await this.teams.findTeam(teamId);
    if (team === null) throw new DomainApiException(404, 'NOT_FOUND', 'Equipo inexistente.');
    const members = await this.teams.listActiveMembers([team.id]);
    return this.toTeam(team, members.get(team.id) ?? []);
  }

  async create(principal: AuthenticatedPrincipal, body: CreateTeamRequest): Promise<Team> {
    if (principal.isGuest) {
      throw new DomainApiException(403, 'FORBIDDEN', 'Las cuentas invitadas no crean equipos.');
    }
    await this.consumeLimit(
      `teams:create:account:${principal.userId}`,
      this.config.teamInvitePerAccountMax,
    );

    const nameCheck = checkDisplayName(body.name, this.config.extraBlockedTerms, {
      min: 3,
      max: 40,
    });
    if (!nameCheck.ok) {
      throw new DomainApiException(
        400,
        'VALIDATION_ERROR',
        nameCheck.message ?? 'Nombre inválido.',
      );
    }

    // Una comunidad sólo admite equipos si el jugador es miembro activo de ella.
    if (body.communityId !== undefined && body.communityId !== null) {
      const community = await this.communities.findById(body.communityId);
      if (community === null || community.status !== 'ACTIVE') {
        throw new DomainApiException(404, 'NOT_FOUND', 'Comunidad inexistente.');
      }
      const member = await this.communities.findMember(body.communityId, principal.userId);
      if (member === null || member.status !== 'ACTIVE') {
        throw new DomainApiException(
          403,
          'FORBIDDEN',
          'Sólo los miembros pueden crear equipos dentro de la comunidad.',
        );
      }
    }

    const existing = await this.teams.findActiveTeamForUser(principal.userId, body.mode);
    if (existing !== null) {
      throw new DomainApiException(
        409,
        'CONFLICT',
        `Ya pertenecés al equipo «${existing.teamName}» en este modo. Un jugador tiene un solo equipo por modo.`,
      );
    }
    if (await this.teams.existsActiveTeamName(body.name, body.mode)) {
      throw new DomainApiException(
        409,
        'CONFLICT',
        'Ya existe un equipo con ese nombre en este modo.',
      );
    }

    const teamId = generateUuidV7();
    const now = new Date(this.config.nowFn());
    await this.communities.transaction(async (tx) => {
      await this.teams.insertTeamTx(tx, {
        id: teamId,
        communityId: body.communityId ?? null,
        name: body.name.trim(),
        mode: body.mode,
        captainUserId: principal.userId,
        captainMemberId: generateUuidV7(),
        now,
      });
    });

    // Se recalcula en el alta para que el cliente reciba `stats` en cero y no `null`.
    await this.refreshStats(teamId);
    return this.detail(teamId);
  }

  async invite(
    principal: AuthenticatedPrincipal,
    teamId: string,
    invitedUserId: string,
  ): Promise<{ invitationId: string; expiresAt: string }> {
    const team = await this.requireTeam(teamId);
    this.assertCaptain(team, principal);
    if (invitedUserId === principal.userId) {
      throw new DomainApiException(409, 'CONFLICT', 'No te invites a vos mismo.');
    }
    await this.consumeLimit(
      `teams:invite:account:${principal.userId}`,
      this.config.teamInvitePerAccountMax,
    );

    const roster = await this.teams.countActiveMembers(teamId);
    const rosterLimit = this.config.teamRosterSize[team.mode];
    if (roster >= rosterLimit) {
      throw new DomainApiException(
        409,
        'CONFLICT',
        `El plantel ya tiene el máximo de ${rosterLimit} jugadores para ${team.mode}.`,
      );
    }
    if (await this.teams.isActiveMember(teamId, invitedUserId)) {
      throw new DomainApiException(409, 'CONFLICT', 'Esa persona ya está en el equipo.');
    }
    // La regla «un equipo por modo» se comprueba al invitar, no sólo al aceptar: es mejor
    // avisar antes de que el invitado se ilusione.
    const other = await this.teams.findActiveTeamForUser(invitedUserId, team.mode);
    if (other !== null) {
      throw new DomainApiException(
        409,
        'CONFLICT',
        'Esa persona ya pertenece a otro equipo activo en este modo.',
      );
    }
    if ((await this.teams.findUserNickname(invitedUserId)) === null) {
      throw new DomainApiException(404, 'NOT_FOUND', 'Esa cuenta no existe.');
    }

    const invitationId = generateUuidV7();
    const now = new Date(this.config.nowFn());
    const expiresAt = new Date(now.getTime() + this.config.teamInvitationTtlMs);
    await this.communities.transaction(async (tx) => {
      await this.teams.insertInvitationTx(tx, {
        id: invitationId,
        teamId,
        invitedUserId,
        invitedByUserId: principal.userId,
        expiresAt,
        now,
      });
    });

    const inserted = await this.communities.insertSocialNotification({
      id: generateUuidV7(),
      userId: invitedUserId,
      type: 'TEAM_INVITATION_RECEIVED',
      referenceId: invitationId,
      payload: { teamId, teamName: team.name, mode: team.mode },
      now,
    });
    if (inserted !== null) {
      this.realtime.emitSocialNotification(invitedUserId, {
        id: inserted,
        type: 'TEAM_INVITATION_RECEIVED',
        actorUserId: principal.userId,
        actorNickname: principal.nickname,
        referenceId: invitationId,
        tableId: null,
        createdAt: now.toISOString(),
        readAt: null,
      });
    }

    return { invitationId, expiresAt: expiresAt.toISOString() };
  }

  async listInvitations(principal: AuthenticatedPrincipal): Promise<TeamInvitationListResponse> {
    const rows = await this.teams.listInvitationsForUser(principal.userId, 30);
    const items: TeamInvitation[] = rows.map((row) => ({
      id: row.id,
      teamId: row.teamId,
      teamName: row.teamName,
      mode: row.mode,
      invitedByNickname: row.invitedByNickname,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    }));
    return { items };
  }

  /**
   * Aceptar o rechazar una invitación.
   *
   * Es la operación con más concurrencia posible: dos aceptaciones simultáneas de dos
   * invitaciones al mismo jugador para el mismo modo chocan contra el único parcial. Acá se
   * revalida bajo el `FOR UPDATE` del equipo y el segundo recibe `CONFLICT` limpio.
   */
  async respondInvitation(
    principal: AuthenticatedPrincipal,
    invitationId: string,
    accept: boolean,
  ): Promise<Team> {
    const invitation = await this.teams.findInvitation(invitationId);
    if (invitation === null) {
      throw new DomainApiException(404, 'NOT_FOUND', 'Invitación inexistente.');
    }
    if (invitation.invitedUserId !== principal.userId) {
      throw new DomainApiException(403, 'FORBIDDEN', 'Esta invitación no es para vos.');
    }
    if (invitation.status !== 'PENDING') {
      throw new DomainApiException(409, 'CONFLICT', 'Esta invitación ya fue respondida.');
    }

    const now = new Date(this.config.nowFn());
    if (invitation.expiresAt.getTime() <= now.getTime()) {
      await this.communities.transaction(async (tx) => {
        await this.teams.updateInvitationTx(tx, invitationId, { status: 'EXPIRED', now });
      });
      throw new DomainApiException(409, 'CONFLICT', 'La invitación venció.');
    }

    if (!accept) {
      await this.communities.transaction(async (tx) => {
        await this.teams.updateInvitationTx(tx, invitationId, { status: 'DECLINED', now });
      });
      throw new DomainApiException(409, 'CONFLICT', 'Invitación rechazada.');
    }

    await this.communities.transaction(async (tx) => {
      const team = await this.teams.lockTeam(tx, invitation.teamId);
      if (team === null || team.status !== 'ACTIVE') {
        throw new DomainApiException(404, 'NOT_FOUND', 'El equipo ya no existe.');
      }
      // Revalidación dentro del cerrojo: el estado puede haber cambiado desde la lectura.
      const fresh = await this.teams.findInvitation(invitationId, tx);
      if (fresh === null || fresh.status !== 'PENDING') {
        throw new DomainApiException(409, 'CONFLICT', 'Esta invitación ya fue respondida.');
      }
      const other = await this.teams.findActiveTeamForUser(principal.userId, team.mode, tx);
      if (other !== null && other.teamId !== team.id) {
        throw new DomainApiException(
          409,
          'CONFLICT',
          `Ya pertenecés al equipo «${other.teamName}». Salí de ese equipo antes de unirte a otro.`,
        );
      }
      const rosterLimit = this.config.teamRosterSize[team.mode];
      if ((await this.teams.countActiveMembers(team.id, tx)) >= rosterLimit) {
        throw new DomainApiException(409, 'CONFLICT', 'El plantel está completo.');
      }
      await this.teams.insertMemberTx(tx, {
        id: generateUuidV7(),
        teamId: team.id,
        userId: principal.userId,
        mode: team.mode,
        now,
      });
      await this.teams.updateInvitationTx(tx, invitationId, { status: 'ACCEPTED', now });
    });

    const team = await this.requireTeam(invitation.teamId);
    await this.refreshStats(team.id);

    const captainNoticeId = generateUuidV7();
    await this.communities.insertSocialNotification({
      id: captainNoticeId,
      userId: team.captainUserId,
      type: 'TEAM_INVITATION_ACCEPTED',
      referenceId: invitationId,
      payload: { teamId: team.id, teamName: team.name, userId: principal.userId },
      now,
    });

    return this.detail(team.id);
  }

  /** Salir del equipo. El capitán no puede irse sin transferir o disolver. */
  async leave(principal: AuthenticatedPrincipal, teamId: string): Promise<{ left: boolean }> {
    const team = await this.requireTeam(teamId);
    if (team.captainUserId === principal.userId) {
      throw new DomainApiException(
        409,
        'CONFLICT',
        'El capitán no puede salir: transferí la capitanía o disolvé el equipo.',
      );
    }
    if (!(await this.teams.isActiveMember(teamId, principal.userId))) {
      throw new DomainApiException(404, 'NOT_FOUND', 'No pertenecés a este equipo.');
    }
    const now = new Date(this.config.nowFn());
    await this.communities.transaction(async (tx) => {
      await this.teams.deactivateMemberTx(tx, teamId, principal.userId, now);
    });
    await this.refreshStats(teamId);
    return { left: true };
  }

  async removeMember(
    principal: AuthenticatedPrincipal,
    teamId: string,
    targetUserId: string,
  ): Promise<{ removed: boolean }> {
    const team = await this.requireTeam(teamId);
    this.assertCaptain(team, principal);
    if (targetUserId === principal.userId) {
      throw new DomainApiException(409, 'CONFLICT', 'No te expulses a vos mismo.');
    }
    if (!(await this.teams.isActiveMember(teamId, targetUserId))) {
      throw new DomainApiException(404, 'NOT_FOUND', 'Esa persona no está en el equipo.');
    }
    const now = new Date(this.config.nowFn());
    await this.communities.transaction(async (tx) => {
      await this.teams.deactivateMemberTx(tx, teamId, targetUserId, now);
    });
    await this.refreshStats(teamId);
    return { removed: true };
  }

  async transferCaptaincy(
    principal: AuthenticatedPrincipal,
    teamId: string,
    targetUserId: string,
  ): Promise<Team> {
    const team = await this.requireTeam(teamId);
    this.assertCaptain(team, principal);
    if (targetUserId === principal.userId) {
      throw new DomainApiException(409, 'CONFLICT', 'Ya sos capitán.');
    }
    if (!(await this.teams.isActiveMember(teamId, targetUserId))) {
      throw new DomainApiException(
        404,
        'NOT_FOUND',
        'Sólo un miembro del plantel puede ser capitán.',
      );
    }
    const now = new Date(this.config.nowFn());
    await this.communities.transaction(async (tx) => {
      await this.teams.setCaptainTx(tx, teamId, targetUserId, now);
    });
    return this.detail(teamId);
  }

  async disband(
    principal: AuthenticatedPrincipal,
    teamId: string,
  ): Promise<{ disbanded: boolean }> {
    const team = await this.requireTeam(teamId);
    this.assertCaptain(team, principal);
    const now = new Date(this.config.nowFn());
    await this.communities.transaction(async (tx) => {
      await this.teams.disbandTeamTx(tx, teamId, now);
    });
    return { disbanded: true };
  }

  /** Recalcular estadísticas del equipo desde las partidas (job y acciones puntuales). */
  async refreshStats(teamId: string): Promise<void> {
    const stats = await this.teams.recomputeTeamStats(teamId);
    const now = new Date(this.config.nowFn());
    await this.communities.transaction(async (tx) => {
      await this.teams.upsertStats(tx, { teamId, ...stats, now });
    });
  }

  // ------------------------------------------------------------------ auxiliares

  private async requireTeam(teamId: string): Promise<TeamRow> {
    const team = await this.teams.findTeam(teamId);
    if (team === null || team.status !== 'ACTIVE') {
      throw new DomainApiException(404, 'NOT_FOUND', 'Equipo inexistente.');
    }
    return team;
  }

  private assertCaptain(team: TeamRow, principal: AuthenticatedPrincipal): void {
    if (team.captainUserId !== principal.userId) {
      throw new DomainApiException(
        403,
        'FORBIDDEN',
        'Sólo el capitán del equipo puede hacer esto.',
      );
    }
  }

  private async toTeam(
    row: TeamRow,
    memberRows: readonly { userId: string; nickname: string; isCaptain: boolean; joinedAt: Date }[],
  ): Promise<Team> {
    const stats = (await this.teams.readStats(row.id)) ?? { played: 0, won: 0, lost: 0 };
    const members: TeamMember[] = memberRows.map((member) => ({
      userId: member.userId,
      nickname: member.nickname,
      isCaptain: member.isCaptain,
      joinedAt: member.joinedAt.toISOString(),
    }));
    return {
      id: row.id,
      communityId: row.communityId,
      name: row.name,
      mode: row.mode,
      status: row.status,
      captainUserId: row.captainUserId,
      members,
      stats,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private async consumeLimit(key: string, max: number): Promise<void> {
    const result = await this.rateLimitStore.consumeWindow(key, max, this.config.rateLimitWindowMs);
    if (!result.allowed) {
      throw new DomainApiException(429, 'RATE_LIMITED', 'Demasiadas acciones seguidas.', {
        retryAfterMs: result.retryAfterMs,
      });
    }
  }
}
