import { randomUUID } from 'node:crypto';

import { expect, it } from 'vitest';

import type { ClaimStore } from '../../src/index.js';

/** What every claim store must do, run against each one. */
export function claimStoreContract(store: () => ClaimStore): void {
  it('gives a key to one of many concurrent callers', async () => {
    const key = randomUUID();

    const won = await Promise.all(Array.from({ length: 50 }, () => store().claim(key, 60_000)));

    expect(won.filter(Boolean)).toHaveLength(1);
  });

  it('keeps keys apart', async () => {
    await expect(store().claim(randomUUID(), 60_000)).resolves.toBe(true);
    await expect(store().claim(randomUUID(), 60_000)).resolves.toBe(true);
  });

  it('gives an expired key out again', async () => {
    const key = randomUUID();

    await expect(store().claim(key, 40)).resolves.toBe(true);
    await expect.poll(() => store().claim(key, 60_000), { timeout: 5_000 }).toBe(true);
    await expect(store().claim(key, 60_000)).resolves.toBe(false);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses a lifetime of %s',
    async (ttlMs) => {
      await expect(store().claim(randomUUID(), ttlMs)).rejects.toThrow(RangeError);
    },
  );
}
