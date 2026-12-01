import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdminPrincipal } from '../../admin/admin-auth.service.js';
import type { AuthenticatedPrincipal } from '../../auth/guards/session-auth.guard.js';
import { InMemoryRateLimitStore } from '../../../common/rate-limit/in-memory-rate-limit-store.js';
import { generateUuidV7 } from '../../../common/uuidv7.js';
import {
  createAdaptiveTestDatabase,
  type AppDatabase,
  type DatabaseConnectionHandle,
} from '../../../db/database.provider.js';
import {
  auditLogsTable,
  communityAuditTable,
  communityBulletinTable,
  communitiesTable,
  usersTable,
} from '../../../db/schema/index.js';
import { AuditRepository } from '../../audit/audit.repository.js';
import { buildCommunitiesRuntimeConfig } from '../communities.config.js';
import { CommunitiesAdminService } from '../communities-admin.service.js';
import { CommunitiesRepository } from '../communities.repository.js';
import { CommunitiesService } from '../communities.service.js';

/**
 * Moderación de comunidades por el staff (M11a).
 *
 * Lo que se prueba acá es la parte que no puede fallar en producción: que suspender tenga
 * efecto inmediato, que disolver sea definitivo, que **nada se borre** y que toda acción del
 * staff quede registrada dos veces (bitácora de la comunidad y auditoría del panel).
 */

const START = new Date('2027-04-01T09:00:00.000Z');
let clockMs = START.getTime();

let db: AppDatabase;
let handle: DatabaseConnectionHandle;
let adminService: CommunitiesAdminService;
let communityService: CommunitiesService;
let repository: CommunitiesRepository;

/**
 * El administrador del panel tiene un **usuario** asociado: `audit_logs.actor_id` apunta a
 * `users`. Se crea uno real en el seed para ejercitar el camino de producción, no un id
 * inventado que la base rechazaría.
 */
let admin: AdminPrincipal;

function principal(id: string, nickname: string): AuthenticatedPrincipal {
  return {
    userId: id,
    sessionId: randomUUID(),
    familyId: randomUUID(),
    nickname,
    email: `${nickname}@example.test`,
    isGuest: false,
    emailVerified: true,
    role: 'PLAYER',
    mutedUntil: null,
  };
}

async function seedUser(prefix: string) {
  const id = generateUuidV7();
  const nickname = `${prefix}${Math.floor(Math.random() * 10_000)}`;
  await db.insert(usersTable).values({
    id,
    email: `${id}@example.test`,
    nickname,
    nicknameLower: nickname.toLowerCase(),
    isGuest: false,
    role: 'PLAYER',
    status: 'ACTIVE',
  });
  return { id, nickname, principal: principal(id, nickname) };
}

beforeAll(async () => {
  handle = await createAdaptiveTestDatabase();
  db = handle.db;
  const staffUser = await seedUser('staff');
  admin = {
    userId: staffUser.id,
    adminId: generateUuidV7(),
    email: 'staff@example.test',
    role: 'MODERATOR',
    sessionId: generateUuidV7(),
  } as unknown as AdminPrincipal;
  repository = new CommunitiesRepository(db);
  const config = buildCommunitiesRuntimeConfig({
    nowFn: () => clockMs,
    createPerAccountMax: 100,
    createPerIpMax: 1_000,
    joinPerAccountMax: 1_000,
    bulletinPublishPerAccountMax: 1_000,
  });
  communityService = new CommunitiesService(
    repository,
    config,
    new InMemoryRateLimitStore(() => clockMs),
    { emitSocialNotification: () => undefined } as never,
  );
  adminService = new CommunitiesAdminService(repository, config, new AuditRepository(db));
}, 120_000);

afterAll(async () => {
  await handle?.close();
});

beforeEach(() => {
  clockMs = START.getTime();
});

async function createCommunity(owner: { principal: AuthenticatedPrincipal }) {
  return communityService.create(
    owner.principal,
    {
      name: `Comunidad ${Math.random().toString(36).slice(2, 9)}`,
      description: 'para moderar',
      visibility: 'PUBLIC',
    } as never,
    { ip: '203.0.113.1', userAgent: 'vitest' },
  );
}

describe('M11a panel: suspender y reactivar', () => {
  it('suspender impide publicar y reactivar lo habilita de nuevo', async () => {
    const owner = await seedUser('duenio');
    const community = await createCommunity(owner);

    await adminService.suspend(admin, community.id, 'Contenido reportado por varias cuentas');
    const [suspended] = await db
      .select()
      .from(communitiesTable)
      .where(eq(communitiesTable.id, community.id));
    expect(suspended?.status).toBe('SUSPENDED');
    expect(suspended?.suspendedReason).toContain('reportado');

    // La comunidad suspendida no acepta publicaciones ni ediciones del dueño.
    await expect(
      communityService.publish(owner.principal, community.id, {
        kind: 'ANNOUNCEMENT',
        body: 'hola',
      } as never),
    ).rejects.toMatchObject({ status: 403 });

    await adminService.unsuspend(admin, community.id);
    await expect(
      communityService.publish(owner.principal, community.id, {
        kind: 'ANNOUNCEMENT',
        body: 'volvimos',
      } as never),
    ).resolves.toMatchObject({ body: 'volvimos' });
  });

  it('no se puede suspender dos veces ni reactivar una comunidad activa', async () => {
    const owner = await seedUser('duenio');
    const community = await createCommunity(owner);

    await expect(adminService.unsuspend(admin, community.id)).rejects.toMatchObject({
      status: 409,
    });
    await adminService.suspend(admin, community.id, 'Motivo suficientemente largo');
    await expect(
      adminService.suspend(admin, community.id, 'Otro motivo distinto'),
    ).rejects.toMatchObject({ status: 409 });
  });
});

