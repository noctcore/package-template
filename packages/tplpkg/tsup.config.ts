import { defineConfig } from 'tsup';

// Dual ESM and CommonJS output, each with its own declarations (.d.ts and
// .d.cts). Every entry here has a matching key in the `exports` of
// package.json, and a report in api/.
export default defineConfig({
  entry: {
    index: 'src/index.ts',
    // tpl:if redis
    redis: 'src/redis.ts',
    // tpl:end
    // tpl:if postgres
    postgres: 'src/postgres.ts',
    // tpl:end
  },
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'es2022',
});
