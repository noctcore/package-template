import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

// Integration tests against real services (see docker-compose.yml). They read
// the URLs in .env.example from the environment or from a .env file at the
// repository root. A suite whose URL is missing is skipped, unless
// TPLPKG_REQUIRE_SERVICES=1 (set in CI) turns that into a failure.
const ENV_FILE = fileURLToPath(new URL('../../.env', import.meta.url));

if (existsSync(ENV_FILE)) loadEnvFile(ENV_FILE);

export default defineConfig({
  test: {
    include: ['tests/**/*.int.test.ts'],
    // Without services there may be no integration suite at all.
    passWithNoTests: true,
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
