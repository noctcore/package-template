/**
 * The claim contract, and the input check every store shares.
 *
 * The trap: "read the key, and if it is free, write it" is two steps. Two
 * callers that read at the same moment both find the key free, and both do the
 * work. A store must decide and record in one step.
 */
export interface ClaimStore {
  /**
   * Claims `key` for `ttlMs` milliseconds. Resolves to `true` for the one
   * caller that got it, and to `false` for everyone else until it expires.
   *
   * A claim lasts only as long as the store keeps it: one that loses its data
   * hands the key out again, so work that must not repeat needs its own guard.
   */
  claim(key: string, ttlMs: number): Promise<boolean>;
}

/**
 * Refuses a lifetime a store would treat as "never expires" or "already
 * expired". Every store calls it, so a mistake fails the same way everywhere.
 */
export function assertTtl(ttlMs: number): void {
  if (Number.isSafeInteger(ttlMs) && ttlMs > 0) return;

  throw new RangeError(`ttlMs must be a positive whole number of milliseconds, got ${ttlMs}`);
}
