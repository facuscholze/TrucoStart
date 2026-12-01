import {
  type BulletinPostKind,
  type CommunityMembershipStatus,
  type CommunityRole,
  type CommunityRoomStatus,
  type CommunityStatus,
  type CommunityVisibility,
  type TeamMode,
  type TeamStatus,
} from '@truco/shared';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gt, inArray, isNull, lt, lte, ne, sql } from 'drizzle-orm';
import { type AppDatabase, type AppTransaction, DRIZZLE_DB } from '../../db/database.provider.js';
import {
  communitiesTable,
  communityAuditTable,
  communityBulletinTable,
  communityMembersTable,
  communityReportsTable,
  communityRoomWaitlistTable,
  communityRoomsTable,
  teamInvitationsTable,
  teamMembersTable,
  socialNotificationsTable,
  teamStatsTable,
  teamsTable,
  usersTable,
} from '../../db/schema/index.js';

/**
 * Acceso a datos de comunidades y equipos (M11a).
 *
 * El servicio concentra las reglas; acá sólo viven las consultas. Todas las escrituras que
 * deben ser atómicas reciben una transacción abierta por el servicio.
 *
 * La pieza central es `lockSlotTx`: bloquea la comunidad y verifica el cupo antes de que se
 * inserte la membresía (el contador lo mantiene el trigger de la migración 0016)
 * (`member_count < max_members`). Bajo concurrencia, PostgreSQL serializa esas dos filas y
 * sólo una obtiene `rowCount = 1`; la otra ve el cupo lleno. No hay ventana entre contar y
 * escribir, que es el bug clásico de este tipo de módulo.
 */

