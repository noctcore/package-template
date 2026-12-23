import { defineConfig } from 'vitest/config';

// Fast unit tests: no network, no services.
//
// The run fails when coverage drops below the thresholds. Raise them as tests
// are added; never lower one without saying why in the pull request.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text-summary'],
      thresholds: { lines: 90, branches: 80, functions: 90, statements: 90 },
    },
  },
});
