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
  communityAuditTable,
  communityBulletinTable,
  communityMembersTable,
  communitiesTable,
  usersTable,
} from '../../../db/schema/index.js';
import {
  buildCommunitiesRuntimeConfig,
  type CommunitiesRuntimeConfig,
} from '../communities.config.js';
import { CommunitiesRepository } from '../communities.repository.js';
import { CommunitiesService } from '../communities.service.js';

/**
 * Tests de comunidades (M11a) contra PostgreSQL real (PGlite en local, Postgres en CI).
 *
 * Lo que se prueba acá es lo que no se puede probar con el contrato: autorización por rol y
 * por recurso, la concurrencia del último cupo, la doble aprobación de solicitudes, y que
 * el tablón no acepte lo que la web no debería permitir publicar.
 */

const START = new Date('2027-02-01T12:00:00.000Z');

interface SeedUser {
  readonly id: string;
  readonly nickname: string;
  readonly principal: AuthenticatedPrincipal;
}

let db: AppDatabase;
let dbHandle: DatabaseConnectionHandle;
let service: CommunitiesService;
let repository: CommunitiesRepository;
let config: CommunitiesRuntimeConfig;
let clockMs: number;

const seeded: SeedUser[] = [];

function principalFor(user: { id: string; nickname: string }): AuthenticatedPrincipal {
  return {
    userId: user.id,
    sessionId: randomUUID(),
    familyId: randomUUID(),
    nickname: user.nickname,
    email: `${user.nickname}@example.test`,
    isGuest: false,
    emailVerified: true,
    role: 'PLAYER',
    mutedUntil: null,
  };
}

async function seedUser(prefix: string): Promise<SeedUser> {
  const id = generateUuidV7();
  const nickname = `${prefix}${seeded.length}`;
  await db.insert(usersTable).values({
    id,
    email: `${id}@example.test`,
    nickname,
    nicknameLower: nickname.toLowerCase(),
    isGuest: false,
    role: 'PLAYER',
    status: 'ACTIVE',
  });
  const user: SeedUser = { id, nickname, principal: principalFor({ id, nickname }) };
  seeded.push(user);
  return user;
}

function createBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: `Comunidad ${randomUUID().slice(0, 8)}`,
    description: 'Juntada de truco de los viernes',
    visibility: 'PUBLIC',
    ...overrides,
  };
}

const meta = { ip: '203.0.113.10', userAgent: 'vitest' };

beforeAll(async () => {
  dbHandle = await createAdaptiveTestDatabase();
  // El tipo de retorno del helper es la base directamente; se adapta sin ocultar nada.
  db = dbHandle.db;
  repository = new CommunitiesRepository(db);
  config = buildCommunitiesRuntimeConfig({
    nowFn: () => clockMs,
    createPerAccountMax: 100,
    createPerIpMax: 1_000,
    joinPerAccountMax: 1_000,
    joinByCodePerAccountMax: 1_000,
    bulletinPublishPerAccountMax: 1_000,
    maxOwnedPerAccount: 3,
    maxMembershipsPerAccount: 20,
  });
  service = new CommunitiesService(repository, config, new InMemoryRateLimitStore(() => clockMs), {
    emitSocialNotification: () => undefined,
  } as never);
}, 120_000);

afterAll(async () => {
  await dbHandle?.close();
});

beforeEach(() => {
  clockMs = START.getTime();
});

async function createCommunity(owner: SeedUser, overrides: Record<string, unknown> = {}) {
  return service.create(owner.principal, createBody(overrides) as never, meta);
}

