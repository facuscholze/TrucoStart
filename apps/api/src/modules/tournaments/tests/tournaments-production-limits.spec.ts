import { MetricsRegistry, generateUuidV7 } from '@truco/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createAdaptiveTestDatabase,
  type AppDatabase,
  type DatabaseConnectionHandle,
} from '../../../db/database.provider.js';
import { profilesTable, usersTable, walletAccountsTable } from '../../../db/schema/index.js';
import { AuditRepository } from '../../audit/audit.repository.js';
import { UncreditedResultReporter } from '../../competition-signals/uncredited-result.reporter.js';
import { InMemoryRateLimitStore } from '../../../common/rate-limit/in-memory-rate-limit-store.js';
import type { AuthenticatedPrincipal } from '../../auth/guards/session-auth.guard.js';
import { buildLobbyRuntimeConfigFromEnv } from '../../lobby/lobby.config.js';
import { LobbyRepository } from '../../lobby/lobby.repository.js';
import { MatchCompletionBridge } from '../../lobby/ports/match-completion-bridge.js';
import { InMemoryGameRoomProvisioner } from '../../lobby/ports/game-room-provisioner.js';
import { buildTournamentsRuntimeConfig } from '../tournaments.config.js';
import { TournamentsRepository } from '../tournaments.repository.js';
import { TournamentsService } from '../tournaments.service.js';

const NOOP_LOGGER = { info: () => undefined, warn: () => undefined, error: () => undefined };

/**
 * Topes anti-abuso **de torneos**, ejercitados con sus **valores de producción**.
 *
 * El archivo hermano `competition-limits/production-limits.spec.ts` verifica el *configurador*:
 * que `buildTournamentsRuntimeConfig()` devuelva 3/5/10/20 y 5 000 monedas, que el entorno mande
 * sobre el defecto y que un valor inválido no se acepte en silencio. Eso no alcanza: el servicio
 * de torneos podría perfectamente no usar esos números, comparar con otro campo o estar
 * construido en los tests con límites elevados (que es exactamente lo que hacen las suites del
 * módulo: `createPerAccountMax: 100`, `registerPerAccountMax: 100`).
 *
 * Este archivo corre el **servicio real** sobre PostgreSQL/PGlite con la configuración por
 * defecto —sin overrides de límites— y comprueba que cada tope corta donde dice el producto.
 */

const SECRET = 'test_session_secret_at_least_32_characters_long';
const START = new Date('2026-11-26T12:00:00.000Z');

function principalFor(id: string, nickname: string): AuthenticatedPrincipal {
  return {
    userId: id,
    nickname,
    sessionId: generateUuidV7(),
    familyId: generateUuidV7(),
    email: null,
    isGuest: false,
    emailVerified: false,
    /**
     * El tope que se mide es el anti-abuso, no el de permisos: crear un torneo `OFFICIAL`
     * exige rol de staff, así que las cuentas de este archivo son de operación. Los límites
     * por cuenta, por IP y por torneo privado se aplican igual a un administrador.
     */
    role: 'ADMIN',
    mutedUntil: null,
  } as unknown as AuthenticatedPrincipal;
}

