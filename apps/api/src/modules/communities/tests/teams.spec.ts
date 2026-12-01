import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuthenticatedPrincipal } from '../../auth/guards/session-auth.guard.js';
import { InMemoryRateLimitStore } from '../../../common/rate-limit/in-memory-rate-limit-store.js';
import { generateUuidV7 } from '../../../common/uuidv7.js';
import {
  createAdaptiveTestDatabase,
  type AppDatabase,
  type DatabaseConnectionHandle,
} from '../../../db/database.provider.js';
import {
  teamInvitationsTable,
  teamMembersTable,
  teamsTable,
  usersTable,
} from '../../../db/schema/index.js';
import { buildCommunitiesRuntimeConfig } from '../communities.config.js';
import { CommunitiesRepository } from '../communities.repository.js';
import { CommunitiesService } from '../communities.service.js';
import { TeamsRepository } from '../teams.repository.js';
import { TeamsService } from '../teams.service.js';

/**
 * Tests de equipos (M11a).
 *
 * El eje es la regla de producto **un jugador, un equipo activo por modo**: se comprueba en
 * el servicio (error legible) y en la base (índice único parcial), y que al salir el jugador
 * recupera la libertad sin perder el historial.
 */

const START = new Date('2027-03-01T10:00:00.000Z');
let clockMs = START.getTime();

let db: AppDatabase;
let handle: DatabaseConnectionHandle;
let teamsService: TeamsService;
let teams: TeamsRepository;
let communityService: CommunitiesService;
const users: { id: string; nickname: string; principal: AuthenticatedPrincipal }[] = [];
const meta = { ip: '198.51.100.7', userAgent: 'vitest' };

async function seedUser(prefix: string) {
  const id = generateUuidV7();
  const nickname = `${prefix}${users.length}`;
  await db.insert(usersTable).values({
    id,
    email: `${id}@example.test`,
    nickname,
    nicknameLower: nickname.toLowerCase(),
    isGuest: false,
    role: 'PLAYER',
    status: 'ACTIVE',
  });
  const principal: AuthenticatedPrincipal = {
    userId: id,
    sessionId: randomUUID(),
    familyId: randomUUID(),
    nickname,
    email: `${id}@example.test`,
    isGuest: false,
    emailVerified: true,
    role: 'PLAYER',
    mutedUntil: null,
  };
  const user = { id, nickname, principal };
  users.push(user);
  return user;
}

beforeAll(async () => {
  handle = await createAdaptiveTestDatabase();
  db = handle.db;
  const communitiesRepository = new CommunitiesRepository(db);
  teams = new TeamsRepository(db);
  const config = buildCommunitiesRuntimeConfig({
    nowFn: () => clockMs,
    createPerAccountMax: 100,
    createPerIpMax: 1_000,
    joinPerAccountMax: 1_000,
    joinByCodePerAccountMax: 1_000,
    teamInvitePerAccountMax: 1_000,
  });
  const realtime = { emitSocialNotification: () => undefined } as never;
  communityService = new CommunitiesService(
    communitiesRepository,
    config,
    new InMemoryRateLimitStore(() => clockMs),
    realtime,
  );
  teamsService = new TeamsService(
    teams,
    communitiesRepository,
    config,
    new InMemoryRateLimitStore(() => clockMs),
    realtime,
  );
}, 120_000);

afterAll(async () => {
  await handle?.close();
});

beforeEach(() => {
  clockMs = START.getTime();
});

