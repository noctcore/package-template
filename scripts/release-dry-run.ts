/**
 * The release workflow's publish step, in dry-run form.
 *
 * For checking a release locally. The release workflow publishes for real with
 * `bun run release`; this builds, then asks npm what each public package would
 * publish, without contacting the registry for a write.
 *
 * It prints no "New tag:" lines, so it creates no tags and no GitHub releases.
 *
 *   bun run release:dry-run
 */
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { workspacePackages } from './package-tarballs.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

/** Stops the dry run, naming what failed, unless the command exited 0. */
function expectSuccess(result: SpawnSyncReturns<Buffer>, what: string, cwd: string): void {
  if (result.status === 0) return;

  console.error(`${what} failed in ${cwd}`);
  process.exit(result.status ?? 1);
}

/**
 * `npm publish --dry-run`, its arguments written once and apart from the
 * program. On Windows `npm` is a .cmd shim that only a shell can start; the
 * arguments are fixed, so the shell reads nothing a person or a package chose.
 */
function publishDryRun(cwd: string): SpawnSyncReturns<Buffer> {
  return spawnSync('npm', ['publish', '--dry-run', '--provenance=false', '--access', 'public'], {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
}

expectSuccess(
  spawnSync(process.execPath, ['run', 'build'], { cwd: ROOT, stdio: 'inherit' }),
  `${process.execPath} run build`,
  ROOT,
);

const released = workspacePackages().filter(({ manifest }) => manifest.private !== true);

for (const { dir, manifest } of released) {
  console.log(`\n=== ${manifest.name}@${manifest.version} (dry run)`);
  expectSuccess(publishDryRun(dir), 'npm publish --dry-run', dir);
}

if (released.length === 0) console.log('\nnothing to publish: every package is private');
