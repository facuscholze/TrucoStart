import { randomUUID } from 'node:crypto';
import { AR_STANDARD_V1 } from '@truco/engine';
import { createGameServer, type GameServerInstance } from '@truco/game-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpGameRoomProvisioner } from '../ports/game-room-provisioner.js';

const SECRET = 'issue-055-spectator-rpc-over-http-32-chars!';

describe('ISSUE-055: las RPC de espectadores llegan al game-server real por HTTP', () => {
  let gameServer: GameServerInstance;
  let provisioner: HttpGameRoomProvisioner;

  beforeAll(async () => {
    gameServer = createGameServer({
      sessionSecret: SECRET,
      internalSecret: SECRET,
      seedEncryptionKey: SECRET,
      allowAdHocRooms: false,
    });
    const port = await gameServer.listen(0, '127.0.0.1');
    provisioner = new HttpGameRoomProvisioner({
      baseUrl: `http://127.0.0.1:${port}`,
      internalSecret: SECRET,
    });
  });

  afterAll(async () => {
    await gameServer.close();
  });

  async function provisionPublicRoom(): Promise<string> {
    const roomId = randomUUID();
    await provisioner.provisionRoom({
      roomId,
      mode: '1v1',
      visibility: 'PUBLIC',
      admission: 'OPEN',
      rulesetCode: 'ar-standard-v1',
      ruleset: AR_STANDARD_V1 as unknown as Record<string, unknown>,
      targetScore: 15,
      florEnabled: false,
      turnTimeoutMs: 15_000,
    });
    return roomId;
  }

  it('abre la ventana de espectadores y la consulta', async () => {
    const roomId = await provisionPublicRoom();

    await provisioner.setSpectatorAccess(roomId, {
      openToPublic: true,
      delaySeconds: 30,
      policy: 'PUBLIC_TABLE',
    });

    expect(await provisioner.describeSpectators(roomId)).toMatchObject({
      roomId,
      count: 0,
      delaySeconds: 30,
      policy: 'PUBLIC_TABLE',
      spectators: [],
    });
  });

  it('la cierra', async () => {
    const roomId = await provisionPublicRoom();
    await provisioner.setSpectatorAccess(roomId, {
      openToPublic: true,
      delaySeconds: 30,
      policy: 'PUBLIC_TABLE',
    });

    await provisioner.setSpectatorAccess(roomId, {
      openToPublic: false,
      delaySeconds: 30,
      policy: null,
    });

    expect(await provisioner.describeSpectators(roomId)).toMatchObject({ roomId, policy: null });
  });

  it('las rutas de sala del aprovisionamiento siguen respondiendo', async () => {
    const roomId = await provisionPublicRoom();
    await expect(
      provisioner.releaseSeat(roomId, randomUUID(), Date.now()),
    ).resolves.toBeUndefined();
    await expect(provisioner.deleteRoom(roomId)).resolves.toBeUndefined();
  });
});
