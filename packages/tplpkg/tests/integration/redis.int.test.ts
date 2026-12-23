import { randomUUID } from 'node:crypto';

import { Redis } from 'ioredis';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { redisClaimStore } from '../../src/redis.js';
import { claimStoreContract } from '../support/claim-store-contract.js';
import { describeService } from '../support/services.js';

describeService('REDIS_URL', (url) => {
  const prefix = `test:${randomUUID()}:`;
  let client: Redis;

  beforeAll(() => {
    client = new Redis(url, { maxRetriesPerRequest: 1 });
  });

  afterAll(async () => {
    const keys = await client.keys(`${prefix}*`);

    if (keys.length > 0) await client.del(...keys);

    client.disconnect();
  });

  claimStoreContract(() => redisClaimStore(client, { prefix }));

  it('never stores a claim without an expiry', async () => {
    await redisClaimStore(client, { prefix }).claim('ttl', 60_000);

    expect(await client.pttl(`${prefix}ttl`)).toBeGreaterThan(0);
  });
});
