import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'bun:test';

interface Job {
  if?: string;
  environment?: { name?: string };
  permissions?: Record<string, string>;
}

const { jobs } = Bun.YAML.parse(
  readFileSync(new URL('../.github/workflows/docs.yml', import.meta.url), 'utf8'),
) as { jobs: Record<string, Job> };

/** The site is not built or deployed until the owner sets the variable. */
describe('docs.yml stays off until PAGES_ENABLED', () => {
  test('build waits for the variable', () => {
    expect(jobs['build']?.if).toBe("vars.PAGES_ENABLED == 'true'");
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
