import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createGameServer, type GameServerInstance } from '@truco/game-server';
import { type WsEnvelope, WsEnvelopeSchema } from '@truco/shared';
import { and, asc, eq } from 'drizzle-orm';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../../../bootstrap.js';
import { TEST_LEGAL_ACCEPTANCE } from '../../../common/testing/legal-acceptance.fixture.js';
import {
  createAdaptiveTestDatabase,
  type DatabaseConnectionHandle,
} from '../../../db/database.provider.js';
import {
  leagueMatchesTable,
  leagueRoundsTable,
  tournamentMatchesTable,
} from '../../../db/schema/index.js';
import { buildCookieHeader, extractAuthCookies } from '../../auth/tests/test-cookie-jar.js';
import type { AuthenticatedPrincipal } from '../../auth/guards/session-auth.guard.js';
import { LeaguesService } from '../../leagues/leagues.service.js';
import { TournamentsService } from '../../tournaments/tournaments.service.js';
import { HttpGameRoomProvisioner } from '../ports/game-room-provisioner.js';

const SHARED_SECRET = 'issue-037-private-admission-secret-32chars!!';

interface Account {
  readonly cookie: string;
  readonly principal: AuthenticatedPrincipal;
}

/** Cliente de la mesa con la transcripción de lo que el servidor le mandó. */
class SeatClient {
  readonly transcript: WsEnvelope[] = [];
  private socket!: ClientSocket;

  async connect(gameServerUrl: string, ticket: string): Promise<void> {
    this.socket = createSocketClient(gameServerUrl, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth: { token: ticket },
    });
    this.socket.on('envelope', (raw: unknown) => {
      this.transcript.push(WsEnvelopeSchema.parse(raw));
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout conectando al game-server')), 5_000);
      this.socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      this.socket.once('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  /** Pide asiento y devuelve la primera respuesta: el estado de la mesa o un error. */
  async join(roomId: string): Promise<WsEnvelope> {
    const from = this.transcript.length;
    this.socket.emit('envelope', {
      eventId: randomUUID(),
      ts: Date.now(),
      type: 'table.join',
      payload: { roomId },
    });
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const answer = this.transcript
        .slice(from)
        .find((env) => env.type === 'table.state' || env.type === 'error');
      if (answer) return answer;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Sin respuesta a table.join en ${roomId}`);
  }

  close(): void {
    this.socket?.disconnect();
  }
}

function seatedUserIds(env: WsEnvelope): string[] {
  const seats = (env.payload['seats'] ?? []) as Array<{ userId: string | null }>;
  return seats.map((seat) => seat.userId).filter((id): id is string => id !== null);
}

describe('ISSUE-037: una cuenta ajena no se sienta en una mesa privada', () => {
  let dbHandle: DatabaseConnectionHandle;
  let apiApp: NestFastifyApplication;
  let gameServer: GameServerInstance;
  let gameServerUrl: string;
  // Torneos y ligas abren sus salas por reloj: se adelanta a mano. Arranca en la hora real para
  // que el vencimiento de las mesas que crean no las barra el lobby, que usa el reloj real.
  let competitionClockMs = Date.now();
  const openClients: SeatClient[] = [];

  beforeAll(async () => {
    dbHandle = await createAdaptiveTestDatabase();
    gameServer = createGameServer({
      sessionSecret: SHARED_SECRET,
      internalSecret: SHARED_SECRET,
      seedEncryptionKey: SHARED_SECRET,
      allowAdHocRooms: false,
    });
    const gamePort = await gameServer.listen(0, '127.0.0.1');
    gameServerUrl = `http://127.0.0.1:${gamePort}`;

    apiApp = await createApiApp({
      dbHandle,
      authOptions: {
        runtimeConfig: { sessionSecret: SHARED_SECRET },
        rateLimitConfig: { windowMs: 60_000, maxPerIp: 1_000, maxPerAccount: 500 },
      },
      lobbyOptions: {
        gameRoomProvisioner: new HttpGameRoomProvisioner({
          baseUrl: gameServerUrl,
          internalSecret: SHARED_SECRET,
        }),
        runtimeConfig: {
          sessionSecret: SHARED_SECRET,
          internalSecret: SHARED_SECRET,
          cleanupIntervalMs: 0,
        },
      },
      tournamentsOptions: {
        runtimeConfig: { nowFn: () => competitionClockMs, maintenanceIntervalMs: 0 },
      },
      leaguesOptions: {
        runtimeConfig: { nowFn: () => competitionClockMs, maintenanceIntervalMs: 0 },
      },
    });
    await apiApp.init();
  });

  afterAll(async () => {
    for (const client of openClients) client.close();
    await apiApp.close();
    await gameServer.close();
    await dbHandle.close();
  });

  async function register(label: string): Promise<Account> {
    const suffix = randomUUID().slice(0, 6);
    const response = await apiApp.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: {
        email: `${label}.${suffix}@truco.ar`,
        password: 'ClaveAdmision123',
        nickname: `${label}${suffix}`.slice(0, 20),
        legal: TEST_LEGAL_ACCEPTANCE,
      },
    });
    expect(response.statusCode, `alta de ${label}`).toBe(201);
    const body = response.json<{
      sessionId: string;
      user: { id: string; nickname: string; role: AuthenticatedPrincipal['role'] };
    }>();
    return {
      cookie: buildCookieHeader(extractAuthCookies(response.headers['set-cookie']).map),
      principal: {
        userId: body.user.id,
        nickname: body.user.nickname,
        sessionId: body.sessionId,
        familyId: body.sessionId,
        email: null,
        isGuest: false,
        emailVerified: false,
        role: body.user.role ?? 'PLAYER',
        mutedUntil: null,
      },
    };
  }