export interface CommunityRow {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly tag: string | null;
  readonly visibility: CommunityVisibility;
  readonly status: CommunityStatus;
  readonly ownerId: string;
  readonly joinCode: string | null;
  readonly joinCodeRotatedAt: Date | null;
  readonly maxMembers: number;
  readonly memberCount: number;
  readonly suspendedReason: string | null;
  readonly dissolvedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface CommunityMemberRow {
  readonly id: string;
  readonly communityId: string;
  readonly userId: string;
  readonly role: CommunityRole;
  readonly status: CommunityMembershipStatus;
  readonly requestMessage: string | null;
  readonly decisionReason: string | null;
  readonly decidedBy: string | null;
  readonly decidedAt: Date | null;
  readonly joinedAt: Date;
}

export interface BulletinPostRow {
  readonly id: string;
  readonly communityId: string;
  readonly authorId: string;
  readonly kind: BulletinPostKind;
  readonly body: string;
  readonly eventTitle: string | null;
  readonly eventStartsAt: Date | null;
  readonly hidden: boolean;
  readonly createdAt: Date;
}

export interface CommunityRoomRow {
  readonly id: string;
  readonly communityId: string;
  readonly name: string;
  readonly mode: TeamMode;
  readonly status: CommunityRoomStatus;
  readonly activeTableId: string | null;
  readonly activeJoinCode: string | null;
  readonly maxWaiting: number;
  readonly createdBy: string;
  readonly createdAt: Date;
}

export interface TeamRow {
  readonly id: string;
  readonly name: string;
  readonly mode: TeamMode;
  readonly status: TeamStatus;
  readonly captainUserId: string;
  readonly communityId: string | null;
  readonly createdAt: Date;
}

export interface TeamMemberRow {
  readonly id: string;
  readonly teamId: string;
  readonly userId: string;
  readonly mode: TeamMode;
  readonly isActive: boolean;
  readonly joinedAt: Date;
}

export interface TeamInvitationRow {
  readonly id: string;
  readonly teamId: string;
  readonly invitedUserId: string;
  readonly invitedByUserId: string;
  readonly status: string;
  readonly expiresAt: Date;
  readonly createdAt: Date;
}

export interface CommunityStandingRow {
  readonly userId: string;
  readonly nickname: string;
  readonly played: number;
  readonly won: number;
  readonly lost: number;
}

@Injectable()
export class CommunitiesRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: AppDatabase) {}

  get database(): AppDatabase {
    return this.db;
  }

  /** Ejecuta `fn` dentro de una transacción. Las escrituras concurrentes se serializan acá. */
  transaction<T>(fn: (tx: AppTransaction) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  // ------------------------------------------------------------------ comunidades

  async insertCommunity(
    tx: AppTransaction,
    input: {
      readonly id: string;
      /** Id de la fila de membresía del dueño; lo genera el servicio, no el repositorio. */
      readonly ownerMemberId: string;
      readonly name: string;
      readonly description: string;
      readonly tag: string | null;
      readonly visibility: CommunityVisibility;
      readonly ownerId: string;
      readonly joinCode: string | null;
      readonly maxMembers: number;
      readonly now: Date;
    },
  ): Promise<void> {
    await tx.insert(communitiesTable).values({
      id: input.id,
      name: input.name,
      description: input.description,
      tag: input.tag,
      visibility: input.visibility,
      ownerId: input.ownerId,
      joinCode: input.joinCode,
      maxMembers: input.maxMembers,
      memberCount: 0,
      createdAt: input.now,
      updatedAt: input.now,
    });
    // El dueño también es miembro. El trigger del contador suma este lugar.
    await tx.insert(communityMembersTable).values({
      id: input.ownerMemberId,
      communityId: input.id,
      userId: input.ownerId,
      role: 'OWNER',
      status: 'ACTIVE',
      joinedAt: input.now,
      updatedAt: input.now,
    });
  }

  async findById(id: string, tx?: AppTransaction): Promise<CommunityRow | null> {
    const queryable = tx ?? this.db;
    const [row] = await queryable
      .select()
      .from(communitiesTable)
      .where(eq(communitiesTable.id, id));
    return (row as CommunityRow | undefined) ?? null;
  }

  /**
   * Bloquea la fila de la comunidad para una mutación administrativa interna
   * (transferir, disolver, cambiar roles). Toma el mismo cerrojo que la reserva de cupo,
   * así una transferencia no se cruza con un ingreso.
   */
  async lockCommunity(tx: AppTransaction, id: string): Promise<CommunityRow | null> {
    const [row] = await tx
      .select()
      .from(communitiesTable)
      .where(eq(communitiesTable.id, id))
      .for('update');
    return (row as CommunityRow | undefined) ?? null;
  }

  async updateCommunity(
    tx: AppTransaction,
    id: string,
    patch: Partial<{
      name: string;
      description: string;
      tag: string | null;
      visibility: CommunityVisibility;
      status: CommunityStatus;
      ownerId: string;
      joinCode: string | null;
      joinCodeRotatedAt: Date | null;
      suspendedReason: string | null;
      suspendedAt: Date | null;
      suspendedBy: string | null;
      dissolvedAt: Date | null;
      updatedAt: Date;
    }>,
  ): Promise<void> {
    await tx.update(communitiesTable).set(patch).where(eq(communitiesTable.id, id));
  }

  /**
   * Comprueba que haya lugar y bloquea la fila de la comunidad para la transacción.
   *
   * **Quién suma el lugar es el trigger, no este método.** `community_members_counter_trg`
   * mantiene `member_count` a partir de las filas `ACTIVE`/`PENDING`, así que el `INSERT` de
   * la membresía es el que ocupa el cupo. Que este método también sumara producía doble
   * conteo (un miembro real valía dos lugares) — defecto detectado por los tests de
   * concurrencia de esta entrega.
   *
   * Lo que sí hace acá es el `SELECT … FOR UPDATE`, que es la parte que resuelve el «último
   * cupo»: la verificación y el `INSERT` posterior ocurren bajo el mismo cerrojo de fila, y
   * la segunda transacción espera y vuelve a leer el contador ya actualizado por el trigger.
   */
  async lockSlotTx(
    tx: AppTransaction,
    communityId: string,
  ): Promise<{ ok: true } | { ok: false; memberCount: number; maxMembers: number }> {
    const [row] = await tx
      .select({
        memberCount: communitiesTable.memberCount,
        maxMembers: communitiesTable.maxMembers,
      })
      .from(communitiesTable)
      .where(eq(communitiesTable.id, communityId))
      .for('update');
    if (!row) return { ok: false, memberCount: 0, maxMembers: 0 };
    if (row.memberCount >= row.maxMembers) {
      return { ok: false, memberCount: row.memberCount, maxMembers: row.maxMembers };
    }
    return { ok: true };
  }

  async countMemberships(
    userId: string,
    statuses: readonly CommunityMembershipStatus[],
    tx?: AppTransaction,
  ): Promise<number> {
    const [row] = await (tx ?? this.db)
      .select({ total: count() })
      .from(communityMembersTable)
      .where(
        and(
          eq(communityMembersTable.userId, userId),
          inArray(communityMembersTable.status, [...statuses]),
        ),
      );
    return Number(row?.total ?? 0);
  }

  async countOwned(userId: string): Promise<number> {
    const [row] = await this.db
      .select({ total: count() })
      .from(communitiesTable)
      .where(
        and(
          eq(communitiesTable.ownerId, userId),
          inArray(communitiesTable.status, ['ACTIVE', 'SUSPENDED']),
        ),
      );
    return Number(row?.total ?? 0);
  }

  /** Listado de descubrimiento: sólo públicas, activas, con búsqueda por nombre. */
  async listDiscoverable(input: {
    readonly limit: number;
    readonly cursor?: string | undefined;
    readonly search?: string | undefined;
    readonly viewerId: string;
  }): Promise<CommunityRow[]> {
    const conditions = [
      eq(communitiesTable.visibility, 'PUBLIC'),
      eq(communitiesTable.status, 'ACTIVE'),
    ];
    if (input.search !== undefined && input.search.length > 0) {
      conditions.push(sql`${communitiesTable.name} ILIKE ${`%${input.search}%`}`);
    }
    if (input.cursor !== undefined) {
      conditions.push(
        lt(
          communitiesTable.createdAt,
          sql`(SELECT created_at FROM communities WHERE id = ${input.cursor})`,
        ),
      );
    }
    return (await this.db
      .select()
      .from(communitiesTable)
      .where(and(...conditions))
      .orderBy(desc(communitiesTable.createdAt), desc(communitiesTable.id))
      .limit(input.limit + 1)) as CommunityRow[];
  }

  async listMine(userId: string, limit: number): Promise<CommunityRow[]> {
    return (await this.db
      .select({ community: communitiesTable })
      .from(communityMembersTable)
      .innerJoin(communitiesTable, eq(communitiesTable.id, communityMembersTable.communityId))
      .where(
        and(
          eq(communityMembersTable.userId, userId),
          eq(communityMembersTable.status, 'ACTIVE'),
          ne(communitiesTable.status, 'DISSOLVED'),
        ),
      )
      .orderBy(desc(communityMembersTable.joinedAt))
      .limit(limit)
      .then((rows) => rows.map((row) => row.community as CommunityRow))) as CommunityRow[];
  }

  /** Comunidades donde el jugador puede moderar solicitudes pendientes. */
  async listWithPendingRequests(userId: string, limit: number): Promise<CommunityRow[]> {
    const rows = await this.db
      .select({ community: communitiesTable })
      .from(communityMembersTable)
      .innerJoin(communitiesTable, eq(communitiesTable.id, communityMembersTable.communityId))
      .where(
        and(
          eq(communityMembersTable.userId, userId),
          eq(communityMembersTable.status, 'ACTIVE'),
          inArray(communityMembersTable.role, ['OWNER', 'MODERATOR']),
          sql`EXISTS (SELECT 1 FROM community_members m WHERE m.community_id = ${communitiesTable.id} AND m.status = 'PENDING')`,
        ),
      )
      .limit(limit);
    return rows.map((row) => row.community as CommunityRow);
  }

  async findByJoinCode(code: string): Promise<CommunityRow | null> {
    const [row] = await this.db
      .select()
      .from(communitiesTable)
      .where(eq(communitiesTable.joinCode, code.toUpperCase()));
    return (row as CommunityRow | undefined) ?? null;
  }

  async existsActiveName(name: string, excludeId?: string): Promise<boolean> {
    const conditions = [
      sql`lower(${communitiesTable.name}) = lower(${name})`,
      ne(communitiesTable.status, 'DISSOLVED'),
    ];
    if (excludeId !== undefined) conditions.push(ne(communitiesTable.id, excludeId));
    const [row] = await this.db
      .select({ id: communitiesTable.id })
      .from(communitiesTable)
      .where(and(...conditions))
      .limit(1);
    return row !== undefined;
  }

  // ------------------------------------------------------------------ miembros

  async findMember(
    communityId: string,
    userId: string,
    tx?: AppTransaction,
  ): Promise<CommunityMemberRow | null> {
    const queryable = tx ?? this.db;
    const [row] = await queryable
      .select()
      .from(communityMembersTable)
      .where(
        and(
          eq(communityMembersTable.communityId, communityId),
          eq(communityMembersTable.userId, userId),
        ),
      );
    return (row as CommunityMemberRow | undefined) ?? null;
  }

  /**
   * Inserta la membresía. Si la fila ya existe es porque el jugador estuvo antes (se fue,
   * lo expulsaron, se le rechazó la solicitud): se reusa la fila para no chocar con el
   * único `(community, user)`, que es justamente lo que impide la doble aprobación.
   */
  async upsertMemberTx(
    tx: AppTransaction,
    input: {
      readonly id: string;
      readonly communityId: string;
      readonly userId: string;
      readonly role: CommunityRole;
      readonly status: CommunityMembershipStatus;
      readonly now: Date;
      readonly requestMessage?: string | null;
    },
  ): Promise<boolean> {
    const existing = await this.findMember(input.communityId, input.userId, tx);
    if (existing === null) {
      await tx.insert(communityMembersTable).values({
        id: input.id,
        communityId: input.communityId,
        userId: input.userId,
        role: input.role,
        status: input.status,
        requestMessage: input.requestMessage ?? null,
        joinedAt: input.now,
        updatedAt: input.now,
      });
      return true;
    }
    // `PENDING` -> `ACTIVE` lo hace el trigger del contador sin cambiar el total.
    await tx
      .update(communityMembersTable)
      .set({
        role: input.role,
        status: input.status,
        requestMessage: input.requestMessage ?? null,
        decisionReason: null,
        decidedBy: null,
        decidedAt: null,
        updatedAt: input.now,
      })
      .where(eq(communityMembersTable.id, existing.id));
    return false;
  }

  async updateMemberTx(
    tx: AppTransaction,
    memberId: string,
    patch: Partial<{
      role: CommunityRole;
      status: CommunityMembershipStatus;
      decisionReason: string | null;
      decidedBy: string | null;
      decidedAt: Date | null;
      updatedAt: Date;
    }>,
  ): Promise<void> {
    await tx.update(communityMembersTable).set(patch).where(eq(communityMembersTable.id, memberId));
  }

  async listMembers(input: {
    readonly communityId: string;
    readonly limit: number;
    readonly status?: CommunityMembershipStatus | undefined;
  }): Promise<Array<CommunityMemberRow & { nickname: string }>> {
    const conditions = [eq(communityMembersTable.communityId, input.communityId)];
    conditions.push(eq(communityMembersTable.status, input.status ?? 'ACTIVE'));
    const rows = await this.db
      .select({ member: communityMembersTable, nickname: usersTable.nickname })
      .from(communityMembersTable)
      .leftJoin(usersTable, eq(usersTable.id, communityMembersTable.userId))
      .where(and(...conditions))
      .orderBy(asc(communityMembersTable.joinedAt))
      .limit(input.limit);
    return rows.map((row) => ({
      ...(row.member as CommunityMemberRow),
      nickname: row.nickname ?? 'Jugador',
    }));
  }

  async countActiveModerators(communityId: string): Promise<number> {
    const [row] = await this.db
      .select({ total: count() })
      .from(communityMembersTable)
      .where(
        and(
          eq(communityMembersTable.communityId, communityId),
          eq(communityMembersTable.status, 'ACTIVE'),
          inArray(communityMembersTable.role, ['OWNER', 'MODERATOR']),
        ),
      );
    return Number(row?.total ?? 0);
  }

  /** Miembros activos con su apodo, para la clasificación interna y las notificaciones. */
  async listActiveMemberIds(communityId: string): Promise<string[]> {
    const rows = await this.db
      .select({ userId: communityMembersTable.userId })
      .from(communityMembersTable)
      .where(
        and(
          eq(communityMembersTable.communityId, communityId),
          eq(communityMembersTable.status, 'ACTIVE'),
        ),
      );
    return rows.map((row) => row.userId);
  }

  // ------------------------------------------------------------------ tablón

  async insertBulletinPostTx(
    tx: AppTransaction,
    input: {
      readonly id: string;
      readonly communityId: string;
      readonly authorId: string;
      readonly kind: BulletinPostKind;
      readonly body: string;
      readonly eventTitle: string | null;
      readonly eventStartsAt: Date | null;
      readonly now: Date;
    },
  ): Promise<void> {
    await tx.insert(communityBulletinTable).values({
      id: input.id,
      communityId: input.communityId,
      authorId: input.authorId,
      kind: input.kind,
      body: input.body,
      eventTitle: input.eventTitle,
      eventStartsAt: input.eventStartsAt,
      createdAt: input.now,
    });
  }

  async listBulletin(input: {
    readonly communityId: string;
    readonly limit: number;
    readonly cursor?: string | undefined;
    readonly includeHidden: boolean;
  }): Promise<Array<BulletinPostRow & { authorNickname: string }>> {
    const conditions = [eq(communityBulletinTable.communityId, input.communityId)];
    if (!input.includeHidden) conditions.push(eq(communityBulletinTable.hidden, false));
    if (input.cursor !== undefined) {
      conditions.push(
        lt(
          communityBulletinTable.createdAt,
          sql`(SELECT created_at FROM community_bulletin_posts WHERE id = ${input.cursor})`,
        ),
      );
    }
    const rows = await this.db
      .select({ post: communityBulletinTable, nickname: usersTable.nickname })
      .from(communityBulletinTable)
      .leftJoin(usersTable, eq(usersTable.id, communityBulletinTable.authorId))
      .where(and(...conditions))
      .orderBy(desc(communityBulletinTable.createdAt), desc(communityBulletinTable.id))
      .limit(input.limit + 1);
    return rows.map((row) => ({
      ...(row.post as BulletinPostRow),
      authorNickname: row.nickname ?? 'Jugador',
    }));
  }

  async findBulletinPost(id: string): Promise<BulletinPostRow | null> {
    const [row] = await this.db
      .select()
      .from(communityBulletinTable)
      .where(eq(communityBulletinTable.id, id));
    return (row as BulletinPostRow | undefined) ?? null;
  }

  async countBulletinPosts(communityId: string): Promise<number> {
    const [row] = await this.db
      .select({ total: count() })
      .from(communityBulletinTable)
      .where(
        and(
          eq(communityBulletinTable.communityId, communityId),
          eq(communityBulletinTable.hidden, false),
        ),
      );
    return Number(row?.total ?? 0);
  }

  async hideBulletinPostTx(
    tx: AppTransaction,
    id: string,
    input: { readonly hiddenBy: string | null; readonly reason: string; readonly now: Date },
  ): Promise<void> {
    await tx
      .update(communityBulletinTable)
      .set({
        hidden: true,
        hiddenBy: input.hiddenBy,
        hiddenReason: input.reason,
        hiddenAt: input.now,
      })
      .where(eq(communityBulletinTable.id, id));
  }

  // ------------------------------------------------------------------ salas

  async insertRoomTx(
    tx: AppTransaction,
    input: {
      readonly id: string;
      readonly communityId: string;
      readonly name: string;
      readonly mode: TeamMode;
      readonly maxWaiting: number;
      readonly createdBy: string;
      readonly now: Date;
    },
  ): Promise<void> {
    await tx.insert(communityRoomsTable).values({
      id: input.id,
      communityId: input.communityId,
      name: input.name,
      mode: input.mode,
      maxWaiting: input.maxWaiting,
      createdBy: input.createdBy,
      createdAt: input.now,
      updatedAt: input.now,
    });
  }

  async listRooms(communityId: string): Promise<CommunityRoomRow[]> {
    return (await this.db
      .select()
      .from(communityRoomsTable)
      .where(eq(communityRoomsTable.communityId, communityId))
      .orderBy(asc(communityRoomsTable.createdAt))) as CommunityRoomRow[];
  }

  async findRoom(id: string, tx?: AppTransaction): Promise<CommunityRoomRow | null> {
    const queryable = tx ?? this.db;
    const [row] = await queryable
      .select()
      .from(communityRoomsTable)
      .where(eq(communityRoomsTable.id, id));
    return (row as CommunityRoomRow | undefined) ?? null;
  }

  async lockRoom(tx: AppTransaction, id: string): Promise<CommunityRoomRow | null> {
    const [row] = await tx
      .select()
      .from(communityRoomsTable)
      .where(eq(communityRoomsTable.id, id))
      .for('update');
    return (row as CommunityRoomRow | undefined) ?? null;
  }

  async updateRoomTx(
    tx: AppTransaction,
    id: string,
    patch: Partial<{
      status: CommunityRoomStatus;
      activeTableId: string | null;
      activeJoinCode: string | null;
      updatedAt: Date;
    }>,
  ): Promise<void> {
    await tx.update(communityRoomsTable).set(patch).where(eq(communityRoomsTable.id, id));
  }

  /** Cantidad de personas en la lista de espera de varias salas, en una sola consulta. */
  async countWaitlist(
    roomIds: readonly string[],
    tx?: AppTransaction,
  ): Promise<Map<string, number>> {
    if (roomIds.length === 0) return new Map();
    const rows = await (tx ?? this.db)
      .select({ roomId: communityRoomWaitlistTable.roomId, total: count() })
      .from(communityRoomWaitlistTable)
      .where(inArray(communityRoomWaitlistTable.roomId, [...roomIds]))
      .groupBy(communityRoomWaitlistTable.roomId);
    return new Map(rows.map((row) => [row.roomId, Number(row.total)]));
  }

  async enqueueWaitlistTx(
    tx: AppTransaction,
    input: {
      readonly id: string;
      readonly roomId: string;
      readonly userId: string;
      readonly now: Date;
    },
  ): Promise<boolean> {
    const [existing] = await tx
      .select({ id: communityRoomWaitlistTable.id })
      .from(communityRoomWaitlistTable)
      .where(
        and(
          eq(communityRoomWaitlistTable.roomId, input.roomId),
          eq(communityRoomWaitlistTable.userId, input.userId),
        ),
      );
    if (existing !== undefined) return false;
    await tx.insert(communityRoomWaitlistTable).values({
      id: input.id,
      roomId: input.roomId,
      userId: input.userId,
      joinedAt: input.now,
    });
    return true;
  }

  async waitlistPosition(roomId: string, userId: string): Promise<number> {
    const rows = await this.db
      .select({ userId: communityRoomWaitlistTable.userId })
      .from(communityRoomWaitlistTable)
      .where(eq(communityRoomWaitlistTable.roomId, roomId))
      .orderBy(asc(communityRoomWaitlistTable.joinedAt), asc(communityRoomWaitlistTable.id));
    const index = rows.findIndex((row) => row.userId === userId);
    return index < 0 ? 0 : index + 1;
  }

  async clearWaitlistTx(tx: AppTransaction, roomId: string): Promise<void> {
    await tx
      .delete(communityRoomWaitlistTable)
      .where(eq(communityRoomWaitlistTable.roomId, roomId));
  }

  // ------------------------------------------------------------------ equipos

  async insertTeamTx(
    tx: AppTransaction,
    input: {
      readonly id: string;
      readonly name: string;
      readonly mode: TeamMode;
      readonly captainUserId: string;
      readonly communityId: string | null;
      readonly now: Date;
      readonly memberId: string;
    },
  ): Promise<void> {
    await tx.insert(teamsTable).values({
      id: input.id,
      name: input.name,
      mode: input.mode,
      captainUserId: input.captainUserId,
      communityId: input.communityId,
      createdAt: input.now,
      updatedAt: input.now,
    });
    await tx.insert(teamMembersTable).values({
      id: input.memberId,
      teamId: input.id,
      userId: input.captainUserId,
      mode: input.mode,
      joinedAt: input.now,
    });
    await tx.insert(teamStatsTable).values({ teamId: input.id, recomputedAt: input.now });
  }

  async findTeam(id: string, tx?: AppTransaction): Promise<TeamRow | null> {
    const queryable = tx ?? this.db;
    const [row] = await queryable.select().from(teamsTable).where(eq(teamsTable.id, id));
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
    return (await this.db
      .select()
      .from(teamsTable)
      .where(and(...conditions))
      .orderBy(desc(teamsTable.createdAt))
      .limit(input.limit)) as TeamRow[];
  }

  async existsTeamName(
    name: string,
    communityId: string | null,
    excludeId?: string,
  ): Promise<boolean> {
    const conditions = [
      eq(teamsTable.status, 'ACTIVE'),
      sql`lower(${teamsTable.name}) = lower(${name})`,
      communityId === null
        ? isNull(teamsTable.communityId)
        : eq(teamsTable.communityId, communityId),
    ];
    if (excludeId !== undefined) conditions.push(ne(teamsTable.id, excludeId));
    const [row] = await this.db
      .select({ id: teamsTable.id })
      .from(teamsTable)
      .where(and(...conditions))
      .limit(1);
    return row !== undefined;
  }

  async listTeamMembers(teamId: string): Promise<Array<TeamMemberRow & { nickname: string }>> {
    const rows = await this.db
      .select({ member: teamMembersTable, nickname: usersTable.nickname })
      .from(teamMembersTable)
      .leftJoin(usersTable, eq(usersTable.id, teamMembersTable.userId))
      .where(and(eq(teamMembersTable.teamId, teamId), eq(teamMembersTable.isActive, true)))
      .orderBy(asc(teamMembersTable.joinedAt));
    return rows.map((row) => ({
      ...(row.member as TeamMemberRow),
      nickname: row.nickname ?? 'Jugador',
    }));
  }

  async countActiveTeamMembers(teamId: string): Promise<number> {
    const [row] = await this.db
      .select({ total: count() })
      .from(teamMembersTable)
      .where(and(eq(teamMembersTable.teamId, teamId), eq(teamMembersTable.isActive, true)));
    return Number(row?.total ?? 0);
  }

  /** Equipo activo del jugador en ese modo, si ya tiene uno (regla «uno por modo»). */
  async findActiveTeamOfUser(
    userId: string,
    mode: TeamMode,
  ): Promise<{ readonly teamId: string; readonly teamName: string } | null> {
    const [row] = await this.db
      .select({ teamId: teamMembersTable.teamId, name: teamsTable.name })
      .from(teamMembersTable)
      .innerJoin(teamsTable, eq(teamsTable.id, teamMembersTable.teamId))
      .where(
        and(
          eq(teamMembersTable.userId, userId),
          eq(teamMembersTable.mode, mode),
          eq(teamMembersTable.isActive, true),
        ),
      );
    return row === undefined ? null : { teamId: row.teamId, teamName: row.name };
  }

  async addTeamMemberTx(
    tx: AppTransaction,
    input: {
      readonly id: string;
      readonly teamId: string;
      readonly userId: string;
      readonly mode: TeamMode;
      readonly now: Date;
    },
  ): Promise<void> {
    const [existing] = await tx
      .select({ id: teamMembersTable.id })
      .from(teamMembersTable)
      .where(
        and(eq(teamMembersTable.teamId, input.teamId), eq(teamMembersTable.userId, input.userId)),
      );
    if (existing === undefined) {
      await tx.insert(teamMembersTable).values({
        id: input.id,
        teamId: input.teamId,
        userId: input.userId,
        mode: input.mode,
        joinedAt: input.now,
      });
      return;
    }
    await tx
      .update(teamMembersTable)
      .set({ isActive: true, joinedAt: input.now, leftAt: null })
      .where(eq(teamMembersTable.id, existing.id));
  }

  async removeTeamMemberTx(
    tx: AppTransaction,
    input: { readonly teamId: string; readonly userId: string; readonly now: Date },
  ): Promise<boolean> {
    const rows = await tx
      .update(teamMembersTable)
      .set({ isActive: false, leftAt: input.now })
      .where(
        and(
          eq(teamMembersTable.teamId, input.teamId),
          eq(teamMembersTable.userId, input.userId),
          eq(teamMembersTable.isActive, true),
        ),
      )
      .returning({ id: teamMembersTable.id });
    return rows.length > 0;
  }

  async updateTeamTx(
    tx: AppTransaction,
    id: string,
    patch: Partial<{
      name: string;
      status: TeamStatus;
      captainUserId: string;
      disbandedAt: Date | null;
      updatedAt: Date;
    }>,
  ): Promise<void> {
    await tx.update(teamsTable).set(patch).where(eq(teamsTable.id, id));
  }

  async getTeamStats(
    teamId: string,
  ): Promise<{ readonly played: number; readonly won: number; readonly lost: number }> {
    const [row] = await this.db
      .select({
        played: teamStatsTable.played,
        won: teamStatsTable.won,
        lost: teamStatsTable.lost,
      })
      .from(teamStatsTable)
      .where(eq(teamStatsTable.teamId, teamId));
    return { played: row?.played ?? 0, won: row?.won ?? 0, lost: row?.lost ?? 0 };
  }

  // ------------------------------------------------------------------ invitaciones

  async createTeamInvitationTx(
    tx: AppTransaction,
    input: {
      readonly id: string;
      readonly teamId: string;
      readonly invitedUserId: string;
      readonly invitedByUserId: string;
      readonly now: Date;
      readonly expiresAt: Date;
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

  async findPendingTeamInvitation(
    teamId: string,
    invitedUserId: string,
  ): Promise<TeamInvitationRow | null> {
    const [row] = await this.db
      .select()
      .from(teamInvitationsTable)
      .where(
        and(
          eq(teamInvitationsTable.teamId, teamId),
          eq(teamInvitationsTable.invitedUserId, invitedUserId),
          eq(teamInvitationsTable.status, 'PENDING'),
        ),
      );
    return (row as TeamInvitationRow | undefined) ?? null;
  }

  async findTeamInvitation(id: string, tx?: AppTransaction): Promise<TeamInvitationRow | null> {
    const queryable = tx ?? this.db;
    const [row] = await queryable
      .select()
      .from(teamInvitationsTable)
      .where(eq(teamInvitationsTable.id, id));
    return (row as TeamInvitationRow | undefined) ?? null;
  }

  async respondTeamInvitationTx(
    tx: AppTransaction,
    id: string,
    status: 'ACCEPTED' | 'DECLINED' | 'CANCELLED' | 'EXPIRED',
    now: Date,
  ): Promise<boolean> {
    // `WHERE status = 'PENDING'` hace la respuesta idempotente y segura ante concurrencia:
    // dos respuestas simultáneas no pueden aplicar las dos.
    const rows = await tx
      .update(teamInvitationsTable)
      .set({ status, respondedAt: now })
      .where(and(eq(teamInvitationsTable.id, id), eq(teamInvitationsTable.status, 'PENDING')))
      .returning({ id: teamInvitationsTable.id });
    return rows.length > 0;
  }

  async listPendingInvitationsForUser(
    userId: string,
    now: Date,
  ): Promise<
    Array<
      TeamInvitationRow & {
        teamName: string;
        mode: TeamMode;
        invitedByNickname: string;
      }
    >
  > {
    const rows = await this.db
      .select({
        invitation: teamInvitationsTable,
        teamName: teamsTable.name,
        mode: teamsTable.mode,
        inviterNickname: usersTable.nickname,
      })
      .from(teamInvitationsTable)
      .innerJoin(teamsTable, eq(teamsTable.id, teamInvitationsTable.teamId))
      .leftJoin(usersTable, eq(usersTable.id, teamInvitationsTable.invitedByUserId))
      .where(
        and(
          eq(teamInvitationsTable.invitedUserId, userId),
          eq(teamInvitationsTable.status, 'PENDING'),
          gt(teamInvitationsTable.expiresAt, now),
        ),
      )
      .orderBy(desc(teamInvitationsTable.createdAt));
    return rows.map((row) => ({
      ...(row.invitation as TeamInvitationRow),
      teamName: row.teamName,
      mode: row.mode as TeamMode,
      invitedByNickname: row.inviterNickname ?? 'Capitán',
    }));
  }

  /** Marca vencidas las invitaciones pendientes cuyo plazo pasó. Devuelve cuántas. */
  async expirePendingInvitations(now: Date): Promise<number> {
    const rows = await this.db
      .update(teamInvitationsTable)
      .set({ status: 'EXPIRED', respondedAt: now })
      .where(
        and(eq(teamInvitationsTable.status, 'PENDING'), lte(teamInvitationsTable.expiresAt, now)),
      )
      .returning({ id: teamInvitationsTable.id });
    return rows.length;
  }

  // ------------------------------------------------------------------ reportes

  async insertReportTx(
    tx: AppTransaction,
    input: {
      readonly id: string;
      readonly reporterId: string;
      readonly subject: 'COMMUNITY' | 'MEMBER' | 'BULLETIN';
      readonly communityId: string | null;
      readonly bulletinPostId: string | null;
      readonly targetUserId: string | null;
      readonly reasonCode: string;
      readonly details: string | null;
      readonly dedupeKey: string;
      readonly now: Date;
    },
  ): Promise<boolean> {
    const inserted = await tx
      .insert(communityReportsTable)
      .values({
        id: input.id,
        reporterId: input.reporterId,
        subject: input.subject,
        communityId: input.communityId,
        bulletinPostId: input.bulletinPostId,
        targetUserId: input.targetUserId,
        reasonCode: input.reasonCode,
        details: input.details,
        dedupeKey: input.dedupeKey,
        createdAt: input.now,
      })
      .onConflictDoNothing({
        target: [communityReportsTable.reporterId, communityReportsTable.dedupeKey],
      })
      .returning({ id: communityReportsTable.id });
    return inserted.length > 0;
  }

  // ------------------------------------------------------------------ panel de staff

  /**
   * Listado para el panel de moderación.
   *
   * Muestra también las disueltas y las suspendidas, que el jugador no ve. El conteo de
   * reportes abiertos se resuelve con una subconsulta para no traer las filas de reportes.
   */
  async listForAdmin(query: {
    readonly status?: 'ACTIVE' | 'SUSPENDED' | 'DISSOLVED' | undefined;
    readonly search?: string | undefined;
    readonly limit: number;
    readonly ids?: readonly string[] | undefined;
  }): Promise<(CommunityRow & { ownerNickname: string; reportCount: number })[]> {
    const conditions = [];
    if (query.status !== undefined) conditions.push(eq(communitiesTable.status, query.status));
    if (query.search !== undefined && query.search.length > 0) {
      conditions.push(sql`${communitiesTable.name} ILIKE ${`%${query.search}%`}`);
    }
    if (query.ids !== undefined && query.ids.length > 0) {
      conditions.push(inArray(communitiesTable.id, [...query.ids]));
    }

    const reportCount = sql<number>`(
      SELECT COUNT(*)::int FROM ${communityReportsTable} r
       WHERE r.community_id = ${communitiesTable.id} AND r.status = 'OPEN'
    )`;

    const rows = await this.db
      .select({
        id: communitiesTable.id,
        name: communitiesTable.name,
        description: communitiesTable.description,
        tag: communitiesTable.tag,
        visibility: communitiesTable.visibility,
        status: communitiesTable.status,
        ownerId: communitiesTable.ownerId,
        joinCode: communitiesTable.joinCode,
        joinCodeRotatedAt: communitiesTable.joinCodeRotatedAt,
        maxMembers: communitiesTable.maxMembers,
        memberCount: communitiesTable.memberCount,
        suspendedReason: communitiesTable.suspendedReason,
        suspendedAt: communitiesTable.suspendedAt,
        suspendedBy: communitiesTable.suspendedBy,
        dissolvedAt: communitiesTable.dissolvedAt,
        createdAt: communitiesTable.createdAt,
        updatedAt: communitiesTable.updatedAt,
        ownerNickname: sql<string>`COALESCE(${usersTable.nickname}, 'Cuenta eliminada')`,
        reportCount,
      })
      .from(communitiesTable)
      .leftJoin(usersTable, eq(usersTable.id, communitiesTable.ownerId))
      .where(conditions.length > 0 ? and(...conditions) : sql`true`)
      .orderBy(desc(communitiesTable.createdAt))
      .limit(query.limit);
    return rows as (CommunityRow & { ownerNickname: string; reportCount: number })[];
  }

  /** Bitácora de la comunidad, de la más reciente a la más antigua. */
  async listAudit(
    communityId: string,
    limit: number,
  ): Promise<(typeof communityAuditTable.$inferSelect)[]> {
    return this.db
      .select()
      .from(communityAuditTable)
      .where(eq(communityAuditTable.communityId, communityId))
      .orderBy(desc(communityAuditTable.createdAt))
      .limit(limit);
  }

  // ------------------------------------------------------------------ notificaciones

  /**
   * Persiste un aviso social para el jugador. La base tiene único
   * `(usuario, tipo, referencia)`, así que repetir la operación no duplica el aviso.
   * Devuelve el id insertado, o `null` si ya existía.
   */
  async insertSocialNotification(input: {
    readonly id: string;
    readonly userId: string;
    readonly type: string;
    readonly referenceId: string | null;
    readonly payload: Record<string, unknown>;
    readonly now: Date;
  }): Promise<string | null> {
    const inserted = await this.db
      .insert(socialNotificationsTable)
      .values({
        id: input.id,
        userId: input.userId,
        type: input.type as never,
        referenceId: input.referenceId,
        payload: input.payload,
        createdAt: input.now,
      })
      .onConflictDoNothing()
      .returning({ id: socialNotificationsTable.id });
    return inserted[0]?.id ?? null;
  }

  // ------------------------------------------------------------------ auditoría

  async appendAuditTx(
    tx: AppTransaction,
    input: {
      readonly id: string;
      readonly communityId: string;
      readonly actorId: string | null;
      readonly action: string;
      readonly targetUserId?: string | null;
      readonly detail?: Record<string, unknown> | null;
      readonly now: Date;
    },
  ): Promise<void> {
    await tx.insert(communityAuditTable).values({
      id: input.id,
      communityId: input.communityId,
      actorId: input.actorId,
      action: input.action,
      targetUserId: input.targetUserId ?? null,
      detail: input.detail ?? null,
      createdAt: input.now,
    });
  }

  // ------------------------------------------------------------------ clasificación

  /**
   * Clasificación interna derivada de partidas reales.
   *
   * Sólo cuentan las partidas **terminadas** en las que participaron dos o más miembros
   * activos de la comunidad y que se jugaron dentro de la ventana. El resultado se arma
   * por miembro: una partida de `1v1` da una victoria y una derrota; las de `2v2` y `3v3`
   * cuentan para los dos equipos, tal como quedó registrado en `match_players.winningTeam`.
   *
   * No hay puntaje que venga del cliente: si un dato no está en `matches`, no existe.
   */
  async standings(input: {
    readonly communityId: string;
    readonly since: Date;
    readonly limit: number;
  }): Promise<CommunityStandingRow[]> {
    // Columnas reales del esquema: `matches.ended_at` marca la partida terminada (no hay
    // `status`/`completed_at`) y el resultado por asiento está en `match_players.outcome`
    // (no hay `winning_team`). Se usan esos datos y nada más: si no están persistidos, no
    // cuentan.
    const rows = (await this.db.execute(sql`
      WITH members AS (
        SELECT user_id
          FROM community_members
         WHERE community_id = ${input.communityId}
           AND status = 'ACTIVE'
      ),
      played AS (
        SELECT mp.user_id,
               m.id AS match_id,
               CASE WHEN mp.outcome = 'WIN' THEN 1 ELSE 0 END AS won,
               CASE WHEN mp.outcome = 'LOSS' THEN 1 ELSE 0 END AS lost
          FROM match_players mp
          JOIN matches m ON m.id = mp.match_id
          JOIN members me ON me.user_id = mp.user_id
         WHERE m.ended_at IS NOT NULL
           AND m.ended_at >= ${input.since}
           AND m.is_practice = false
           AND m.has_bots = false
           -- Sólo partidas entre miembros de esta comunidad: si jugó contra alguien de
           -- afuera, no es un resultado interno y no debe mover esta tabla.
           AND NOT EXISTS (
             SELECT 1 FROM match_players other
              WHERE other.match_id = mp.match_id
                AND NOT EXISTS (SELECT 1 FROM members om WHERE om.user_id = other.user_id)
           )
      )
      SELECT p.user_id,
             COALESCE(pr.nickname, 'Jugador') AS nickname,
             COUNT(DISTINCT p.match_id)::int AS played,
             SUM(p.won)::int AS won,
             SUM(p.lost)::int AS lost
        FROM played p
        LEFT JOIN users pr ON pr.id = p.user_id
       GROUP BY p.user_id, pr.nickname
       ORDER BY SUM(p.won) DESC, COUNT(DISTINCT p.match_id) DESC, pr.nickname ASC
       LIMIT ${input.limit}
    `)) as { rows?: unknown[] };
    return (rows.rows ?? []) as unknown as CommunityStandingRow[];
  }
}