describe('M11a equipos: alta y capitanía', () => {
  it('el creador es el capitán y el plantel arranca con una persona', async () => {
    const captain = await seedUser('capitan');
    const team = await teamsService.create(captain.principal, {
      name: `Equipo ${randomUUID().slice(0, 6)}`,
      mode: '2v2',
    });

    expect(team.captainUserId).toBe(captain.id);
    expect(team.members).toHaveLength(1);
    expect(team.members[0]).toMatchObject({ userId: captain.id, isCaptain: true });
    expect(team.stats).toEqual({ played: 0, won: 0, lost: 0 });
  });

  it('sólo el capitán invita, expulsa y disuelve', async () => {
    const captain = await seedUser('capitan');
    const member = await seedUser('miembro');
    const other = await seedUser('otro');
    const team = await teamsService.create(captain.principal, {
      name: `Equipo ${randomUUID().slice(0, 6)}`,
      mode: '2v2',
    });

    const invitation = await teamsService.invite(captain.principal, team.id, member.id);
    await teamsService.respondInvitation(member.principal, invitation.invitationId, true);

    await expect(teamsService.invite(member.principal, team.id, other.id)).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
    await expect(
      teamsService.removeMember(member.principal, team.id, other.id),
    ).rejects.toMatchObject({ status: 403 });
    await expect(teamsService.disband(member.principal, team.id)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('el capitán no puede irse sin transferir la capitanía', async () => {
    const captain = await seedUser('capitan');
    const member = await seedUser('miembro');
    const team = await teamsService.create(captain.principal, {
      name: `Equipo ${randomUUID().slice(0, 6)}`,
      mode: '2v2',
    });
    const invitation = await teamsService.invite(captain.principal, team.id, member.id);
    await teamsService.respondInvitation(member.principal, invitation.invitationId, true);

    await expect(teamsService.leave(captain.principal, team.id)).rejects.toMatchObject({
      status: 409,
    });

    await teamsService.transferCaptaincy(captain.principal, team.id, member.id);
    const updated = await teamsService.detail(team.id);
    expect(updated.captainUserId).toBe(member.id);
    expect(updated.members.find((m) => m.userId === member.id)?.isCaptain).toBe(true);
    expect(updated.members.find((m) => m.userId === captain.id)?.isCaptain).toBe(false);
  });

  it('el plantel respeta el tamaño del modo', async () => {
    const captain = await seedUser('capitan');
    const second = await seedUser('segundo');
    const third = await seedUser('tercero');
    const team = await teamsService.create(captain.principal, {
      name: `Equipo ${randomUUID().slice(0, 6)}`,
      mode: '2v2',
    });

    // 2v2 admite dos: el segundo entra, el tercero no.
    const invitation = await teamsService.invite(captain.principal, team.id, second.id);
    await teamsService.respondInvitation(second.principal, invitation.invitationId, true);
    await expect(teamsService.invite(captain.principal, team.id, third.id)).rejects.toMatchObject({
      status: 409,
    });
  });
});

describe('M11a equipos: un jugador, un equipo por modo', () => {
  it('no se puede crear un segundo equipo en el mismo modo', async () => {
    const captain = await seedUser('capitan');
    await teamsService.create(captain.principal, {
      name: `Equipo ${randomUUID().slice(0, 6)}`,
      mode: '1v1',
    });
    await expect(
      teamsService.create(captain.principal, {
        name: `Equipo ${randomUUID().slice(0, 6)}`,
        mode: '1v1',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

    // En el otro modo sí puede: la restricción es por modo.
    await expect(
      teamsService.create(captain.principal, {
        name: `Equipo ${randomUUID().slice(0, 6)}`,
        mode: '2v2',
      }),
    ).resolves.toMatchObject({ mode: '2v2' });
  });

  it('la base impide dos equipos activos del mismo modo aunque el servicio fallara', async () => {
    const captain = await seedUser('capitan');
    const teamA = await teamsService.create(captain.principal, {
      name: `Equipo ${randomUUID().slice(0, 6)}`,
      mode: '1v1',
    });
    const otherCaptain = await seedUser('otrocap');
    const teamB = await teamsService.create(otherCaptain.principal, {
      name: `Equipo ${randomUUID().slice(0, 6)}`,
      mode: '1v1',
    });

    // Se intenta insertar a mano la segunda membresía activa: el índice parcial la rechaza.
    await expect(
      db.insert(teamMembersTable).values({
        id: generateUuidV7(),
        teamId: teamB.id,
        userId: captain.id,
        mode: '1v1',
        isActive: true,
        joinedAt: new Date(clockMs),
      }),
    ).rejects.toThrow();

    // La fila del primer equipo sigue siendo la única activa del jugador.
    const rows = await db
      .select()
      .from(teamMembersTable)
      .where(eq(teamMembersTable.userId, captain.id));
    expect(rows.filter((row) => row.isActive)).toHaveLength(1);
    expect(rows[0]?.teamId).toBe(teamA.id);
  });

  it('al salir, el jugador recupera la libertad y conserva el historial', async () => {
    const captain = await seedUser('capitan');
    const member = await seedUser('miembro');
    const team = await teamsService.create(captain.principal, {
      name: `Equipo ${randomUUID().slice(0, 6)}`,
      mode: '2v2',
    });
    const invitation = await teamsService.invite(captain.principal, team.id, member.id);
    await teamsService.respondInvitation(member.principal, invitation.invitationId, true);

    // Mientras pertenece a un equipo, no se lo puede invitar a otro del mismo modo.
    const rivalCaptain = await seedUser('rival');
    const rivalTeam = await teamsService.create(rivalCaptain.principal, {
      name: `Equipo ${randomUUID().slice(0, 6)}`,
      mode: '2v2',
    });
    await expect(
      teamsService.invite(rivalCaptain.principal, rivalTeam.id, member.id),
    ).rejects.toMatchObject({ status: 409 });

    // Al salir se libera el lugar y la fila queda como historial, desactivada.
    await teamsService.leave(member.principal, team.id);
    const rows = await db
      .select()
      .from(teamMembersTable)
      .where(eq(teamMembersTable.userId, member.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.isActive).toBe(false);
    expect(rows[0]?.leftAt).not.toBeNull();

    // Y ahora sí puede unirse al otro equipo.
    const secondInvite = await teamsService.invite(rivalCaptain.principal, rivalTeam.id, member.id);
    const after = await teamsService.respondInvitation(
      member.principal,
      secondInvite.invitationId,
      true,
    );
    expect(after.id).toBe(rivalTeam.id);

    const finalRows = await db
      .select()
      .from(teamMembersTable)
      .where(eq(teamMembersTable.userId, member.id));
    // Dos filas: el historial del primer equipo y la membresía activa del segundo.
    expect(finalRows).toHaveLength(2);
    expect(finalRows.filter((row) => row.isActive)).toHaveLength(1);
  });

  it('una invitación no se puede responder dos veces ni por otra persona', async () => {
    const captain = await seedUser('capitan');
    const invited = await seedUser('invitado');
    const stranger = await seedUser('ajeno');
    const team = await teamsService.create(captain.principal, {
      name: `Equipo ${randomUUID().slice(0, 6)}`,
      mode: '2v2',
    });
    const invitation = await teamsService.invite(captain.principal, team.id, invited.id);

    await expect(
      teamsService.respondInvitation(stranger.principal, invitation.invitationId, true),
    ).rejects.toMatchObject({ status: 403 });

    await teamsService.respondInvitation(invited.principal, invitation.invitationId, true);
    await expect(
      teamsService.respondInvitation(invited.principal, invitation.invitationId, true),
    ).rejects.toMatchObject({ status: 409 });

    const [row] = await db
      .select()
      .from(teamInvitationsTable)
      .where(eq(teamInvitationsTable.id, invitation.invitationId));
    expect(row?.status).toBe('ACCEPTED');
  });

  it('una invitación vencida no se puede aceptar', async () => {
    const captain = await seedUser('capitan');
    const invited = await seedUser('invitado');
    const team = await teamsService.create(captain.principal, {
      name: `Equipo ${randomUUID().slice(0, 6)}`,
      mode: '2v2',
    });
    const invitation = await teamsService.invite(captain.principal, team.id, invited.id);

    // Siete días de vigencia: al octavo, vencida.
    clockMs = START.getTime() + 8 * 24 * 60 * 60 * 1000;
    await expect(
      teamsService.respondInvitation(invited.principal, invitation.invitationId, true),
    ).rejects.toMatchObject({ status: 409 });
    const [row] = await db
      .select()
      .from(teamInvitationsTable)
      .where(eq(teamInvitationsTable.id, invitation.invitationId));
    expect(row?.status).toBe('EXPIRED');
  });

  it('disolver desactiva el plantel y conserva el equipo para el historial', async () => {
    const captain = await seedUser('capitan');
    const member = await seedUser('miembro');
    const team = await teamsService.create(captain.principal, {
      name: `Equipo ${randomUUID().slice(0, 6)}`,
      mode: '2v2',
    });
    const invitation = await teamsService.invite(captain.principal, team.id, member.id);
    await teamsService.respondInvitation(member.principal, invitation.invitationId, true);

    await teamsService.disband(captain.principal, team.id);

    const [row] = await db.select().from(teamsTable).where(eq(teamsTable.id, team.id));
    expect(row?.status).toBe('DISBANDED');
    const members = await db
      .select()
      .from(teamMembersTable)
      .where(eq(teamMembersTable.teamId, team.id));
    expect(members.every((m) => m.isActive === false)).toBe(true);

    // Ya no se puede invitar a un equipo disuelto.
    const other = await seedUser('otro');
    await expect(teamsService.invite(captain.principal, team.id, other.id)).rejects.toMatchObject({
      status: 404,
    });
    // Y el capitán puede crear otro equipo en el mismo modo.
    await expect(
      teamsService.create(captain.principal, {
        name: `Equipo ${randomUUID().slice(0, 6)}`,
        mode: '2v2',
      }),
    ).resolves.toBeDefined();
  });

  it('las estadísticas del equipo se derivan sólo de partidas reales y cerradas', async () => {
    const captain = await seedUser('capitan');
    const team = await teamsService.create(captain.principal, {
      name: `Equipo ${randomUUID().slice(0, 6)}`,
      mode: '1v1',
    });

    // Sin partidas, todo en cero: el equipo no puede declarar resultados.
    const stats = await teams.recomputeTeamStats(team.id);
    expect(stats).toEqual({ played: 0, won: 0, lost: 0 });

    // Una partida abierta (sin `ended_at`) tampoco cuenta.
    const matchId = generateUuidV7();
    await db.execute(
      (await import('drizzle-orm')).sql`
        INSERT INTO matches (id, mode, ruleset_code, seed_commitment, is_practice, has_bots)
        VALUES (${matchId}, '1v1', 'ar-standard-v1', 'commit', false, false)
      ` as never,
    );
    await db.execute(
      (await import('drizzle-orm')).sql`
        INSERT INTO match_players (match_id, seat, user_id, team, score, outcome)
        VALUES (${matchId}, 0, ${captain.id}, 1, 30, 'WIN')
      ` as never,
    );
    expect(await teams.recomputeTeamStats(team.id)).toEqual({ played: 0, won: 0, lost: 0 });

    // Al cerrarse la partida, cuenta como ganada.
    await db.execute(
      (await import('drizzle-orm'))
        .sql`UPDATE matches SET ended_at = now() WHERE id = ${matchId}` as never,
    );
    expect(await teams.recomputeTeamStats(team.id)).toEqual({ played: 1, won: 1, lost: 0 });
  });
});

describe('M11a equipos: vínculo con la comunidad', () => {
  it('sólo un miembro activo crea un equipo dentro de la comunidad', async () => {
    const owner = await seedUser('duenio');
    const outsider = await seedUser('ajeno');
    const community = await communityService.create(
      owner.principal,
      {
        name: `Comunidad ${randomUUID().slice(0, 8)}`,
        description: 'para equipos',
        visibility: 'PUBLIC',
      } as never,
      meta,
    );

    await expect(
      teamsService.create(outsider.principal, {
        name: `Equipo ${randomUUID().slice(0, 6)}`,
        mode: '2v2',
        communityId: community.id,
      }),
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      teamsService.create(owner.principal, {
        name: `Equipo ${randomUUID().slice(0, 6)}`,
        mode: '2v2',
        communityId: community.id,
      }),
    ).resolves.toMatchObject({ communityId: community.id });
  });

  it('no se puede ver el plantel de una comunidad privada ajena', async () => {
    const owner = await seedUser('duenio');
    const outsider = await seedUser('ajeno');
    const community = await communityService.create(
      owner.principal,
      {
        name: `Comunidad ${randomUUID().slice(0, 8)}`,
        description: 'privada',
        visibility: 'PRIVATE',
      } as never,
      meta,
    );

    await expect(
      teamsService.list(outsider.principal, { communityId: community.id }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      teamsService.list(owner.principal, { communityId: community.id }),
    ).resolves.toBeDefined();
  });
});