  /** Ticket de jugador común, el que cualquier cuenta logueada pide sin decir para qué mesa. */
  async function plainTicket(account: Account): Promise<string> {
    const response = await apiApp.inject({
      method: 'POST',
      url: '/v1/auth/ws-ticket',
      headers: { cookie: account.cookie },
    });
    expect(response.statusCode).toBe(200);
    return response.json<{ ticket: string }>().ticket;
  }

  async function connect(ticket: string): Promise<SeatClient> {
    const client = new SeatClient();
    await client.connect(gameServerUrl, ticket);
    openClients.push(client);
    return client;
  }

  async function expectOutsiderRejected(roomId: string): Promise<void> {
    const outsider = await register('ajeno');
    const client = await connect(await plainTicket(outsider));
    const answer = await client.join(roomId);
    expect(seatedUserIds(answer), 'la cuenta ajena quedó sentada').not.toContain(
      outsider.principal.userId,
    );
    expect(answer.type).toBe('error');
    expect(answer.payload['code']).toBe('FORBIDDEN');
  }

  async function provisionTournamentRoom(): Promise<string> {
    const tournaments = apiApp.get(TournamentsService);
    const players = [
      await register('torneo1'),
      await register('torneo2'),
      await register('torneo3'),
      await register('torneo4'),
    ];
    const tournament = await tournaments.create(
      players[0]!.principal,
      {
        name: `Copa ${randomUUID().slice(0, 6)}`,
        format: 'SINGLE_ELIMINATION',
        visibility: 'PRIVATE',
        capacity: 4,
        rules: {
          mode: '1v1',
          rulesetCode: 'ar-corto-15-flor-v1',
          targetScore: 15,
          florEnabled: true,
          turnTimeoutMs: 25_000,
        },
        registrationMinutes: 5,
        checkInMinutes: 5,
        noShowMinutes: 10,
        prizes: [],
        official: false,
      },
      { ip: '10.0.37.1' },
    );
    for (const player of players) {
      await tournaments.register(player.principal, tournament.id);
      await tournaments.checkIn(player.principal, tournament.id);
    }
    competitionClockMs += 41 * 60_000;
    expect(await tournaments.startTournament(tournament.id, new Date(competitionClockMs))).toBe(
      true,
    );
    const [ready] = await dbHandle.db
      .select({ roomId: tournamentMatchesTable.roomId })
      .from(tournamentMatchesTable)
      .where(
        and(
          eq(tournamentMatchesTable.tournamentId, tournament.id),
          eq(tournamentMatchesTable.status, 'READY'),
        ),
      )
      .limit(1);
    expect(ready?.roomId, 'el cruce tiene sala').toBeTruthy();
    return ready!.roomId!;
  }