describe('M11a panel: disolver', () => {
  it('disolver es definitivo, invalida el código y no borra el registro', async () => {
    const owner = await seedUser('duenio');
    const community = await createCommunity(owner);

    await adminService.dissolve(admin, community.id, 'Incumplimiento reiterado de las reglas');

    const [row] = await db
      .select()
      .from(communitiesTable)
      .where(eq(communitiesTable.id, community.id));
    // El registro sigue ahí: la auditoría no puede depender de datos que se borran.
    expect(row?.status).toBe('DISSOLVED');
    expect(row?.joinCode).toBeNull();
    expect(row?.dissolvedAt).not.toBeNull();

    await expect(adminService.dissolve(admin, community.id, 'Otra vez')).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      adminService.suspend(admin, community.id, 'Intentar suspender una disuelta'),
    ).rejects.toMatchObject({ status: 409 });
  });
});

describe('M11a panel: contenido del tablón', () => {
  it('ocultar una publicación no la borra y deja constancia', async () => {
    const owner = await seedUser('duenio');
    const community = await createCommunity(owner);
    const post = await communityService.publish(owner.principal, community.id, {
      kind: 'ANNOUNCEMENT',
      body: 'Anuncio que será ocultado',
    } as never);

    await adminService.hidePost(admin, community.id, post.id, 'Spam reiterado');

    const [row] = await db
      .select()
      .from(communityBulletinTable)
      .where(eq(communityBulletinTable.id, post.id));
    expect(row).toBeDefined();
    expect(row?.body).toBe('Anuncio que será ocultado');
    expect(row?.hidden).toBe(true);
  });

  it('no se puede ocultar una publicación de otra comunidad', async () => {
    const owner = await seedUser('duenio');
    const other = await seedUser('otro');
    const communityA = await createCommunity(owner);
    const communityB = await createCommunity(other);
    const post = await communityService.publish(other.principal, communityB.id, {
      kind: 'ANNOUNCEMENT',
      body: 'De la otra comunidad',
    } as never);

    await expect(
      adminService.hidePost(admin, communityA.id, post.id, 'Motivo largo suficiente'),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('M11a panel: auditoría y listado', () => {
  it('el listado ve suspendidas y disueltas, que el jugador no ve', async () => {
    const owner = await seedUser('duenio');
    const community = await createCommunity(owner);
    await adminService.suspend(admin, community.id, 'Motivo de prueba suficientemente largo');

    const list = await adminService.list({});
    const found = list.items.find((item) => item.id === community.id);
    expect(found).toBeDefined();
    expect(found?.status).toBe('SUSPENDED');
    expect(found?.ownerNickname.length).toBeGreaterThan(0);

    // El descubrimiento del jugador no la muestra mientras está suspendida.
    const discoverable = await communityService.list(owner.principal, { scope: 'discover' });
    expect(discoverable.items.some((item) => item.id === community.id)).toBe(false);
  });

  it('cada acción del staff queda en la bitácora de la comunidad y en la auditoría del panel', async () => {
    const owner = await seedUser('duenio');
    const community = await createCommunity(owner);

    await adminService.suspend(admin, community.id, 'Motivo de auditoría verificable');
    await adminService.unsuspend(admin, community.id);

    const communityLog = await db
      .select()
      .from(communityAuditTable)
      .where(eq(communityAuditTable.communityId, community.id));
    expect(communityLog.some((entry) => entry.action === 'PLATFORM_SUSPENDED')).toBe(true);
    expect(communityLog.some((entry) => entry.action === 'PLATFORM_REACTIVATED')).toBe(true);

    const panelLog = await db
      .select()
      .from(auditLogsTable)
      .where(eq(auditLogsTable.entityId, community.id));
    expect(panelLog.some((entry) => entry.action === 'community.suspend')).toBe(true);
    expect(panelLog.some((entry) => entry.action === 'community.unsuspend')).toBe(true);
    // La auditoría del panel deja el motivo, que es lo que se revisa después.
    expect(panelLog.some((entry) => (entry.reason ?? '').includes('auditoría'))).toBe(true);
  });

  it('la bitácora se puede consultar desde el panel', async () => {
    const owner = await seedUser('duenio');
    const community = await createCommunity(owner);
    const result = await adminService.auditLog(community.id);
    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items.some((entry) => entry['action'] === 'COMMUNITY_CREATED')).toBe(true);
  });

  it('una comunidad inexistente devuelve 404 en todas las acciones del panel', async () => {
    const missing = generateUuidV7();
    await expect(adminService.suspend(admin, missing, 'Motivo largo')).rejects.toMatchObject({
      status: 404,
    });
    await expect(adminService.unsuspend(admin, missing)).rejects.toMatchObject({ status: 404 });
    await expect(adminService.dissolve(admin, missing, 'Motivo largo')).rejects.toMatchObject({
      status: 404,
    });
    await expect(adminService.auditLog(missing)).rejects.toMatchObject({ status: 404 });
  });
});
