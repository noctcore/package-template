import { describe, expect, it } from 'vitest';

import { memoryClaimStore } from '../src/index.js';
import { claimStoreContract } from './support/claim-store-contract.js';

describe('memoryClaimStore', () => {
  const shared = memoryClaimStore();

  claimStoreContract(() => shared);

  it('frees a key at its expiry, not before', async () => {
    let time = 0;
    const store = memoryClaimStore({ now: () => time });

    await expect(store.claim('a', 100)).resolves.toBe(true);

    time = 99;

    await expect(store.claim('a', 100)).resolves.toBe(false);

    time = 100;

    await expect(store.claim('a', 100)).resolves.toBe(true);
  });
});