  async function provisionLeagueRoom(): Promise<string> {
    const leagues = apiApp.get(LeaguesService);
    const organizer = await register('liga0');
    const players = [await register('liga1'), await register('liga2')];
    const league = await leagues.create(
      organizer.principal,
      {
        name: `Liga ${randomUUID().slice(0, 6)}`,
        mode: '1v1',
        division: 'PLATA',
        season: {
          label: `T${randomUUID().slice(0, 6)}`,
          startsAt: new Date(competitionClockMs + 60 * 60_000).toISOString(),
          endsAt: new Date(competitionClockMs + 60 * 24 * 60 * 60_000).toISOString(),
        },
        rules: {
          rulesetCode: 'ar-standard-v1',
          targetScore: 30,
          florEnabled: true,
          turnTimeoutMs: 25_000,
        },
        schedule: {
          format: 'ROUNDS',
          rounds: 1,
          daysBetweenRounds: 7,
          roundWindowHours: 48,
          maxReschedulesPerMatch: 2,
          rescheduleMinHoursBeforeDeadline: 12,
          rescheduleExtensionHours: 48,
        },
        promotion: { promotions: 1, relegations: 1, minMatchesToMove: 1 },
        capacity: 16,
        registrationMinutes: 30,
        prizes: [],
        official: false,
      },
      { ip: '10.0.37.2' },
    );
    for (const player of players) await leagues.join(player.principal, league.id);
    await leagues.start(organizer.principal, league.id);
    const [round] = await dbHandle.db
      .select({ startsAt: leagueRoundsTable.startsAt })
      .from(leagueRoundsTable)
      .where(eq(leagueRoundsTable.leagueId, league.id))
      .orderBy(asc(leagueRoundsTable.number))
      .limit(1);
    competitionClockMs = round!.startsAt.getTime() + 60_000;
    // La primera pasada abre la jornada; la segunda aprovisiona lo que quedó pendiente.
    await leagues.runMaintenance();
    await leagues.runMaintenance();
    const [match] = await dbHandle.db
      .select({ roomId: leagueMatchesTable.roomId })
      .from(leagueMatchesTable)
      .where(eq(leagueMatchesTable.leagueId, league.id))
      .limit(1);
    expect(match?.roomId, 'la partida de liga tiene sala').toBeTruthy();
    return match!.roomId!;
  }

  async function provisionInviteTable(): Promise<string> {
    const owner = await register('anfitrion');
    const created = await apiApp.inject({
      method: 'POST',
      url: '/v1/tables',
      headers: { cookie: owner.cookie },
      payload: { mode: '1v1', visibility: 'PRIVATE' },
    });
    expect(created.statusCode).toBe(201);
    return created.json<{ id: string; roomId: string }>().roomId;
  }

  it('cruce de torneo privado: una cuenta ajena no se sienta', async () => {
    await expectOutsiderRejected(await provisionTournamentRoom());
  }, 60_000);

  it('partida de liga: una cuenta ajena no se sienta', async () => {
    await expectOutsiderRejected(await provisionLeagueRoom());
  }, 60_000);

  it('mesa privada por invitación: una cuenta ajena no se sienta', async () => {
    await expectOutsiderRejected(await provisionInviteTable());
  }, 60_000);
});