describe('M11a comunidades: autorización por rol', () => {
  it('un miembro no puede hacer lo que hace un moderador', async () => {
    const owner = await seedUser('duenio');
    const member = await seedUser('miembro');
    const outsider = await seedUser('ajeno');
    const community = await createCommunity(owner);
    await service.join(member.principal, community.id, { method: 'public' } as never, meta);

    // Un miembro no publica en el tablón ni expulsa a nadie.
    await expect(
      service.publish(member.principal, community.id, {
        kind: 'ANNOUNCEMENT',
        body: 'hola',
      } as never),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    await expect(
      service.removeMember(member.principal, community.id, outsider.id, undefined),
    ).rejects.toMatchObject({ status: 403 });

    // Un miembro sí ve el detalle y la clasificación.
    await expect(service.detail(member.principal, community.id)).resolves.toMatchObject({
      id: community.id,
    });
    await expect(service.standings(member.principal, community.id)).resolves.toBeDefined();
  });

  it('un moderador no cambia roles ni transfiere la comunidad', async () => {
    const owner = await seedUser('duenio');
    const moderator = await seedUser('moder');
    const member = await seedUser('miembro');
    const community = await createCommunity(owner);
    await service.join(moderator.principal, community.id, { method: 'public' } as never, meta);
    await service.join(member.principal, community.id, { method: 'public' } as never, meta);
    await service.changeRole(owner.principal, community.id, moderator.id, 'MODERATOR');

    // El moderador sí aprueba solicitudes y publica.
    await expect(
      service.publish(moderator.principal, community.id, {
        kind: 'ANNOUNCEMENT',
        body: 'aviso',
      } as never),
    ).resolves.toMatchObject({ body: 'aviso' });

    // Pero no cambia roles ni transfiere: son permisos exclusivos del dueño.
    await expect(
      service.changeRole(moderator.principal, community.id, member.id, 'MODERATOR'),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    await expect(
      service.transferOwnership(moderator.principal, community.id, member.id),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.dissolve(moderator.principal, community.id, 'DISOLVER'),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('un no miembro no ve una comunidad privada', async () => {
    const owner = await seedUser('duenio');
    const outsider = await seedUser('ajeno');
    const community = await createCommunity(owner, { visibility: 'PRIVATE' });

    await expect(service.detail(outsider.principal, community.id)).rejects.toMatchObject({
      status: 403,
    });
    // Tampoco entra sin código ni solicitud.
    await expect(
      service.join(outsider.principal, community.id, { method: 'public' } as never, meta),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('el cupo de comunidades propias se respeta', async () => {
    const owner = await seedUser('duenio');
    await createCommunity(owner);
    await createCommunity(owner);
    await createCommunity(owner);
    await expect(createCommunity(owner)).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
  });
});

describe('M11a comunidades: concurrencia', () => {
  it('el último cupo se asigna a uno solo cuando dos entran a la vez', async () => {
    const owner = await seedUser('duenio');
    const first = await seedUser('primero');
    const second = await seedUser('segundo');
    const community = await createCommunity(owner);

    // Cupo = 2 (dueño + uno). Se fuerza desde la base porque el alta usa el default.
    await db
      .update(communitiesTable)
      .set({ maxMembers: 2 })
      .where(eq(communitiesTable.id, community.id));

    const results = await Promise.allSettled([
      service.join(first.principal, community.id, { method: 'public' } as never, meta),
      service.join(second.principal, community.id, { method: 'public' } as never, meta),
    ]);
    const ok = results.filter((result) => result.status === 'fulfilled');
    const failed = results.filter((result) => result.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect((failed[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'ROOM_FULL' });

    // El contador materializado coincide con las filas que ocupan lugar: ni de más ni de menos.
    const [row] = await db
      .select()
      .from(communitiesTable)
      .where(eq(communitiesTable.id, community.id));
    expect(row?.memberCount).toBe(2);

    const members = await db
      .select()
      .from(communityMembersTable)
      .where(eq(communityMembersTable.communityId, community.id));
    expect(members.filter((member) => member.status === 'ACTIVE')).toHaveLength(2);
  });

  it('dos aprobaciones simultáneas de la misma solicitud no duplican la membresía', async () => {
    const owner = await seedUser('duenio');
    const moderator = await seedUser('moder');
    const applicant = await seedUser('solicitante');
    const community = await createCommunity(owner, { visibility: 'PRIVATE' });
    const code = await service.getCode(owner.principal, community.id);
    // El moderador entra con el código; el solicitante pide ingreso explícitamente.
    await service.join(
      moderator.principal,
      community.id,
      { method: 'code', code: code.code } as never,
      meta,
    );
    await service.changeRole(owner.principal, community.id, moderator.id, 'MODERATOR');
    await service.join(applicant.principal, community.id, { method: 'request' } as never, meta);

    const results = await Promise.allSettled([
      service.moderateMembership(owner.principal, community.id, applicant.id, {
        decision: 'APPROVE',
      } as never),
      service.moderateMembership(moderator.principal, community.id, applicant.id, {
        decision: 'APPROVE',
      } as never),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(
      (results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason,
    ).toMatchObject({ code: 'CONFLICT' });

    const rows = await db
      .select()
      .from(communityMembersTable)
      .where(eq(communityMembersTable.communityId, community.id));
    const applicantRows = rows.filter((row) => row.userId === applicant.id);
    expect(applicantRows).toHaveLength(1);
    expect(applicantRows[0]?.status).toBe('ACTIVE');
  });

  it('el dueño no puede salir ni quedar sin dueño al transferir', async () => {
    const owner = await seedUser('duenio');
    const heir = await seedUser('heredero');
    const community = await createCommunity(owner);
    await service.join(heir.principal, community.id, { method: 'public' } as never, meta);

    await expect(service.leave(owner.principal, community.id)).rejects.toMatchObject({
      status: 409,
    });

    await service.transferOwnership(owner.principal, community.id, heir.id);
    const rows = await db
      .select()
      .from(communityMembersTable)
      .where(eq(communityMembersTable.communityId, community.id));
    expect(rows.filter((row) => row.role === 'OWNER')).toHaveLength(1);
    expect(rows.find((row) => row.userId === heir.id)?.role).toBe('OWNER');
    // El dueño anterior queda como moderador, no como miembro raso: conserva la gestión.
    expect(rows.find((row) => row.userId === owner.id)?.role).toBe('MODERATOR');
  });
});

describe('M11a comunidades: contenido y reglas del tablón', () => {
  it('rechaza enlaces externos y suplantación de la plataforma', async () => {
    const owner = await seedUser('duenio');
    const community = await createCommunity(owner);

    await expect(
      service.publish(owner.principal, community.id, {
        kind: 'ANNOUNCEMENT',
        body: 'entrá a https://spam.example',
      } as never),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });

    await expect(createCommunity(owner, { name: 'Soporte Oficial' })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('un evento exige fecha futura', async () => {
    const owner = await seedUser('duenio');
    const community = await createCommunity(owner);

    await expect(
      service.publish(owner.principal, community.id, {
        kind: 'EVENT',
        body: 'Torneo interno',
        eventTitle: 'Copa de la comunidad',
        eventStartsAt: new Date(START.getTime() - 60_000).toISOString(),
      } as never),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      service.publish(owner.principal, community.id, {
        kind: 'EVENT',
        body: 'Torneo interno',
        eventTitle: 'Copa de la comunidad',
        eventStartsAt: new Date(START.getTime() + 3_600_000).toISOString(),
      } as never),
    ).resolves.toMatchObject({ kind: 'EVENT' });
  });

  it('el código de invitación es único y rotable', async () => {
    const owner = await seedUser('duenio');
    const community = await createCommunity(owner, { visibility: 'PRIVATE' });
    const first = await service.getCode(owner.principal, community.id);
    expect(first.code).toHaveLength(8);

    const rotated = await service.rotateCode(owner.principal, community.id);
    expect(rotated.code).not.toBe(first.code);

    // El código viejo deja de servir en el acto.
    const outsider = await seedUser('ajeno');
    await expect(
      service.join(
        outsider.principal,
        community.id,
        { method: 'code', code: first.code } as never,
        meta,
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('la auditoría registra cada acción sensible', async () => {
    const owner = await seedUser('duenio');
    const community = await createCommunity(owner);
    const logs = await db
      .select()
      .from(communityAuditTable)
      .where(eq(communityAuditTable.communityId, community.id));
    expect(logs.some((log) => log.action === 'COMMUNITY_CREATED')).toBe(true);

    await service.dissolve(owner.principal, community.id, 'DISOLVER');
    const after = await db
      .select()
      .from(communityAuditTable)
      .where(eq(communityAuditTable.communityId, community.id));
    expect(after.some((log) => log.action === 'COMMUNITY_DISSOLVED')).toBe(true);

    // Disuelta no admite más publicaciones.
    await expect(
      service.publish(owner.principal, community.id, {
        kind: 'ANNOUNCEMENT',
        body: 'tarde',
      } as never),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('el tablón exige confirmación explícita para disolver', async () => {
    const owner = await seedUser('duenio');
    const community = await createCommunity(owner);
    await expect(service.dissolve(owner.principal, community.id, 'si')).rejects.toMatchObject({
      status: 400,
    });
  });

  it('la solicitud pendiente ocupa cupo y se puede retirar', async () => {
    const owner = await seedUser('duenio');
    const applicant = await seedUser('solicitante');
    const community = await createCommunity(owner, { visibility: 'PRIVATE' });
    const joined = await service.join(
      applicant.principal,
      community.id,
      {
        method: 'request',
        message: 'Quiero entrar',
      } as never,
      meta,
    );
    expect(joined.status).toBe('PENDING');
    const [row] = await db
      .select()
      .from(communitiesTable)
      .where(eq(communitiesTable.id, community.id));
    // Dueño + solicitud pendiente: el lugar está reservado.
    expect(row?.memberCount).toBe(2);

    await service.leave(applicant.principal, community.id);
    const [afterLeave] = await db
      .select()
      .from(communitiesTable)
      .where(eq(communitiesTable.id, community.id));
    expect(afterLeave?.memberCount).toBe(1);
  });

  it('el tablón publicado queda en la base y respeta el límite de largo', async () => {
    const owner = await seedUser('duenio');
    const community = await createCommunity(owner);
    await service.publish(owner.principal, community.id, {
      kind: 'ANNOUNCEMENT',
      body: 'Bienvenidos a la comunidad',
    } as never);

    const posts = await db
      .select()
      .from(communityBulletinTable)
      .where(eq(communityBulletinTable.communityId, community.id));
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toBe('Bienvenidos a la comunidad');

    await expect(
      service.publish(owner.principal, community.id, {
        kind: 'ANNOUNCEMENT',
        body: 'x'.repeat(281),
      } as never),
    ).rejects.toMatchObject({ status: 400 });
  });
});
