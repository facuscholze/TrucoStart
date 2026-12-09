import { Inject, Injectable } from '@nestjs/common';
import type { RuleSet } from '@truco/engine';
import {
  teamForSeat,
  type GameMode,
  type ListTablesQuery,
  type RoomAdmission,
  type RulesetCode,
  type TableEntry,
  type TableVisibility,
  generateUuidV7,
} from '@truco/shared';
import { and, asc, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { DomainApiException } from '../../common/api-exception.js';
import { type AppDatabase, DRIZZLE_DB } from '../../db/database.provider.js';
import {
  friendshipsTable,
  leagueMatchesTable,
  leaguesTable,
  rulesetsTable,
  sanctionsTable,
  socialInvitationsTable,
  socialNotificationsTable,
  tableSeatsTable,
  tablesTable,
  tournamentMatchesTable,
  tournamentsTable,
  userBlocksTable,
  usersTable,
} from '../../db/schema/index.js';
import { generateJoinCode } from './join-code.js';
import {
  maxSeatsForMode,
  tableEntryAccess,
  type TableAggregate,
  type TableRow,
} from './lobby-row-mapper.js';

export interface InitialSeatParticipant {
  readonly userId: string;
  readonly nickname: string;
  readonly seat: number;
}

export type LeaveTableOutcome =
  | {
      readonly kind: 'LEFT';
      readonly aggregate: TableAggregate;
      readonly newOwnerNickname: string;
      /** `joined_at` de la fila borrada: el game-server libera sólo ese asiento (ISSUE-058). */
      readonly leftJoinedAtMs: number;
    }
  | { readonly kind: 'CLOSED'; readonly tableId: string; readonly visibility: TableVisibility };

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { code?: unknown; cause?: { code?: unknown } };
  return candidate.code === '23505' || candidate.cause?.code === '23505';
}

