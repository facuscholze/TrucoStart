import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { SPECTATOR_DEFAULT_DELAY_SECONDS } from '@truco/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../../../bootstrap.js';
import {
  createAdaptiveTestDatabase,
  type DatabaseConnectionHandle,
} from '../../../db/database.provider.js';
import { buildCookieHeader, extractAuthCookies } from '../../auth/tests/test-cookie-jar.js';
import { InMemoryGameRoomProvisioner } from '../../lobby/ports/game-room-provisioner.js';
import { SpectatorPolicyService } from '../spectator-policy.service.js';

/**
 * M10c — política de espectadores, por HTTP y contra base real (PGlite en este entorno, PostgreSQL
 * en CI). Lo que se prueba acá es la decisión: quién puede mirar qué, y que la negativa no revele
 * la existencia de mesas privadas.
 */

const SECRET = 'm10c-spectator-policy-secret-32chars-ok!!';

describe('M10c política de espectadores', () => {
  let dbHandle: DatabaseConnectionHandle;
  let app: NestFastifyApplication;
  const provisioner = new InMemoryGameRoomProvisioner();

  beforeAll(async () => {
    dbHandle = await createAdaptiveTestDatabase();
    app = await createApiApp({
      dbHandle,
      authOptions: { runtimeConfig: { sessionSecret: SECRET } },
      lobbyOptions: {
        gameRoomProvisioner: provisioner,
        runtimeConfig: { sessionSecret: SECRET, internalSecret: SECRET, cleanupIntervalMs: 0 },
      },
    });
    // Sin `listen`: `app.inject` habla con la app en proceso, más rápido y sin puerto.
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  async function guest(name: string, ip = '10.60.0.1'): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/guest',
      remoteAddress: ip,
      payload: { deviceName: name },
    });
    expect(res.statusCode).toBe(201);
    return buildCookieHeader(extractAuthCookies(res.headers['set-cookie']).map);
  }

  async function createTable(
    cookie: string,
    visibility: 'PUBLIC' | 'PRIVATE',
    mode: '1v1' | '2v2' = '1v1',
  ): Promise<{ id: string; roomId: string }> {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/tables',
      headers: { cookie },
      payload: { mode, visibility, rulesetCode: 'ar-corto-15-v1' },
    });
    expect(res.statusCode).toBe(201);
    return res.json() as { id: string; roomId: string };
  }

  it('una mesa pública se puede mirar, y el retraso por defecto es el del producto (60 s)', async () => {
    const owner = await guest('DueñoPublico', '10.61.0.1');
    const viewer = await guest('Mirona', '10.61.0.2');
    const table = await createTable(owner, 'PUBLIC');

    const res = await app.inject({
      method: 'GET',
      url: `/v1/tables/${table.id}/spectator-access`,
      headers: { cookie: viewer },
      remoteAddress: '10.61.0.2',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      allowed: boolean;
      policy: string;
      delaySeconds: number;
      isPlayer: boolean;
    };
    expect(body.allowed).toBe(true);
    expect(body.policy).toBe('PUBLIC_TABLE');
    expect(body.delaySeconds).toBe(SPECTATOR_DEFAULT_DELAY_SECONDS);
    expect(body.delaySeconds).toBe(60);
    expect(body.isPlayer).toBe(false);

    // La decisión llegó al game-server como ventana abierta.
    expect(provisioner.getSpectatorAccess(table.roomId)).toMatchObject({
      openToPublic: true,
      policy: 'PUBLIC_TABLE',
      delaySeconds: 60,
    });
  });

  it('una mesa privada ajena responde igual que una inexistente (no se puede enumerar)', async () => {
    const owner = await guest('DueñoPrivado', '10.62.0.1');
    const viewer = await guest('Curiosa', '10.62.0.2');
    const table = await createTable(owner, 'PRIVATE');
    const randomUuid = '00000000-0000-4000-8000-000000000000';

    const privateRes = await app.inject({
      method: 'GET',
      url: `/v1/tables/${table.id}/spectator-access`,
      headers: { cookie: viewer },
      remoteAddress: '10.62.0.2',
    });
    const missingRes = await app.inject({
      method: 'GET',
      url: `/v1/tables/${randomUuid}/spectator-access`,
      headers: { cookie: viewer },
      remoteAddress: '10.62.0.3',
    });

    expect(privateRes.statusCode).toBe(200);
    expect(missingRes.statusCode).toBe(200);
    expect((privateRes.json() as { allowed: boolean }).allowed).toBe(false);
    expect((privateRes.json() as { denialReason: string }).denialReason).toBe('ROOM_NOT_FOUND');
    // Misma forma y mismo motivo: no se distingue "privada" de "no existe".
    expect((privateRes.json() as { denialReason: string }).denialReason).toBe(
      (missingRes.json() as { denialReason: string }).denialReason,
    );
  });

  it('con enlace firmado se mira una mesa privada, el enlace vence y no se puede falsificar', async () => {
    const owner = await guest('DueñoQueAbre', '10.63.0.1');
    const table = await createTable(owner, 'PRIVATE');

    // El dueño está sentado (asiento 0): no puede mirarse a sí mismo, aunque sea el dueño. Es
    // justo la garantía que evita la doble pantalla para ver el compañero.
    const ownerView = await app.inject({
      method: 'GET',
      url: `/v1/tables/${table.id}/spectator-access`,
      headers: { cookie: owner },
      remoteAddress: '10.63.0.1',
    });
    expect((ownerView.json() as { allowed: boolean; denialReason: string }).allowed).toBe(false);
    expect((ownerView.json() as { denialReason: string }).denialReason).toBe('SELF_SPECTATING');

    const linkRes = await app.inject({
      method: 'POST',
      url: `/v1/tables/${table.id}/spectators/link`,
      headers: { cookie: owner },
      payload: { ttlMinutes: 5 },
    });
    expect(linkRes.statusCode).toBe(201);
    const link = linkRes.json() as { path: string; expiresAt: string };
    expect(link.path).toContain(`/mesa/${table.id}/mirar?`);
    expect(new Date(link.expiresAt).getTime()).toBeGreaterThan(Date.now());

    const params = new URLSearchParams(link.path.split('?')[1] ?? '');
    const viewer = await guest('ConEnlace', '10.63.0.2');
    const withLink = await app.inject({
      method: 'GET',
      url: `/v1/tables/${table.id}/spectator-access?${params.toString()}`,
      headers: { cookie: viewer },
      remoteAddress: '10.63.0.2',
    });
    expect((withLink.json() as { allowed: boolean; policy: string }).allowed).toBe(true);
    expect((withLink.json() as { policy: string }).policy).toBe('SIGNED_LINK');

    // Enlace manipulado: firma inválida. Se responde igual que una mesa inexistente.
    const tampered = new URLSearchParams(params);
    tampered.set('sig', 'firma-falsa');
    const badLink = await app.inject({
      method: 'GET',
      url: `/v1/tables/${table.id}/spectator-access?${tampered.toString()}`,
      headers: { cookie: viewer },
      remoteAddress: '10.63.0.3',
    });
    expect((badLink.json() as { allowed: boolean; denialReason: string }).allowed).toBe(false);
    expect((badLink.json() as { denialReason: string }).denialReason).toBe('ROOM_NOT_FOUND');
  });

  it('un jugador de la mesa no puede mirarse a sí mismo (sería una segunda pantalla)', async () => {
    const owner = await guest('Jugador', '10.64.0.1');
    const rival = await guest('Rival', '10.64.0.2');
    const table = await createTable(owner, 'PUBLIC');

    const join = await app.inject({
      method: 'POST',
      url: `/v1/tables/${table.id}/join`,
      headers: { cookie: rival },
      payload: { preferredSeat: 1 },
    });
    expect(join.statusCode).toBeLessThan(400);

    const asRival = await app.inject({
      method: 'GET',
      url: `/v1/tables/${table.id}/spectator-access`,
      headers: { cookie: rival },
      remoteAddress: '10.64.0.2',
    });
    expect((asRival.json() as { allowed: boolean }).allowed).toBe(false);
    expect((asRival.json() as { denialReason: string }).denialReason).toBe('SELF_SPECTATING');
    expect((asRival.json() as { isPlayer: boolean }).isPlayer).toBe(true);

    const ticket = await app.inject({
      method: 'POST',
      url: `/v1/tables/${table.id}/spectator-ticket`,
      headers: { cookie: rival },
      remoteAddress: '10.64.0.2',
    });
    expect(ticket.statusCode).toBe(403);
  });

  it('el ticket de espectador lleva sala y motivo, y no se emite sin acceso', async () => {
    const owner = await guest('DueñoTicket', '10.65.0.1');
    const viewer = await guest('MironaTicket', '10.65.0.2');
    const table = await createTable(owner, 'PUBLIC');

    const res = await app.inject({
      method: 'POST',
      url: `/v1/tables/${table.id}/spectator-ticket`,
      headers: { cookie: viewer },
      remoteAddress: '10.65.0.2',
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { ticket: string; expiresAt: number };
    // Formato del ticket: `<payload base64url>.<firma base64url>`.
    const payload = JSON.parse(
      Buffer.from(body.ticket.split('.')[0] ?? '', 'base64url').toString('utf8'),
    ) as { spectatorRoomId?: string; spectatorPolicy?: string };
    expect(payload.spectatorRoomId).toBe(table.roomId);
    expect(payload.spectatorPolicy).toBe('PUBLIC_TABLE');
  });

  it('sólo el dueño abre, cierra y genera enlaces; el retraso se acota al rango permitido', async () => {
    const owner = await guest('DueñoControl', '10.66.0.1');
    const other = await guest('Ajena', '10.66.0.2');
    const table = await createTable(owner, 'PRIVATE');

    // Mesa privada ajena: administrarla responde «no existe», no «prohibido» (si no, confirma
    // que la mesa existe).
    const denied = await app.inject({
      method: 'POST',
      url: `/v1/tables/${table.id}/spectators`,
      headers: { cookie: other },
      payload: { openToPublic: true, delaySeconds: 60 },
    });
    expect(denied.statusCode).toBe(404);

    const opened = await app.inject({
      method: 'POST',
      url: `/v1/tables/${table.id}/spectators`,
      headers: { cookie: owner },
      payload: { openToPublic: true, delaySeconds: 90 },
    });
    expect(opened.statusCode).toBe(201);
    expect(provisioner.getSpectatorAccess(table.roomId)).toMatchObject({
      openToPublic: true,
      delaySeconds: 90,
      policy: 'OWNER_PERMISSION',
    });

    const closed = await app.inject({
      method: 'POST',
      url: `/v1/tables/${table.id}/spectators`,
      headers: { cookie: owner },
      payload: { openToPublic: false, delaySeconds: 60 },
    });
    expect(closed.statusCode).toBe(201);
    expect(provisioner.getSpectatorAccess(table.roomId)).toMatchObject({ openToPublic: false });

    // Fuera de rango: el contrato lo rechaza antes de llegar al servicio.
    for (const delaySeconds of [5, 10_000]) {
      const outOfRange = await app.inject({
        method: 'POST',
        url: `/v1/tables/${table.id}/spectators`,
        headers: { cookie: owner },
        payload: { openToPublic: true, delaySeconds },
      });
      expect(outOfRange.statusCode).toBe(400);
    }
  });

  it('el servicio de política firma y verifica enlaces con vencimiento, sin estado en base', () => {
    const policy = app.get(SpectatorPolicyService);
    const roomId = '11111111-1111-4111-8111-111111111111';
    const link = policy.createSignedLink(roomId, 10);
    const params = new URLSearchParams(link.path.split('?')[1] ?? '');

    expect(
      policy.verifySignedLink({
        roomId,
        expires: params.get('expires') ?? undefined,
        linkId: params.get('link') ?? undefined,
        signature: params.get('sig') ?? undefined,
      }).valid,
    ).toBe(true);

    // Otro roomId con la misma firma: no vale.
    expect(
      policy.verifySignedLink({
        roomId: '22222222-2222-4222-8222-222222222222',
        expires: params.get('expires') ?? undefined,
        linkId: params.get('link') ?? undefined,
        signature: params.get('sig') ?? undefined,
      }).valid,
    ).toBe(false);

    // Vencido: no vale, aunque la firma sea correcta.
    const expired = policy.verifySignedLink({
      roomId,
      expires: params.get('expires') ?? undefined,
      linkId: params.get('link') ?? undefined,
      signature: params.get('sig') ?? undefined,
      nowMs: Number(params.get('expires')) + 1,
    });
    expect(expired).toEqual({ valid: false, reason: 'LINK_EXPIRED' });
  });
});
