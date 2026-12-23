/**
 * A claim store on Redis, shared by every replica.
 *
 * The trap: `SETNX` and then `PEXPIRE` are two commands. A process that dies
 * between them leaves a claim that never expires. `SET` with `PX` and `NX` is
 * one command.
 */
import type { Redis } from 'ioredis';

import { assertTtl, type ClaimStore } from './claims.js';

export interface RedisClaimStoreOptions {
  /** Put in front of every key. Defaults to `tplpkg:`. */
  readonly prefix?: string;
}

export function redisClaimStore(client: Redis, options: RedisClaimStoreOptions = {}): ClaimStore {
  const prefix = options.prefix ?? 'tplpkg:';

  return {
    async claim(key, ttlMs) {
      assertTtl(ttlMs);

      return (await client.set(`${prefix}${key}`, '1', 'PX', ttlMs, 'NX')) === 'OK';
    },
  };
}