@Injectable()
export class LobbyRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: AppDatabase) {}

  async ensureRulesetRow(
    ruleset: RuleSet,
  ): Promise<{ readonly id: string; readonly code: string }> {
    await this.db
      .insert(rulesetsTable)
      .values({
        id: generateUuidV7(),
        code: ruleset.code,
        version: ruleset.version,
        config: ruleset as unknown as Record<string, unknown>,
      })
      .onConflictDoNothing({ target: rulesetsTable.code });

    const rows = await this.db
      .select({ id: rulesetsTable.id, code: rulesetsTable.code })
      .from(rulesetsTable)
      .where(eq(rulesetsTable.code, ruleset.code))
      .limit(1);

    if (!rows[0]) {
      throw new Error(`No se pudo resolver el ruleset '${ruleset.code}' en PostgreSQL.`);
    }
    return rows[0];
  }

  async findActiveSeatForUser(userId: string): Promise<{
    readonly tableId: string;
    readonly seat: number;
    readonly team: number;
  } | null> {
    const rows = await this.db
      .select({
        tableId: tableSeatsTable.tableId,
        seat: tableSeatsTable.seat,
        team: tableSeatsTable.team,
      })
      .from(tableSeatsTable)
      .where(and(eq(tableSeatsTable.userId, userId), eq(tableSeatsTable.isActive, true)))
      .limit(1);
    return rows[0] ?? null;
  }

  async createTableWithSeatsTx(input: {
    readonly tableId: string;
    readonly ownerId: string;
    readonly mode: GameMode;
    readonly visibility: TableVisibility;
    readonly admission: RoomAdmission;
    readonly rulesetId: string;
    readonly rulesetCode: RulesetCode;
    readonly targetScore: 15 | 30;
    readonly florEnabled: boolean;
    readonly turnTimeoutMs: number;
    readonly now: Date;
    readonly expiresAt: Date;
    readonly participants: readonly InitialSeatParticipant[];
    readonly entry: TableEntry;
    readonly isPractice?: boolean;
    readonly isCompetitive?: boolean;
  }): Promise<TableAggregate> {
    return this.db.transaction(async (tx) => {
      const participantIds = input.participants.map((p) => p.userId);
      const existingActive = await tx
        .select({ userId: tableSeatsTable.userId, tableId: tableSeatsTable.tableId })
        .from(tableSeatsTable)
        .where(
          and(inArray(tableSeatsTable.userId, participantIds), eq(tableSeatsTable.isActive, true)),
        )
        .limit(1);

      if (existingActive[0]) {
        throw new DomainApiException(
          409,
          'CONFLICT',
          'Ya participás de una mesa o partida activa. Finalizala o salí antes de abrir otra.',
          { reason: 'ALREADY_IN_ACTIVE_TABLE', activeTableId: existingActive[0].tableId },
        );
      }

      let insertedRow: TableRow | null = null;
      for (let attempt = 0; attempt < 6; attempt++) {
        const joinCode = input.entry === 'BY_CODE' ? generateJoinCode() : null;
        if (joinCode) {
          const existingCode = await tx
            .select({ id: tablesTable.id })
            .from(tablesTable)
            .where(eq(tablesTable.joinCode, joinCode))
            .limit(1);
          if (existingCode[0]) continue;
        }

        const inserted = await tx
          .insert(tablesTable)
          .values({
            id: input.tableId,
            ownerId: input.ownerId,
            mode: input.mode,
            rulesetId: input.rulesetId,
            rulesetCode: input.rulesetCode,
            targetScore: input.targetScore,
            florEnabled: input.florEnabled,
            turnTimeoutMs: input.turnTimeoutMs,
            visibility: input.visibility,
            admission: input.admission,
            joinCode,
            status: 'WAITING',
            isPractice: input.isPractice ?? false,
            isCompetitive: input.isCompetitive ?? false,
            expiresAt: input.expiresAt,
            createdAt: input.now,
            updatedAt: input.now,
          })
          .returning();
        insertedRow = inserted[0]!;
        break;
      }

      if (!insertedRow) {
        throw new Error('No fue posible asignar un joinCode único tras múltiples intentos.');
      }

      try {
        const seatValues = input.participants.map((p) => ({
          tableId: input.tableId,
          seat: p.seat,
          team: teamForSeat(input.mode, p.seat),
          userId: p.userId,
          nickname: p.nickname,
          isActive: true,
          joinedAt: input.now,
        }));
        const seats = await tx.insert(tableSeatsTable).values(seatValues).returning();
        return { row: insertedRow, activeSeats: seats };
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new DomainApiException(
            409,
            'CONFLICT',
            'Ya participás de una mesa o partida activa.',
            { reason: 'ALREADY_IN_ACTIVE_TABLE' },
          );
        }
        throw err;
      }
    });
  }

  async rollbackCreatedTable(tableId: string): Promise<void> {
    await this.db.delete(tablesTable).where(eq(tablesTable.id, tableId));
  }

  /**
   * Mueve el vencimiento de una mesa ya creada.
   *
   * Lo usa la reprogramación de ligas: si el plazo de la partida se extiende y la mesa no, la
   * mesa se cerraría con el plazo viejo y la reprogramación no serviría de nada. No cambia el
   * estado de la mesa ni sus asientos: sólo cuándo expira.
   */
  async extendTableExpiry(tableId: string, expiresAt: Date): Promise<void> {
    await this.db
      .update(tablesTable)
      .set({ expiresAt, updatedAt: new Date() })
      .where(eq(tablesTable.id, tableId));
  }

  async findSeatTicketFacts(
    tableId: string,
    userId: string,
  ): Promise<{
    readonly admission: RoomAdmission;
    readonly seat: {
      readonly seat: number;
      readonly isActive: boolean;
      readonly joinedAt: Date;
    } | null;
  } | null> {
    const [row] = await this.db
      .select({
        admission: tablesTable.admission,
        seat: tableSeatsTable.seat,
        isActive: tableSeatsTable.isActive,
        joinedAt: tableSeatsTable.joinedAt,
      })
      .from(tablesTable)
      .leftJoin(
        tableSeatsTable,
        and(eq(tableSeatsTable.tableId, tablesTable.id), eq(tableSeatsTable.userId, userId)),
      )
      .where(eq(tablesTable.id, tableId))
      .limit(1);
    if (!row) return null;
    return {
      admission: row.admission,
      seat:
        row.seat === null || row.isActive === null || row.joinedAt === null
          ? null
          : { seat: row.seat, isActive: row.isActive, joinedAt: row.joinedAt },
    };
  }

  async getTableWithSeats(tableId: string): Promise<TableAggregate | null> {
    const rows = await this.db
      .select()
      .from(tablesTable)
      .where(eq(tablesTable.id, tableId))
      .limit(1);
    if (!rows[0]) return null;

    const seats = await this.db
      .select()
      .from(tableSeatsTable)
      .where(and(eq(tableSeatsTable.tableId, tableId), eq(tableSeatsTable.isActive, true)))
      .orderBy(asc(tableSeatsTable.seat));

    return { row: rows[0], activeSeats: seats };
  }

  /**
   * Cruce de torneo que se juega en esta mesa, si lo hay (M10c).
   *
   * El vínculo sala↔cruce vive acá y no en el `game-server`: `RoomProvisionSpec` es `.strict()` y
   * no lleva torneo ni liga, justamente para que el servidor de juego no tenga que decidir
   * políticas de competencia. Se consulta con el id de la mesa, que es el mismo `roomId`.
   */
  async findTournamentMatchByRoomId(
    roomId: string,
  ): Promise<{ readonly tournamentId: string } | null> {
    const [row] = await this.db
      .select({ tournamentId: tournamentMatchesTable.tournamentId })
      .from(tournamentMatchesTable)
      .where(eq(tournamentMatchesTable.roomId, roomId))
      .limit(1);
    return row ?? null;
  }

  /** Visibilidad del torneo: los oficiales se retransmiten, los privados no. */
  async findTournamentVisibility(
    tournamentId: string,
  ): Promise<{ readonly visibility: 'OFFICIAL' | 'PRIVATE' } | null> {
    const [row] = await this.db
      .select({ visibility: tournamentsTable.visibility })
      .from(tournamentsTable)
      .where(eq(tournamentsTable.id, tournamentId))
      .limit(1);
    return row ? { visibility: row.visibility } : null;
  }

  /** Liga de la partida que se juega en esta mesa, si la hay (M10c). */
  async findLeagueMatchByRoomId(roomId: string): Promise<{ readonly leagueId: string } | null> {
    const [row] = await this.db
      .select({ leagueId: leagueMatchesTable.leagueId })
      .from(leagueMatchesTable)
      .where(eq(leagueMatchesTable.roomId, roomId))
      .limit(1);
    return row ?? null;
  }

  /** ¿La liga es oficial? Sólo las oficiales se retransmiten. */
  async isLeagueOfficial(leagueId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ official: leaguesTable.official })
      .from(leaguesTable)
      .where(eq(leaguesTable.id, leagueId))
      .limit(1);
    return row?.official ?? false;
  }

  /**
   * ¿La cuenta está sancionada (suspensión o ban vigente)? Un sancionado no mira: si no puede
   * jugar, tampoco puede sentarse a espiar la partida de otros.
   */
  async hasEffectiveSpectatorSanction(userId: string, now: Date): Promise<boolean> {
    const [row] = await this.db
      .select({ id: sanctionsTable.id })
      .from(sanctionsTable)
      .where(
        and(
          eq(sanctionsTable.userId, userId),
          isNull(sanctionsTable.revokedAt),
          or(isNull(sanctionsTable.expiresAt), gt(sanctionsTable.expiresAt, now)),
          inArray(sanctionsTable.type, ['SUSPEND', 'BAN']),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /** ¿A bloqueó a B o B bloqueó a A? Se usa para no mostrarle a alguien una mesa que no debe ver. */
  async isBlockedEitherDirection(userA: string, userB: string): Promise<boolean> {
    const [row] = await this.db
      .select({ blockerId: userBlocksTable.blockerId })
      .from(userBlocksTable)
      .where(
        or(
          and(eq(userBlocksTable.blockerId, userA), eq(userBlocksTable.blockedId, userB)),
          and(eq(userBlocksTable.blockerId, userB), eq(userBlocksTable.blockedId, userA)),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  async findTableIdByJoinCode(normalizedCode: string): Promise<string | null> {
    const rows = await this.db
      .select({ id: tablesTable.id })
      .from(tablesTable)
      .where(eq(tablesTable.joinCode, normalizedCode))
      .limit(1);
    return rows[0]?.id ?? null;
  }

  async listPublicTables(query: ListTablesQuery): Promise<TableAggregate[]> {
    const conditions = [eq(tablesTable.visibility, 'PUBLIC')];

    if (query.status) {
      conditions.push(eq(tablesTable.status, query.status));
    } else {
      conditions.push(inArray(tablesTable.status, ['WAITING', 'IN_GAME']));
    }
    if (query.mode) {
      conditions.push(eq(tablesTable.mode, query.mode));
    }
    if (query.targetScore !== undefined) {
      conditions.push(eq(tablesTable.targetScore, query.targetScore));
    }
    if (query.flor !== undefined) {
      conditions.push(eq(tablesTable.florEnabled, query.flor));
    }
    if (query.rulesetCode) {
      conditions.push(eq(tablesTable.rulesetCode, query.rulesetCode));
    }

    const tableRows = await this.db
      .select()
      .from(tablesTable)
      .where(and(...conditions))
      .orderBy(desc(tablesTable.createdAt))
      .limit(query.limit);

    if (tableRows.length === 0) return [];

    const ids = tableRows.map((r) => r.id);
    const allSeats = await this.db
      .select()
      .from(tableSeatsTable)
      .where(and(inArray(tableSeatsTable.tableId, ids), eq(tableSeatsTable.isActive, true)))
      .orderBy(asc(tableSeatsTable.seat));

    const seatsByTable = new Map<string, (typeof allSeats)[number][]>();
    for (const s of allSeats) {
      const arr = seatsByTable.get(s.tableId) ?? [];
      arr.push(s);
      seatsByTable.set(s.tableId, arr);
    }

    return tableRows.map((row) => ({
      row,
      activeSeats: seatsByTable.get(row.id) ?? [],
    }));
  }

  async acceptSocialTableInvitationTx(input: {
    readonly invitationId: string;
    readonly recipientId: string;
    readonly nickname: string;
    readonly now: Date;
    readonly tableTtlMs: number;
  }): Promise<
    | { readonly kind: 'JOINED'; readonly aggregate: TableAggregate }
    | { readonly kind: 'EXPIRED' }
    | { readonly kind: 'CANCELLED' }
  > {
    return this.db.transaction(async (tx) => {
      const [candidate] = await tx
        .select()
        .from(socialInvitationsTable)
        .where(
          and(
            eq(socialInvitationsTable.id, input.invitationId),
            eq(socialInvitationsTable.recipientId, input.recipientId),
          ),
        )
        .limit(1);
      if (!candidate || candidate.kind !== 'TABLE') {
        throw new DomainApiException(404, 'NOT_FOUND', 'Invitación de mesa no encontrada.');
      }
      const low =
        candidate.senderId < candidate.recipientId ? candidate.senderId : candidate.recipientId;
      const high =
        candidate.senderId < candidate.recipientId ? candidate.recipientId : candidate.senderId;
      const pair = await tx
        .select({ id: usersTable.id, status: usersTable.status, deletedAt: usersTable.deletedAt })
        .from(usersTable)
        .where(inArray(usersTable.id, [low, high]))
        .orderBy(asc(usersTable.id))
        .for('update');
      if (
        pair.length !== 2 ||
        pair.some((user) => user.status !== 'ACTIVE' || user.deletedAt !== null)
      ) {
        throw new DomainApiException(
          403,
          'FORBIDDEN',
          'Una de las cuentas no puede aceptar esta invitación.',
        );
      }
      const [sanction] = await tx
        .select({ id: sanctionsTable.id })
        .from(sanctionsTable)
        .where(
          and(
            inArray(sanctionsTable.userId, [low, high]),
            isNull(sanctionsTable.revokedAt),
            or(isNull(sanctionsTable.expiresAt), gt(sanctionsTable.expiresAt, input.now)),
            inArray(sanctionsTable.type, ['MUTE', 'SUSPEND', 'BAN']),
          ),
        )
        .limit(1);
      if (sanction)
        throw new DomainApiException(403, 'FORBIDDEN', 'Una de las cuentas está sancionada.');

      const [invitation] = await tx
        .select()
        .from(socialInvitationsTable)
        .where(
          and(
            eq(socialInvitationsTable.id, input.invitationId),
            eq(socialInvitationsTable.recipientId, input.recipientId),
          ),
        )
        .for('update');
      if (
        !invitation ||
        invitation.kind !== 'TABLE' ||
        invitation.senderId !== candidate.senderId
      ) {
        throw new DomainApiException(404, 'NOT_FOUND', 'Invitación de mesa no encontrada.');
      }

      if (invitation.status === 'ACCEPTED') {
        const [tableRow] = await tx
          .select()
          .from(tablesTable)
          .where(eq(tablesTable.id, invitation.tableId!))
          .limit(1);
        const seats = tableRow
          ? await tx
              .select()
              .from(tableSeatsTable)
              .where(
                and(eq(tableSeatsTable.tableId, tableRow.id), eq(tableSeatsTable.isActive, true)),
              )
              .orderBy(asc(tableSeatsTable.seat))
          : [];
        if (tableRow && seats.some((seat) => seat.userId === input.recipientId)) {
          return { kind: 'JOINED', aggregate: { row: tableRow, activeSeats: seats } };
        }
        throw new DomainApiException(409, 'CONFLICT', 'La invitación ya fue utilizada.');
      }
      if (invitation.status !== 'PENDING') {
        throw new DomainApiException(409, 'CONFLICT', 'La invitación ya no está pendiente.');
      }
      if (invitation.expiresAt.getTime() <= input.now.getTime()) {
        await tx
          .update(socialInvitationsTable)
          .set({ status: 'EXPIRED', updatedAt: input.now })
          .where(eq(socialInvitationsTable.id, invitation.id));
        return { kind: 'EXPIRED' };
      }

      const [friendship] = await tx
        .select({ id: friendshipsTable.id })
        .from(friendshipsTable)
        .where(
          and(
            eq(friendshipsTable.userLow, low),
            eq(friendshipsTable.userHigh, high),
            eq(friendshipsTable.status, 'ACCEPTED'),
          ),
        )
        .limit(1);
      const [block] = await tx
        .select({ blockerId: userBlocksTable.blockerId })
        .from(userBlocksTable)
        .where(
          or(
            and(
              eq(userBlocksTable.blockerId, invitation.senderId),
              eq(userBlocksTable.blockedId, invitation.recipientId),
            ),
            and(
              eq(userBlocksTable.blockerId, invitation.recipientId),
              eq(userBlocksTable.blockedId, invitation.senderId),
            ),
          ),
        )
        .limit(1);
      if (!friendship || block) {
        await tx
          .update(socialInvitationsTable)
          .set({ status: 'CANCELLED', updatedAt: input.now })
          .where(eq(socialInvitationsTable.id, invitation.id));
        return { kind: 'CANCELLED' };
      }

      const [tableRow] = await tx
        .select()
        .from(tablesTable)
        .where(eq(tablesTable.id, invitation.tableId!))
        .for('update');
      if (!tableRow || tableRow.isPractice) {
        throw new DomainApiException(404, 'NOT_FOUND', 'La mesa ya no está disponible.');
      }
      if (tableEntryAccess(tableRow).entry !== 'BY_CODE') {
        await tx
          .update(socialInvitationsTable)
          .set({ status: 'CANCELLED', updatedAt: input.now })
          .where(eq(socialInvitationsTable.id, invitation.id));
        return { kind: 'CANCELLED' };
      }
      if (tableRow.status === 'WAITING' && tableRow.expiresAt.getTime() <= input.now.getTime()) {
        await tx
          .update(tablesTable)
          .set({ status: 'EXPIRED', closedReason: 'TTL_EXPIRED', updatedAt: input.now })
          .where(eq(tablesTable.id, tableRow.id));
        await tx
          .update(socialInvitationsTable)
          .set({ status: 'EXPIRED', updatedAt: input.now })
          .where(eq(socialInvitationsTable.id, invitation.id));
        return { kind: 'EXPIRED' };
      }
      if (tableRow.status !== 'WAITING') {
        throw new DomainApiException(409, 'INVALID_STATE', 'La mesa ya inició o fue cerrada.');
      }
      const activeSeats = await tx
        .select()
        .from(tableSeatsTable)
        .where(and(eq(tableSeatsTable.tableId, tableRow.id), eq(tableSeatsTable.isActive, true)))
        .orderBy(asc(tableSeatsTable.seat));
      if (activeSeats.some((seat) => seat.userId === input.recipientId)) {
        await tx
          .update(socialInvitationsTable)
          .set({ status: 'ACCEPTED', acceptedAt: input.now, updatedAt: input.now })
          .where(eq(socialInvitationsTable.id, invitation.id));
        return { kind: 'JOINED', aggregate: { row: tableRow, activeSeats } };
      }
      const [otherTable] = await tx
        .select({ tableId: tableSeatsTable.tableId })
        .from(tableSeatsTable)
        .where(
          and(eq(tableSeatsTable.userId, input.recipientId), eq(tableSeatsTable.isActive, true)),
        )
        .limit(1);
      if (otherTable) {
        throw new DomainApiException(409, 'CONFLICT', 'Ya participás de otra mesa activa.');
      }
      const maxSeats = maxSeatsForMode(tableRow.mode);
      if (activeSeats.length >= maxSeats) {
        throw new DomainApiException(409, 'ROOM_FULL', 'La mesa acaba de completarse.');
      }
      const occupied = new Set(activeSeats.map((seat) => seat.seat));
      let seat = 0;
      while (occupied.has(seat) && seat < maxSeats) seat++;
      if (seat >= maxSeats)
        throw new DomainApiException(409, 'ROOM_FULL', 'La mesa acaba de completarse.');
      const [insertedSeat] = await tx
        .insert(tableSeatsTable)
        .values({
          tableId: tableRow.id,
          seat,
          team: teamForSeat(tableRow.mode, seat),
          userId: input.recipientId,
          nickname: input.nickname,
          isActive: true,
          joinedAt: input.now,
        })
        .returning();
      const [updatedTable] = await tx
        .update(tablesTable)
        .set({ updatedAt: input.now, expiresAt: new Date(input.now.getTime() + input.tableTtlMs) })
        .where(eq(tablesTable.id, tableRow.id))
        .returning();
      await tx
        .update(socialInvitationsTable)
        .set({ status: 'ACCEPTED', acceptedAt: input.now, updatedAt: input.now })
        .where(
          and(
            eq(socialInvitationsTable.id, invitation.id),
            eq(socialInvitationsTable.status, 'PENDING'),
          ),
        );
      return {
        kind: 'JOINED',
        aggregate: {
          row: updatedTable!,
          activeSeats: [...activeSeats, insertedSeat!].sort((a, b) => a.seat - b.seat),
        },
      };
    });
  }

  async acceptSocialChallengeAndCreateTableTx(input: {
    readonly invitationId: string;
    readonly senderId: string;
    readonly recipientId: string;
    readonly recipientNickname: string;
    readonly rulesetId: string;
    readonly rulesetCode: RulesetCode;
    readonly targetScore: 15 | 30;
    readonly florEnabled: boolean;
    readonly turnTimeoutMs: number;
    readonly now: Date;
    readonly expiresAt: Date;
  }): Promise<
    | { readonly kind: 'CREATED'; readonly aggregate: TableAggregate }
    | { readonly kind: 'EXPIRED' }
    | { readonly kind: 'CANCELLED' }
  > {
    return this.db.transaction(async (tx) => {
      const [candidate] = await tx
        .select()
        .from(socialInvitationsTable)
        .where(
          and(
            eq(socialInvitationsTable.id, input.invitationId),
            eq(socialInvitationsTable.recipientId, input.recipientId),
          ),
        )
        .limit(1);
      if (!candidate || candidate.kind !== 'CHALLENGE' || candidate.senderId !== input.senderId) {
        throw new DomainApiException(404, 'NOT_FOUND', 'Desafío no encontrado.');
      }
      const low =
        candidate.senderId < candidate.recipientId ? candidate.senderId : candidate.recipientId;
      const high =
        candidate.senderId < candidate.recipientId ? candidate.recipientId : candidate.senderId;
      const pair = await tx
        .select({
          id: usersTable.id,
          nickname: usersTable.nickname,
          status: usersTable.status,
          deletedAt: usersTable.deletedAt,
        })
        .from(usersTable)
        .where(inArray(usersTable.id, [low, high]))
        .orderBy(asc(usersTable.id))
        .for('update');
      if (
        pair.length !== 2 ||
        pair.some((user) => user.status !== 'ACTIVE' || user.deletedAt !== null)
      ) {
        throw new DomainApiException(
          403,
          'FORBIDDEN',
          'Una de las cuentas no puede aceptar el desafío.',
        );
      }
      const [activeSanction] = await tx
        .select({ id: sanctionsTable.id })
        .from(sanctionsTable)
        .where(
          and(
            inArray(sanctionsTable.userId, [low, high]),
            isNull(sanctionsTable.revokedAt),
            or(isNull(sanctionsTable.expiresAt), gt(sanctionsTable.expiresAt, input.now)),
            inArray(sanctionsTable.type, ['MUTE', 'SUSPEND', 'BAN']),
          ),
        )
        .limit(1);
      if (activeSanction)
        throw new DomainApiException(403, 'FORBIDDEN', 'Una de las cuentas está sancionada.');
      const [invitation] = await tx
        .select()
        .from(socialInvitationsTable)
        .where(
          and(
            eq(socialInvitationsTable.id, input.invitationId),
            eq(socialInvitationsTable.recipientId, input.recipientId),
          ),
        )
        .for('update');
      if (
        !invitation ||
        invitation.kind !== 'CHALLENGE' ||
        invitation.senderId !== input.senderId ||
        invitation.mode !== '1v1' ||
        invitation.rulesetCode !== input.rulesetCode
      ) {
        throw new DomainApiException(404, 'NOT_FOUND', 'Desafío no encontrado.');
      }
      if (invitation.status !== 'PENDING') {
        throw new DomainApiException(409, 'CONFLICT', 'El desafío ya fue utilizado o respondido.');
      }
      if (invitation.expiresAt.getTime() <= input.now.getTime()) {
        await tx
          .update(socialInvitationsTable)
          .set({ status: 'EXPIRED', updatedAt: input.now })
          .where(eq(socialInvitationsTable.id, invitation.id));
        return { kind: 'EXPIRED' };
      }
      const [block] = await tx
        .select({ blockerId: userBlocksTable.blockerId })
        .from(userBlocksTable)
        .where(
          or(
            and(
              eq(userBlocksTable.blockerId, invitation.senderId),
              eq(userBlocksTable.blockedId, invitation.recipientId),
            ),
            and(
              eq(userBlocksTable.blockerId, invitation.recipientId),
              eq(userBlocksTable.blockedId, invitation.senderId),
            ),
          ),
        )
        .limit(1);
      const [friendship] = await tx
        .select({ id: friendshipsTable.id })
        .from(friendshipsTable)
        .where(
          and(
            eq(friendshipsTable.userLow, low),
            eq(friendshipsTable.userHigh, high),
            eq(friendshipsTable.status, 'ACCEPTED'),
          ),
        )
        .limit(1);
      if (block || !friendship) {
        await tx
          .update(socialInvitationsTable)
          .set({ status: 'CANCELLED', updatedAt: input.now })
          .where(eq(socialInvitationsTable.id, invitation.id));
        return { kind: 'CANCELLED' };
      }

      const [activeSeat] = await tx
        .select({ userId: tableSeatsTable.userId, tableId: tableSeatsTable.tableId })
        .from(tableSeatsTable)
        .where(
          and(inArray(tableSeatsTable.userId, [low, high]), eq(tableSeatsTable.isActive, true)),
        )
        .limit(1);
      if (activeSeat)
        throw new DomainApiException(409, 'CONFLICT', 'Uno de los jugadores ya está en otra mesa.');

      const tableId = generateUuidV7(input.now.getTime());
      const [sender] = pair.filter((user) => user.id === invitation.senderId);
      const senderNickname = sender?.nickname ?? 'Jugador';
      const [tableRow] = await tx
        .insert(tablesTable)
        .values({
          id: tableId,
          ownerId: invitation.senderId,
          mode: '1v1',
          rulesetId: input.rulesetId,
          rulesetCode: input.rulesetCode,
          targetScore: input.targetScore,
          florEnabled: input.florEnabled,
          turnTimeoutMs: input.turnTimeoutMs,
          visibility: 'PRIVATE',
          admission: 'GRANT_REQUIRED',
          joinCode: generateJoinCode(),
          status: 'WAITING',
          isPractice: false,
          expiresAt: input.expiresAt,
          createdAt: input.now,
          updatedAt: input.now,
        })
        .returning();
      const participants = [
        { userId: invitation.senderId, nickname: senderNickname, seat: 0, team: 0 },
        { userId: invitation.recipientId, nickname: input.recipientNickname, seat: 1, team: 1 },
      ];
      const seats = await tx
        .insert(tableSeatsTable)
        .values(
          participants.map((participant) => ({
            ...participant,
            tableId,
            isActive: true,
            joinedAt: input.now,
          })),
        )
        .returning();
      await tx
        .update(socialInvitationsTable)
        .set({ status: 'ACCEPTED', acceptedAt: input.now, updatedAt: input.now })
        .where(
          and(
            eq(socialInvitationsTable.id, invitation.id),
            eq(socialInvitationsTable.status, 'PENDING'),
          ),
        );
      return { kind: 'CREATED', aggregate: { row: tableRow!, activeSeats: seats } };
    });
  }

  async resetAcceptedChallenge(
    invitationId: string,
    recipientId: string,
    now: Date,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(socialInvitationsTable)
        .set({ status: 'PENDING', acceptedAt: null, updatedAt: now })
        .where(
          and(
            eq(socialInvitationsTable.id, invitationId),
            eq(socialInvitationsTable.recipientId, recipientId),
            eq(socialInvitationsTable.kind, 'CHALLENGE'),
            eq(socialInvitationsTable.status, 'ACCEPTED'),
          ),
        );
      await tx
        .delete(socialNotificationsTable)
        .where(
          and(
            eq(socialNotificationsTable.referenceId, invitationId),
            inArray(socialNotificationsTable.type, ['CHALLENGE_ACCEPTED']),
          ),
        );
    });
  }

  async joinTableAtomicallyTx(input: {
    readonly tableId: string;
    readonly userId: string;
    readonly nickname: string;
    readonly preferredSeat?: number | undefined;
    readonly now: Date;
    readonly tableTtlMs: number;
    readonly requirePublicVisibility: boolean;
  }): Promise<TableAggregate> {
    return this.db.transaction(async (tx) => {
      // Bloqueo pesimista sobre la fila de la mesa para serializar ingresos concurrentes al último asiento
      const locked = await tx
        .select()
        .from(tablesTable)
        .where(eq(tablesTable.id, input.tableId))
        .for('update');

      const tableRow = locked[0];
      if (!tableRow || tableEntryAccess(tableRow).entry !== 'BY_CODE') {
        throw new DomainApiException(404, 'NOT_FOUND', 'La mesa solicitada no existe.', {
          reason: 'TABLE_NOT_FOUND',
        });
      }

      if (tableRow.status === 'WAITING' && tableRow.expiresAt.getTime() <= input.now.getTime()) {
        await tx
          .update(tablesTable)
          .set({ status: 'EXPIRED', closedReason: 'TTL_EXPIRED', updatedAt: input.now })
          .where(eq(tablesTable.id, tableRow.id));
        await tx
          .update(tableSeatsTable)
          .set({ isActive: false })
          .where(eq(tableSeatsTable.tableId, tableRow.id));
        throw new DomainApiException(
          410,
          'INVALID_STATE',
          'Esta mesa expiró por inactividad antes de que pudieras unirte.',
          { reason: 'TABLE_EXPIRED' },
        );
      }

      if (tableRow.status === 'IN_GAME') {
        throw new DomainApiException(
          409,
          'INVALID_STATE',
          'La partida en esta mesa ya está en curso.',
          { reason: 'TABLE_ALREADY_STARTED' },
        );
      }
      if (tableRow.status !== 'WAITING') {
        throw new DomainApiException(
          409,
          'INVALID_STATE',
          'Esta mesa ya fue cerrada o finalizada.',
          { reason: 'TABLE_CLOSED' },
        );
      }

      const activeSeats = await tx
        .select()
        .from(tableSeatsTable)
        .where(and(eq(tableSeatsTable.tableId, tableRow.id), eq(tableSeatsTable.isActive, true)))
        .orderBy(asc(tableSeatsTable.seat));

      if (activeSeats.some((s) => s.userId === input.userId)) {
        return { row: tableRow, activeSeats };
      }

      if (input.requirePublicVisibility && tableRow.visibility !== 'PUBLIC') {
        throw new DomainApiException(
          403,
          'FORBIDDEN',
          'Las mesas privadas requieren código o enlace de invitación firmado.',
          { reason: 'PRIVATE_TABLE_REQUIRES_INVITE' },
        );
      }

      const otherSeat = await tx
        .select({ tableId: tableSeatsTable.tableId })
        .from(tableSeatsTable)
        .where(and(eq(tableSeatsTable.userId, input.userId), eq(tableSeatsTable.isActive, true)))
        .limit(1);

      if (otherSeat[0]) {
        throw new DomainApiException(
          409,
          'CONFLICT',
          'Ya participás de otra mesa o partida activa.',
          { reason: 'ALREADY_IN_ACTIVE_TABLE', activeTableId: otherSeat[0].tableId },
        );
      }

      const maxSeats = maxSeatsForMode(tableRow.mode);
      if (activeSeats.length >= maxSeats) {
        throw new DomainApiException(
          409,
          'ROOM_FULL',
          'La mesa acaba de completarse; no quedan asientos libres.',
          { reason: 'TABLE_FULL' },
        );
      }

      const occupiedSet = new Set(activeSeats.map((s) => s.seat));
      let nextSeat = -1;
      if (
        input.preferredSeat !== undefined &&
        input.preferredSeat >= 0 &&
        input.preferredSeat < maxSeats &&
        !occupiedSet.has(input.preferredSeat)
      ) {
        nextSeat = input.preferredSeat;
      } else {
        nextSeat = 0;
        while (occupiedSet.has(nextSeat) && nextSeat < maxSeats) {
          nextSeat += 1;
        }
      }

      try {
        const insertedSeat = await tx
          .insert(tableSeatsTable)
          .values({
            tableId: tableRow.id,
            seat: nextSeat,
            // El equipo sale del modo: en 3v3 hay tres equipos y `seat % 2` rompería la mesa.
            team: teamForSeat(tableRow.mode, nextSeat),
            userId: input.userId,
            nickname: input.nickname,
            isActive: true,
            joinedAt: input.now,
          })
          .returning();

        const nextExpiresAt = new Date(input.now.getTime() + input.tableTtlMs);
        const updatedTable = await tx
          .update(tablesTable)
          .set({ updatedAt: input.now, expiresAt: nextExpiresAt })
          .where(eq(tablesTable.id, tableRow.id))
          .returning();

        return {
          row: updatedTable[0]!,
          activeSeats: [...activeSeats, insertedSeat[0]!].sort((a, b) => a.seat - b.seat),
        };
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new DomainApiException(
            409,
            'CONFLICT',
            'Ya participás de una mesa o partida activa.',
            { reason: 'ALREADY_IN_ACTIVE_TABLE' },
          );
        }
        throw err;
      }
    });
  }

  async leaveTableDeterministicallyTx(input: {
    readonly tableId: string;
    readonly userId: string;
    readonly now: Date;
  }): Promise<LeaveTableOutcome> {
    return this.db.transaction(async (tx) => {
      const locked = await tx
        .select()
        .from(tablesTable)
        .where(eq(tablesTable.id, input.tableId))
        .for('update');
      const tableRow = locked[0];
      if (!tableRow) {
        throw new DomainApiException(404, 'NOT_FOUND', 'La mesa solicitada no existe.', {
          reason: 'TABLE_NOT_FOUND',
        });
      }
      if (tableRow.status === 'IN_GAME') {
        throw new DomainApiException(
          409,
          'INVALID_STATE',
          'No podés salir por lobby de una partida ya iniciada.',
          { reason: 'TABLE_ALREADY_STARTED' },
        );
      }
      if (tableRow.status !== 'WAITING') {
        throw new DomainApiException(409, 'INVALID_STATE', 'La mesa ya está cerrada.', {
          reason: 'TABLE_CLOSED',
        });
      }

      const activeSeats = await tx
        .select()
        .from(tableSeatsTable)
        .where(and(eq(tableSeatsTable.tableId, tableRow.id), eq(tableSeatsTable.isActive, true)))
        .orderBy(asc(tableSeatsTable.joinedAt), asc(tableSeatsTable.seat));

      const leavingSeat = activeSeats.find((s) => s.userId === input.userId);
      if (!leavingSeat) {
        throw new DomainApiException(403, 'FORBIDDEN', 'No estás sentado en esta mesa.');
      }

      await tx
        .delete(tableSeatsTable)
        .where(
          and(eq(tableSeatsTable.tableId, tableRow.id), eq(tableSeatsTable.userId, input.userId)),
        );

      const remaining = activeSeats.filter((s) => s.userId !== input.userId);
      if (remaining.length === 0) {
        await tx
          .update(tablesTable)
          .set({ status: 'CLOSED', closedReason: 'OWNER_LEFT_EMPTY', updatedAt: input.now })
          .where(eq(tablesTable.id, tableRow.id));
        return {
          kind: 'CLOSED',
          tableId: tableRow.id,
          visibility: tableRow.visibility as TableVisibility,
        };
      }

      const nextOwner =
        tableRow.ownerId === input.userId
          ? remaining[0]!
          : (remaining.find((s) => s.userId === tableRow.ownerId) ?? remaining[0]!);

      const updated = await tx
        .update(tablesTable)
        .set({ ownerId: nextOwner.userId, updatedAt: input.now })
        .where(eq(tablesTable.id, tableRow.id))
        .returning();

      return {
        kind: 'LEFT',
        aggregate: {
          row: updated[0]!,
          activeSeats: remaining.slice().sort((a, b) => a.seat - b.seat),
        },
        newOwnerNickname: nextOwner.nickname,
        leftJoinedAtMs: leavingSeat.joinedAt.getTime(),
      };
    });
  }

  async deleteTableByOwnerTx(input: {
    readonly tableId: string;
    readonly requesterUserId: string;
    readonly now: Date;
  }): Promise<{ readonly id: string; readonly visibility: TableVisibility }> {
    return this.db.transaction(async (tx) => {
      const locked = await tx
        .select()
        .from(tablesTable)
        .where(eq(tablesTable.id, input.tableId))
        .for('update');
      const tableRow = locked[0];
      if (!tableRow) {
        throw new DomainApiException(404, 'NOT_FOUND', 'La mesa solicitada no existe.', {
          reason: 'TABLE_NOT_FOUND',
        });
      }
      if (tableRow.ownerId !== input.requesterUserId) {
        throw new DomainApiException(
          403,
          'FORBIDDEN',
          'Solo la persona dueña de la mesa puede cerrarla.',
          { reason: 'NOT_TABLE_OWNER' },
        );
      }
      if (tableRow.status === 'IN_GAME') {
        throw new DomainApiException(
          409,
          'INVALID_STATE',
          'No se puede eliminar una mesa cuya partida ya comenzó.',
          { reason: 'TABLE_ALREADY_STARTED' },
        );
      }
      if (tableRow.status !== 'WAITING') {
        throw new DomainApiException(
          409,
          'INVALID_STATE',
          'La mesa ya fue cerrada anteriormente.',
          { reason: 'TABLE_CLOSED' },
        );
      }

      await tx
        .update(tablesTable)
        .set({ status: 'CLOSED', closedReason: 'OWNER_DELETED', updatedAt: input.now })
        .where(eq(tablesTable.id, tableRow.id));

      await tx
        .update(tableSeatsTable)
        .set({ isActive: false })
        .where(eq(tableSeatsTable.tableId, tableRow.id));

      return { id: tableRow.id, visibility: tableRow.visibility as TableVisibility };
    });
  }

  async expireStaleTablesTx(input: {
    readonly now: Date;
    readonly zombieInProgressBefore: Date;
  }): Promise<
    Array<{
      readonly id: string;
      readonly visibility: TableVisibility;
      readonly userIds: readonly string[];
    }>
  > {
    return this.db.transaction(async (tx) => {
      const staleRows = await tx
        .select({
          id: tablesTable.id,
          visibility: tablesTable.visibility,
          status: tablesTable.status,
        })
        .from(tablesTable)
        .where(
          or(
            and(eq(tablesTable.status, 'WAITING'), lte(tablesTable.expiresAt, input.now)),
            and(
              eq(tablesTable.status, 'IN_GAME'),
              lte(tablesTable.updatedAt, input.zombieInProgressBefore),
            ),
          ),
        )
        .for('update');

      if (staleRows.length === 0) return [];

      const staleIds = staleRows.map((r) => r.id);
      const activeSeats = await tx
        .select({ tableId: tableSeatsTable.tableId, userId: tableSeatsTable.userId })
        .from(tableSeatsTable)
        .where(and(inArray(tableSeatsTable.tableId, staleIds), eq(tableSeatsTable.isActive, true)));
      const userIdsByTable = new Map<string, string[]>();
      for (const seat of activeSeats) {
        const userIds = userIdsByTable.get(seat.tableId) ?? [];
        userIds.push(seat.userId);
        userIdsByTable.set(seat.tableId, userIds);
      }

      await tx
        .update(tablesTable)
        .set({
          status: 'EXPIRED',
          closedReason: sql`CASE WHEN ${tablesTable.status} = 'WAITING' THEN 'TTL_EXPIRED' ELSE 'ABANDONED' END`,
          updatedAt: input.now,
        })
        .where(inArray(tablesTable.id, staleIds));

      await tx
        .update(tableSeatsTable)
        .set({ isActive: false })
        .where(inArray(tableSeatsTable.tableId, staleIds));

      return staleRows.map((r) => ({
        id: r.id,
        visibility: r.visibility as TableVisibility,
        userIds: userIdsByTable.get(r.id) ?? [],
      }));
    });
  }
}
