import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'bun:test';

const workflow = Bun.YAML.parse(
  readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'),
) as { jobs: Record<string, { if?: string; needs?: string[] }> };

/** A branch rule requires only `ci ok`, so it has to stand for every job. */
describe('ci.yml ci ok', () => {
  test('needs every other job of the file', () => {
    const others = Object.keys(workflow.jobs).filter((name) => name !== 'ci-ok');

    expect([...(workflow.jobs['ci-ok']?.needs ?? [])].sort()).toEqual(others.sort());
  });

  test('runs whatever happened before it', () => {
    expect(workflow.jobs['ci-ok']?.if).toBe('always()');
  });
});