describe('torneos: topes anti-abuso con los valores de producción', () => {
  let dbHandle: DatabaseConnectionHandle;
  let db: AppDatabase;
  let service: TournamentsService;
  const clockMs = START.getTime();

  /**
   * Config de producción: `buildTournamentsRuntimeConfig()` **sin** overrides de límites. El reloj
   * se inyecta y el barrido se apaga (es lo único que se aparta del entorno real, porque estos
   * casos no esperan treinta segundos a que corra el mantenimiento).
   */
  const productionConfig = () =>
    buildTournamentsRuntimeConfig({
      nowFn: () => clockMs,
      maintenanceIntervalMs: 0,
    });

  beforeAll(async () => {
    dbHandle = await createAdaptiveTestDatabase();
    db = dbHandle.db;
    service = new TournamentsService(
      new TournamentsRepository(db),
      productionConfig(),
      buildLobbyRuntimeConfigFromEnv({
        sessionSecret: SECRET,
        internalSecret: SECRET,
        cleanupIntervalMs: 0,
      }),
      new LobbyRepository(db),
      new InMemoryGameRoomProvisioner(),
      new InMemoryRateLimitStore(() => clockMs),
      new AuditRepository(db),
      { emitSocialNotification: () => undefined } as never,
      new MatchCompletionBridge(),
      new UncreditedResultReporter(db, new MetricsRegistry(), NOOP_LOGGER),
    );
    service.onApplicationBootstrap();
  });

  afterAll(async () => {
    await dbHandle.close();
  });

  async function seedUser(label: string): Promise<AuthenticatedPrincipal> {
    const id = generateUuidV7();
    const nickname = `${label}${Math.random().toString(36).slice(2, 8)}`;
    await db.insert(usersTable).values({ id, nickname, nicknameLower: nickname.toLowerCase() });
    await db.insert(profilesTable).values({ userId: id, level: 1, xp: 0 });
    await db.insert(walletAccountsTable).values({
      userId: id,
      currencyType: 'VIRTUAL_COIN',
      hasEconomicValue: false,
      playerTransfersEnabled: false,
    });
    return principalFor(id, nickname);
  }

  const baseInput = {
    name: 'Copa de topes',
    format: 'SINGLE_ELIMINATION' as const,
    visibility: 'PRIVATE' as const,
    capacity: 4,
    rules: {
      mode: '1v1' as const,
      rulesetCode: 'ar-corto-15-flor-v1' as const,
      targetScore: 15 as const,
      florEnabled: true,
      turnTimeoutMs: 25_000,
    },
    registrationMinutes: 30,
    checkInMinutes: 10,
    noShowMinutes: 10,
    prizes: [] as { position: number; coins: number; cosmeticId: string | null }[],
    official: true,
  };

  it('la creación por cuenta se corta en 5 (y no en 100, que es lo que usan las suites)', async () => {
    const organizer = await seedUser('Cre');
    const config = productionConfig();
    expect(config.createPerAccountMax).toBe(5);

    // Cinco torneos públicos: el tope por cuenta no se toca todavía.
    for (let index = 0; index < 5; index++) {
      await service.create(
        organizer,
        { ...baseInput, visibility: 'OFFICIAL' as const, name: `Copa ${index}` },
        { ip: '10.10.0.1' },
      );
    }
    await expect(
      service.create(
        organizer,
        { ...baseInput, visibility: 'OFFICIAL' as const, name: 'Copa 6' },
        {
          ip: '10.10.0.1',
        },
      ),
    ).rejects.toMatchObject({
      status: 429,
      details: expect.objectContaining({ retryAfterMs: expect.any(Number) }),
    });
  }, 120_000);

  it('la creación por IP se corta en 10 aunque sean diez cuentas distintas', async () => {
    const config = productionConfig();
    expect(config.createPerIpMax).toBe(10);
    const ip = '10.10.0.2';
    for (let index = 0; index < 10; index++) {
      const organizer = await seedUser(`Ipk${index}-`);
      await service.create(
        organizer,
        { ...baseInput, visibility: 'OFFICIAL' as const, name: `Copa IP ${index}` },
        { ip },
      );
    }
    const eleventh = await seedUser('Ipk10-');
    await expect(
      service.create(
        eleventh,
        { ...baseInput, visibility: 'OFFICIAL' as const, name: 'Copa IP 11' },
        { ip },
      ),
    ).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' });
  }, 120_000);

  it('una cuenta no acumula más de 3 torneos privados activos', async () => {
    const config = productionConfig();
    expect(config.maxActivePrivatePerCreator).toBe(3);
    const organizer = await seedUser('Priv');
    for (let index = 0; index < 3; index++) {
      await service.create(
        organizer,
        { ...baseInput, visibility: 'PRIVATE', name: `Privado ${index}`, official: false },
        { ip: `10.20.0.${index + 1}` },
      );
    }
    await expect(
      service.create(
        organizer,
        { ...baseInput, visibility: 'PRIVATE', name: 'Privado 4' },
        {
          ip: '10.20.0.9',
        },
      ),
    ).rejects.toMatchObject({
      status: 409,
      details: expect.objectContaining({ reason: 'TOO_MANY_ACTIVE_TOURNAMENTS', limit: 3 }),
    });
  }, 120_000);

  it('la bolsa de premios no supera 5 000 monedas simbólicas', async () => {
    const config = productionConfig();
    expect(config.maxTotalPrizeCoins).toBe(5_000);
    const organizer = await seedUser('Prem');
    await expect(
      service.create(
        organizer,
        {
          ...baseInput,
          visibility: 'OFFICIAL' as const,
          name: 'Copa con premio grande',
          capacity: 8,
          prizes: [
            { position: 1, coins: 4_000, cosmeticId: null },
            { position: 2, coins: 1_001, cosmeticId: null },
          ],
        },
        { ip: '10.30.0.1' },
      ),
    ).rejects.toMatchObject({
      status: 400,
      details: expect.objectContaining({ reason: 'PRIZE_POOL_TOO_LARGE' }),
    });

    // El borde exacto sí entra: 5 000 es el techo, no un valor prohibido.
    const accepted = await service.create(
      organizer,
      {
        ...baseInput,
        visibility: 'OFFICIAL' as const,
        name: 'Copa con premio al tope',
        capacity: 8,
        prizes: [
          { position: 1, coins: 4_000, cosmeticId: null },
          { position: 2, coins: 1_000, cosmeticId: null },
        ],
      },
      { ip: '10.30.0.2' },
    );
    expect(accepted.prizes.reduce((sum, prize) => sum + prize.coins, 0)).toBe(5_000);
  }, 120_000);

  it('las inscripciones por cuenta se cortan en 20', async () => {
    const config = productionConfig();
    expect(config.registerPerAccountMax).toBe(20);
    const organizer = await seedUser('Org');
    const tournament = await service.create(
      organizer,
      {
        ...baseInput,
        visibility: 'OFFICIAL' as const,
        name: 'Copa de inscripciones',
        capacity: 4,
      },
      { ip: '10.40.0.1' },
    );

    // El mismo jugador intenta 20 veces: cada intento consume cupo, incluso los rechazados
    // (el tope protege de la insistencia, no de los torneos ganados).
    const player = await seedUser('Insc');
    for (let attempt = 0; attempt < 20; attempt++) {
      await service.register(player, tournament.id).catch(() => undefined);
    }
    await expect(service.register(player, tournament.id)).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
    });
  }, 120_000);

  it('los topes de producción son más bajos que los que eleva el stack E2E', () => {
    // Si alguien cambiara un defecto al valor del stack de pruebas, esto lo delata. Los números
    // del stack están en `apps/api/scripts/e2e-stack.ts` (50/200/500).
    const config = productionConfig();
    for (const value of [
      config.maxActivePrivatePerCreator,
      config.createPerAccountMax,
      config.createPerIpMax,
      config.registerPerAccountMax,
    ]) {
      expect(value).toBeLessThanOrEqual(50);
    }
  });
});
