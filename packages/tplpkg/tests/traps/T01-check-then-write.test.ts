// T1: Two callers check a key at the same moment, both find it free, and both do the work
// Stopped by: `claims.ts` (the contract), one-step `claim` in every store
// Learn: https://tplowner.github.io/tplpkg/learn/traps/#t1
import { describe, expect, it } from 'vitest';

import { memoryClaimStore, type ClaimStore } from '../../src/index.js';

/** The store people write first: read, wait for the answer, then write. */
function checkThenWriteStore(): ClaimStore {
  const taken = new Set<string>();
  const read = async (key: string) => taken.has(key);

  return {
    async claim(key) {
      if (await read(key)) return false;

      taken.add(key);

      return true;
    },
  };
}

async function winners(store: ClaimStore): Promise<number> {
  const won = await Promise.all([store.claim('order-1', 1_000), store.claim('order-1', 1_000)]);

  return won.filter(Boolean).length;
}

describe('T1 check then write', () => {
  it('the trap: both callers win', async () => {
    expect(await winners(checkThenWriteStore())).toBe(2);
  });

  it('the package: one caller wins', async () => {
    expect(await winners(memoryClaimStore())).toBe(1);
  });
});
