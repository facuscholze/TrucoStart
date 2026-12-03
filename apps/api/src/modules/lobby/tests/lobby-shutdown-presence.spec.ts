import type { AddressInfo } from 'node:net';
import { LOBBY_WS_NAMESPACE } from '@truco/shared';
import { io as createSocketClient } from 'socket.io-client';
import { describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../../../bootstrap.js';
import { createAdaptiveTestDatabase } from '../../../db/database.provider.js';
import { buildCookieHeader, extractAuthCookies } from '../../auth/tests/test-cookie-jar.js';
import type { UserPresenceStore } from '../../social/presence-store.interface.js';
import { InMemoryGameRoomProvisioner } from '../ports/game-room-provisioner.js';

const SECRET = 'apagado-presencia-secreto-minimo-32-chars!!';

/** Store que tarda como una ida y vuelta a Redis y anota qué se le pide ya cerrado. */
function buildSlowStore() {
  const state = { connected: 0, disconnected: 0, closed: false, usedAfterClose: [] as string[] };
  const use = async (operation: string) => {
    if (state.closed) state.usedAfterClose.push(operation);
    await new Promise((resolve) => setTimeout(resolve, 50));
  };
  const store: UserPresenceStore = {
    connect: async () => {
      await use('connect');
      state.connected += 1;
    },
    heartbeat: () => use('heartbeat'),
    disconnect: async () => {
      await use('disconnect');
      state.disconnected += 1;
    },
    isOnline: async () => {
      await use('isOnline');
      return false;
    },
    close: async () => {
      state.closed = true;
    },
  };
  return { state, store };
}

describe('apagado de la API con sockets del lobby conectados (ISSUE-023)', () => {
  it('termina las desconexiones pendientes antes de cerrar el store de presencia', async () => {
    const { state, store } = buildSlowStore();
    const dbHandle = await createAdaptiveTestDatabase();
    const app = await createApiApp({
      dbHandle,
      authOptions: { runtimeConfig: { sessionSecret: SECRET } },
      lobbyOptions: {
        presenceStore: store,
        gameRoomProvisioner: new InMemoryGameRoomProvisioner(),
        runtimeConfig: { sessionSecret: SECRET, internalSecret: SECRET, cleanupIntervalMs: 0 },
      },
    });
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    const guest = await app.inject({
      method: 'POST',
      url: '/v1/auth/guest',
      payload: { deviceName: 'Apagado' },
    });
    const socket = createSocketClient(`http://127.0.0.1:${port}${LOBBY_WS_NAMESPACE}`, {
      transports: ['websocket'],
      reconnection: false,
      extraHeaders: {
        cookie: buildCookieHeader(extractAuthCookies(guest.headers['set-cookie']).map),
      },
    });
    await vi.waitFor(() => expect(state.connected).toBe(1));

    await app.close();
    // Margen para que terminen las operaciones que el apagado no haya esperado.
    await new Promise((resolve) => setTimeout(resolve, 300));
    socket.disconnect();
    await dbHandle.close();

    expect(state.usedAfterClose).toEqual([]);
    expect(state.disconnected).toBe(1);
  }, 30_000);
});
