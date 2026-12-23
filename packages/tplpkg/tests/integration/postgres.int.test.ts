import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { afterAll, beforeAll } from 'vitest';

import { CLAIMS_TABLE_SQL, postgresClaimStore } from '../../src/postgres.js';
import { claimStoreContract } from '../support/claim-store-contract.js';
import { describeService } from '../support/services.js';

describeService('DATABASE_URL', (url) => {
  // A schema of its own, so runs never see each other's rows.
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  let pool: Pool;

  beforeAll(async () => {
    pool = new Pool({ connectionString: url, max: 20, options: `-c search_path=${schema}` });

    await pool.query(`CREATE SCHEMA ${schema}`);
    await pool.query(CLAIMS_TABLE_SQL);
  });

  afterAll(async () => {
    await pool.query(`DROP SCHEMA ${schema} CASCADE`);
    await pool.end();
  });

  claimStoreContract(() => postgresClaimStore(pool));
});
