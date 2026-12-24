/**
 * A claim store inside one process, for tests and single-instance apps.
 *
 * The trap: claims kept in memory are not shared. With two replicas each one
 * hands out its own claim, so use a store backed by a service there. A restart
 * forgets every claim, so keep them short.
 */
import { assertTtl, type ClaimStore } from './claims.js';

export interface MemoryClaimStoreOptions {
  /** Milliseconds from any fixed start. Defaults to the process's monotonic clock. */
  readonly now?: () => number;
}

export function memoryClaimStore(options: MemoryClaimStoreOptions = {}): ClaimStore {
  // Monotonic, so a wall clock correction never frees or prolongs a claim.
  const now = options.now ?? (() => performance.now());
  const expiries = new Map<string, number>();

  // Synchronous, so nothing runs between the read and the write: that is what
  // keeps it one step.
  function claimNow(key: string, ttlMs: number): boolean {
    assertTtl(ttlMs);

    const at = now();

    // Expired claims go here, so the map stays as large as what is claimed.
    for (const [other, expiry] of expiries) {
      if (expiry <= at) expiries.delete(other);
    }

    if (expiries.has(key)) return false;

    expiries.set(key, at + ttlMs);

    return true;
  }

  return {
    // Inside the promise, so a refused lifetime rejects as it does in every store.
    claim: (key, ttlMs) =>
      new Promise((resolve) => {
        resolve(claimNow(key, ttlMs));
      }),
  };
}
