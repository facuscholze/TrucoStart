import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { type AppDatabase, DRIZZLE_DB } from '../../db/database.provider.js';
import {
  matchesTable,
  matchPlayersTable,
  teamInvitationsTable,
  teamMembersTable,
  teamStatsTable,
  teamsTable,
  usersTable,
} from '../../db/schema/index.js';
import type { TeamMode } from '@truco/shared';
import type { AppTransaction } from '../../db/database.provider.js';

export interface TeamRow {
  readonly id: string;
  readonly communityId: string | null;
  readonly name: string;
  readonly mode: TeamMode;
  readonly status: 'ACTIVE' | 'DISBANDED';
  readonly captainUserId: string;
  readonly createdAt: Date;
  readonly disbandedAt: Date | null;
}

export interface TeamMemberRow {
  readonly userId: string;
  readonly nickname: string;
  readonly isCaptain: boolean;
  readonly joinedAt: Date;
}

export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED' | 'EXPIRED';

export interface TeamInvitationRow {
  readonly id: string;
  readonly teamId: string;
  readonly teamName: string;
  readonly mode: TeamMode;
  readonly invitedByNickname: string;
  readonly status: InvitationStatus;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

/**
 * Estadísticas de equipo derivadas de partidas reales (M11a).
 *
 * El equipo no guarda su propio marcador: se cuenta desde `matches` + `match_players`, que
 * es la fuente de verdad de M4. Una partida cuenta para el equipo si **todos** sus asientos
 * pertenecen al plantel activo y la partida terminó; el resultado sale de
 * `match_players.outcome`.
 */
@Injectable()
export class TeamsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: AppDatabase) {}

  /**
   * Recalcula y devuelve las estadísticas de un equipo.
   *
   * Se recalcula en vez de incrementar para que sea idempotente: si un job se reintenta o
   * llega tarde, el número sigue siendo correcto. Es una consulta acotada por
   * `team_members` y el índice `match_players_user_match_idx`.
   */
  async recomputeTeamStats(teamId: string): Promise<{
    readonly played: number;
    readonly won: number;
    readonly lost: number;
  }> {
    const rows = (await this.db.execute(sql`
      WITH roster AS (
        SELECT user_id
          FROM team_members
         WHERE team_id = ${teamId}
           AND is_active = true
      ),
      -- Partidas donde TODOS los asientos son del plantel: una partida mixta con alguien
      -- de afuera no es un resultado del equipo.
      team_matches AS (
        SELECT m.id
          FROM matches m
         WHERE m.ended_at IS NOT NULL
           AND m.is_practice = false
           AND EXISTS (SELECT 1 FROM match_players mp JOIN roster r ON r.user_id = mp.user_id WHERE mp.match_id = m.id)
           AND NOT EXISTS (SELECT 1 FROM match_players mp WHERE mp.match_id = m.id AND NOT EXISTS (SELECT 1 FROM roster r WHERE r.user_id = mp.user_id))
      )
      SELECT COUNT(*)::int AS played,
             COALESCE(SUM(CASE WHEN mp.outcome = 'WIN' THEN 1 ELSE 0 END), 0)::int AS won,
             COALESCE(SUM(CASE WHEN mp.outcome = 'LOSS' THEN 1 ELSE 0 END), 0)::int AS lost
        FROM match_players mp
        JOIN team_matches tm ON tm.id = mp.match_id
        JOIN roster r ON r.user_id = mp.user_id
    `)) as { rows?: unknown[] };
    const row = (rows.rows ?? [])[0] as
      { played?: number; won?: number; lost?: number } | undefined;
    const played = Number(row?.played ?? 0);
    const won = Number(row?.won ?? 0);
    const lost = Number(row?.lost ?? 0);
    return { played, won, lost };
  }

  // ------------------------------------------------------------------ equipos: lectura

  async findTeam(teamId: string, tx?: AppTransaction): Promise<TeamRow | null> {
    const db = tx ?? this.db;
    const [row] = await db
      .select({
        id: teamsTable.id,
        communityId: teamsTable.communityId,
        name: teamsTable.name,
        mode: teamsTable.mode,
        status: sql<'ACTIVE' | 'DISBANDED'>`${teamsTable.status}`,
        captainUserId: teamsTable.captainUserId,
        createdAt: teamsTable.createdAt,
        disbandedAt: teamsTable.disbandedAt,
      })
      .from(teamsTable)
      .where(eq(teamsTable.id, teamId));
    return (row as TeamRow | undefined) ?? null;
  }

  async lockTeam(tx: AppTransaction, teamId: string): Promise<TeamRow | null> {
    const [row] = await tx
      .select({
        id: teamsTable.id,
        communityId: teamsTable.communityId,
        name: teamsTable.name,
        mode: teamsTable.mode,
        status: sql<'ACTIVE' | 'DISBANDED'>`${teamsTable.status}`,
        captainUserId: teamsTable.captainUserId,
        createdAt: teamsTable.createdAt,
        disbandedAt: teamsTable.disbandedAt,
      })
      .from(teamsTable)
      .where(eq(teamsTable.id, teamId))
      .for('update');
    return (row as TeamRow | undefined) ?? null;
  }

  async listTeams(input: {
    readonly communityId?: string | undefined;
    readonly mode?: TeamMode | undefined;
    readonly limit: number;
  }): Promise<TeamRow[]> {
    const conditions = [eq(teamsTable.status, 'ACTIVE')];
    if (input.communityId !== undefined) {
      conditions.push(eq(teamsTable.communityId, input.communityId));
    }
    if (input.mode !== undefined) conditions.push(eq(teamsTable.mode, input.mode));
    const rows = await this.db
      .select({
        id: teamsTable.id,
        communityId: teamsTable.communityId,
        name: teamsTable.name,
        mode: teamsTable.mode,
        status: sql<'ACTIVE' | 'DISBANDED'>`${teamsTable.status}`,
        captainUserId: teamsTable.captainUserId,
        createdAt: teamsTable.createdAt,
        disbandedAt: teamsTable.disbandedAt,
      })
      .from(teamsTable)
      .where(and(...conditions))
      .orderBy(teamsTable.createdAt)
      .limit(input.limit);
    return rows as TeamRow[];
  }

  /**
   * Plantel activo de varios equipos, en una sola consulta.
   *
   * «Capitán» no es una columna del plantel: se compara `userId` con `teams.captainUserId`,
   * que es la única fuente de verdad. Así transferir la capitanía no puede dejar dos
   * capitanes ni ninguno.
   */
  async listActiveMembers(teamIds: readonly string[]): Promise<Map<string, TeamMemberRow[]>> {
    const grouped = new Map<string, TeamMemberRow[]>();
    if (teamIds.length === 0) return grouped;
    const rows = await this.db
      .select({
        teamId: teamMembersTable.teamId,
        userId: teamMembersTable.userId,
        nickname: usersTable.nickname,
        captainUserId: teamsTable.captainUserId,
        joinedAt: teamMembersTable.joinedAt,
      })
      .from(teamMembersTable)
      .innerJoin(usersTable, eq(usersTable.id, teamMembersTable.userId))
      .innerJoin(teamsTable, eq(teamsTable.id, teamMembersTable.teamId))
      .where(
        and(eq(teamMembersTable.isActive, true), inArray(teamMembersTable.teamId, [...teamIds])),
      )
      .orderBy(teamMembersTable.joinedAt);
    for (const row of rows) {
      const list = grouped.get(row.teamId) ?? [];
      list.push({
        userId: row.userId,
        nickname: row.nickname,
        isCaptain: row.userId === row.captainUserId,
        joinedAt: row.joinedAt,
      });
      // El capitán primero, para que la web no tenga que ordenar.
      list.sort((a, b) => Number(b.isCaptain) - Number(a.isCaptain));
      grouped.set(row.teamId, list);
    }
    return grouped;
  }

  async readStats(teamId: string): Promise<{ played: number; won: number; lost: number } | null> {
    const [row] = await this.db
      .select({
        played: teamStatsTable.played,
        won: teamStatsTable.won,
        lost: teamStatsTable.lost,
      })
      .from(teamStatsTable)
      .where(eq(teamStatsTable.teamId, teamId));
    return row ?? null;
  }

  async upsertStats(
    tx: AppTransaction,
    input: {
      readonly teamId: string;
      readonly played: number;
      readonly won: number;
      readonly lost: number;
      readonly now: Date;
    },
  ): Promise<void> {
    await tx
      .insert(teamStatsTable)
      .values({
        teamId: input.teamId,
        played: input.played,
        won: input.won,
        lost: input.lost,
        recomputedAt: input.now,
      })
      .onConflictDoUpdate({
        target: teamStatsTable.teamId,
        set: {
          played: input.played,
          won: input.won,
          lost: input.lost,
          recomputedAt: input.now,
        },
      });
  }

  /**
   * Un jugador no puede estar en dos equipos activos del mismo modo.
   *
   * Acepta `tx` **obligatoriamente** cuando se llama dentro de una transacción abierta: usar
   * la conexión de fuera mientras un `FOR UPDATE` retiene la fila provoca un bloqueo mutuo
   * (con PGlite, que tiene un solo conexionado, se cuelga; con Postgres real, espera hasta
   * el timeout). Es la causa de los cuelgues que detectaron los tests de equipos.
   */
  async findActiveTeamForUser(
    userId: string,
    mode: TeamMode,
    tx?: AppTransaction,
  ): Promise<{ teamId: string; teamName: string } | null> {
    const [row] = await (tx ?? this.db)
      .select({ teamId: teamsTable.id, teamName: teamsTable.name })
      .from(teamMembersTable)
      .innerJoin(teamsTable, eq(teamsTable.id, teamMembersTable.teamId))
      .where(
        and(
          eq(teamMembersTable.userId, userId),
          eq(teamMembersTable.isActive, true),
          eq(teamsTable.mode, mode),
          eq(teamsTable.status, 'ACTIVE'),
        ),
      );
    return row ?? null;
  }

  async countActiveMembers(teamId: string, tx?: AppTransaction): Promise<number> {
    const [row] = await (tx ?? this.db)
      .select({ total: sql<number>`COUNT(*)::int` })
      .from(teamMembersTable)
      .where(and(eq(teamMembersTable.teamId, teamId), eq(teamMembersTable.isActive, true)));
    return Number(row?.total ?? 0);
  }

  async existsActiveTeamName(name: string, mode: TeamMode): Promise<boolean> {
    const [row] = await this.db
      .select({ id: teamsTable.id })
      .from(teamsTable)
      .where(
        and(
          sql`lower(${teamsTable.name}) = lower(${name})`,
          eq(teamsTable.mode, mode),
          eq(teamsTable.status, 'ACTIVE'),
        ),
      );
    return row !== undefined;
  }

  // ------------------------------------------------------------------ equipos: escritura

  async insertTeamTx(
    tx: AppTransaction,
    input: {
      readonly id: string;
      readonly communityId: string | null;
      readonly name: string;
      readonly mode: TeamMode;
      readonly captainUserId: string;
      /** Id de la fila de plantel del capitán; lo genera el servicio. */
      readonly captainMemberId: string;
      readonly now: Date;
    },
  ): Promise<void> {
    await tx.insert(teamsTable).values({
      id: input.id,
      communityId: input.communityId,
      name: input.name,
      mode: input.mode,
      status: 'ACTIVE',
      captainUserId: input.captainUserId,
      createdAt: input.now,
      updatedAt: input.now,
    });
    await tx.insert(teamMembersTable).values({
      id: input.captainMemberId,
      teamId: input.id,
      userId: input.captainUserId,
      mode: input.mode,
      isActive: true,
      joinedAt: input.now,
    });
  }

  async insertMemberTx(
    tx: AppTransaction,
    input: {
      readonly id: string;
      readonly teamId: string;
      readonly userId: string;
      readonly mode: TeamMode;
      readonly now: Date;
    },
  ): Promise<void> {
    await tx.insert(teamMembersTable).values({
      id: input.id,
      teamId: input.teamId,
      userId: input.userId,
      // Copia del modo: el índice parcial `(user_id, mode)` vive en esta tabla.
      mode: input.mode,
      isActive: true,
      joinedAt: input.now,
    });
  }

  async deactivateMemberTx(
    tx: AppTransaction,
    teamId: string,
    userId: string,
    now: Date,
  ): Promise<void> {
    await tx
      .update(teamMembersTable)
      .set({ isActive: false, leftAt: now })
      .where(
        and(
          eq(teamMembersTable.teamId, teamId),
          eq(teamMembersTable.userId, userId),
          eq(teamMembersTable.isActive, true),
        ),
      );
  }

  /**
   * Transferir la capitanía es un solo `UPDATE` sobre `teams.captain_user_id`: no hay
   * columna `is_captain` en el plantel, así que no puede quedar un capitán duplicado.
   */
  async setCaptainTx(
    tx: AppTransaction,
    teamId: string,
    newCaptainId: string,
    now: Date,
  ): Promise<void> {
    await tx
      .update(teamsTable)
      .set({ captainUserId: newCaptainId, updatedAt: now })
      .where(eq(teamsTable.id, teamId));
  }

  async disbandTeamTx(tx: AppTransaction, teamId: string, now: Date): Promise<void> {
    await tx
      .update(teamsTable)
      .set({ status: 'DISBANDED', disbandedAt: now, updatedAt: now })
      .where(eq(teamsTable.id, teamId));
    await tx
      .update(teamMembersTable)
      .set({ isActive: false, leftAt: now })
      .where(and(eq(teamMembersTable.teamId, teamId), eq(teamMembersTable.isActive, true)));
  }

  // ------------------------------------------------------------------ invitaciones

  async findInvitation(
    invitationId: string,
    tx?: AppTransaction,
  ): Promise<{
    id: string;
    teamId: string;
    invitedUserId: string;
    invitedByUserId: string;
    status: InvitationStatus;
    expiresAt: Date;
  } | null> {
    const db = tx ?? this.db;
    const [row] = await db
      .select({
        id: teamInvitationsTable.id,
        teamId: teamInvitationsTable.teamId,
        invitedUserId: teamInvitationsTable.invitedUserId,
        invitedByUserId: teamInvitationsTable.invitedByUserId,
        status: sql<InvitationStatus>`${teamInvitationsTable.status}`,
        expiresAt: teamInvitationsTable.expiresAt,
      })
      .from(teamInvitationsTable)
      .where(eq(teamInvitationsTable.id, invitationId));
    return row ?? null;
  }

  async insertInvitationTx(
    tx: AppTransaction,
    input: {
      readonly id: string;
      readonly teamId: string;
      readonly invitedUserId: string;
      readonly invitedByUserId: string;
      readonly expiresAt: Date;
      readonly now: Date;
    },
  ): Promise<void> {
    await tx.insert(teamInvitationsTable).values({
      id: input.id,
      teamId: input.teamId,
      invitedUserId: input.invitedUserId,
      invitedByUserId: input.invitedByUserId,
      status: 'PENDING',
      expiresAt: input.expiresAt,
      createdAt: input.now,
    });
  }

  async updateInvitationTx(
    tx: AppTransaction,
    invitationId: string,
    patch: {
      readonly status: Exclude<InvitationStatus, 'PENDING'>;
      readonly now: Date;
    },
  ): Promise<void> {
    await tx
      .update(teamInvitationsTable)
      .set({ status: patch.status, respondedAt: patch.now })
      .where(eq(teamInvitationsTable.id, invitationId));
  }

  async listInvitationsForUser(userId: string, limit: number): Promise<TeamInvitationRow[]> {
    const rows = await this.db
      .select({
        id: teamInvitationsTable.id,
        teamId: teamInvitationsTable.teamId,
        teamName: teamsTable.name,
        mode: teamsTable.mode,
        invitedByNickname: usersTable.nickname,
        status: sql<InvitationStatus>`${teamInvitationsTable.status}`,
        createdAt: teamInvitationsTable.createdAt,
        expiresAt: teamInvitationsTable.expiresAt,
      })
      .from(teamInvitationsTable)
      .innerJoin(teamsTable, eq(teamsTable.id, teamInvitationsTable.teamId))
      .leftJoin(usersTable, eq(usersTable.id, teamInvitationsTable.invitedByUserId))
      .where(
        and(
          eq(teamInvitationsTable.invitedUserId, userId),
          eq(teamInvitationsTable.status, 'PENDING'),
        ),
      )
      .orderBy(teamInvitationsTable.createdAt)
      .limit(limit);
    return rows.map((row) => ({
      ...row,
      invitedByNickname: row.invitedByNickname ?? 'Capitán',
    }));
  }

  async findUserNickname(userId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ nickname: usersTable.nickname })
      .from(usersTable)
      .where(eq(usersTable.id, userId));
    return row?.nickname ?? null;
  }

  /** Cuenta las partidas cerradas donde participó algún miembro del plantel. */
  async countMatchesForUser(userId: string): Promise<number> {
    const [row] = await this.db
      .select({ total: sql<number>`COUNT(*)::int` })
      .from(matchPlayersTable)
      .innerJoin(matchesTable, eq(matchesTable.id, matchPlayersTable.matchId))
      .where(and(eq(matchPlayersTable.userId, userId), sql`${matchesTable.endedAt} IS NOT NULL`));
    return Number(row?.total ?? 0);
  }

  /** ¿El jugador sigue en el plantel activo del equipo? */
  async isActiveMember(teamId: string, userId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: teamMembersTable.id })
      .from(teamMembersTable)
      .where(
        and(
          eq(teamMembersTable.teamId, teamId),
          eq(teamMembersTable.userId, userId),
          eq(teamMembersTable.isActive, true),
        ),
      );
    return row !== undefined;
  }
}
