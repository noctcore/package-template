import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'bun:test';

interface Job {
  if?: string;
  strategy?: { matrix?: { include?: { os?: string }[] } };
  steps?: { if?: string; uses?: string; run?: string }[];
  environment?: { name?: string };
  permissions?: Record<string, string>;
}

const { on, jobs } = Bun.YAML.parse(
  readFileSync(new URL('../.github/workflows/docs.yml', import.meta.url), 'utf8'),
) as {
  on: Record<'push' | 'pull_request', { paths: string[] }>;
  jobs: Record<string, Job>;
};

/** A pull request that breaks the site has to say so, with or without Pages. */
describe('docs.yml builds the site', () => {
  test('without a condition, on Linux and Windows', () => {
    const build = jobs['build'];

    expect(build).toBeDefined();
    expect(build?.if).toBeUndefined();

    expect(build?.strategy?.matrix?.include?.map(({ os }) => os)).toEqual([
      'ubuntu-24.04',
      'windows-latest',
    ]);

    expect(build?.steps?.map(({ run }) => run)).toContain('bun run docs:build');
  });

  test('for a pull request that changes anything the site is built or checked from', () => {
    expect(on.pull_request.paths).toEqual(on.push.paths);

    const globs = on.pull_request.paths.map((path) => new Bun.Glob(path));

    const missed = [
      'site/docs-url.ts',
      'packages/tplpkg/src/index.ts',
      'packages/tplpkg/package.json',
      'packages/tplpkg/README.md',
      'packages/tplpkg/tests/traps/TRAPS.md',
      'packages/tplpkg/tests/traps/T01-check-then-write.test.ts',
      'changelog/releases.json',
      'CHANGELOG.md',
      '.changeset/first-release.md',
      '.noctcore/release-notes.json',
      'scripts/api-entries.ts',
      'scripts/package-tarballs.ts',
      'tsconfig.base.json',
      'package.json',
      'bun.lock',
      '.github/workflows/docs.yml',
    ].filter((file) => !globs.some((glob) => glob.match(file)));

    expect(missed).toEqual([]);
  });
});

/** Nothing is published until the owner sets the variable, and never from a pull request. */
describe('docs.yml deploys only from main and with PAGES_ENABLED', () => {
  test('only one step uploads the site, under the same condition as the deploy', () => {
    const uploads = Object.values(jobs)
      .flatMap(({ steps = [] }) => steps)
      .filter(({ uses }) => uses?.includes('/upload-pages-artifact@'));

    expect(uploads.map((step) => step.if)).toEqual([
      "runner.os == 'Linux' && github.event_name != 'pull_request' && " +
        "github.ref == 'refs/heads/main' && vars.PAGES_ENABLED == 'true'",
    ]);
  });

  test('deploy asks for the variable before it names the environment', () => {
    expect(jobs['deploy']?.environment?.name).toBe('github-pages');

    expect(jobs['deploy']?.if).toBe(
      "github.event_name != 'pull_request' && github.ref == 'refs/heads/main' && " +
        "vars.PAGES_ENABLED == 'true'",
    );
  });

  test('only deploy holds id-token: write', () => {
    const holders = Object.entries(jobs)
      .filter(([, job]) => job.permissions?.['id-token'] !== undefined)
      .map(([name]) => name);

    expect(holders).toEqual(['deploy']);
  });
});
