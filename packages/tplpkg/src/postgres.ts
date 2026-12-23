/**
 * A claim store on Postgres, shared by every replica.
 *
 * The trap: `SELECT` and then `INSERT` lets two transactions both find the key
 * free. One `INSERT ... ON CONFLICT DO UPDATE ... WHERE` locks the row, so the
 * second caller waits and then sees the first one's claim. Time comes from the
 * database, so replicas with different clocks agree on what has expired.
 */
import { assertTtl, type ClaimStore } from './claims.js';

/**
 * The part of a `pg` `Pool` or `Client` the store uses. Written out here
 * because `pg` ships no types of its own, so importing them would make every
 * consumer install `@types/pg`.
 */
export interface PostgresClient {
  query(text: string, values: unknown[]): Promise<{ readonly rowCount: number | null }>;
}

/** The table the store needs. Run it in a migration. */
export const CLAIMS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS claims (
  key text PRIMARY KEY,
  expires_at timestamptz NOT NULL
)`;

const CLAIM_SQL = `INSERT INTO claims (key, expires_at)
VALUES ($1, clock_timestamp() + $2 * interval '1 millisecond')
ON CONFLICT (key) DO UPDATE SET expires_at = EXCLUDED.expires_at
WHERE claims.expires_at <= clock_timestamp()`;

export function postgresClaimStore(client: PostgresClient): ClaimStore {
  return {
    async claim(key, ttlMs) {
      assertTtl(ttlMs);

      const result = await client.query(CLAIM_SQL, [key, ttlMs]);

      return result.rowCount === 1;
    },
  };
}
