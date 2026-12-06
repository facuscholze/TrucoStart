import { once } from 'node:events';
import type { Redis } from 'ioredis';
import { describe, expect, it } from 'vitest';
import { RedisInternalNonceStore } from '../nonce-store.js';

const redisUrl = process.env['REDIS_URL'];
const redisIt = redisUrl ? it : it.skip;

describe('RedisInternalNonceStore', () => {
  redisIt('cerrar durante el handshake no descarta un consumo pendiente', async () => {
    const store = new RedisInternalNonceStore(redisUrl!);
    await once((store as unknown as { redis: Redis }).redis, 'connect');

    const consumed = store.consume(`handshake-${Date.now()}`, 1_000);
    await store.close();

    await expect(consumed).resolves.toBe(true);
  });
});
