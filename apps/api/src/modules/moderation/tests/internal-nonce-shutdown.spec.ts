import { describe, expect, it } from 'vitest';
import { createApiApp } from '../../../bootstrap.js';
import { InternalNonceStoreService } from '../../../common/internal-rpc/nonce-store.js';
import { createAdaptiveTestDatabase } from '../../../db/database.provider.js';

const SECRET = 'apagado-nonces-secreto-minimo-32-chars!!';
const redisIt = process.env['REDIS_URL'] ? it : it.skip;

describe('apagado de la API y nonces de las RPC internas (ISSUE-027)', () => {
  redisIt(
    'el store de nonces sigue respondiendo hasta que cierra el servidor HTTP',
    async () => {
      const dbHandle = await createAdaptiveTestDatabase();
      const app = await createApiApp({
        dbHandle,
        authOptions: { runtimeConfig: { sessionSecret: SECRET } },
      });
      await app.listen(0, '127.0.0.1');
      const nonces = app.get(InternalNonceStoreService);
      let consumeAtHttpClose: Promise<boolean> | undefined;
      app.getHttpServer().once('close', () => {
        consumeAtHttpClose = nonces.consume(`apagado-${Date.now()}`, 1_000);
      });

      await app.close();
      await dbHandle.close();

      await expect(consumeAtHttpClose).resolves.toBe(true);
    },
    30_000,
  );
});
