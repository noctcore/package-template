import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'bun:test';

interface Job {
  if?: string;
  needs?: string[];
  'continue-on-error'?: unknown;
  steps: {
    if?: string;
    run?: string;
    env?: Record<string, string>;
    'continue-on-error'?: unknown;
  }[];
}

const workflow = Bun.YAML.parse(
  readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'),
) as { jobs: Record<string, Job> };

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

/** The expression itself, run by jq on what `toJSON(needs)` would give. */
describe('ci.yml ci ok verdict', () => {
  const job = workflow.jobs['ci-ok'];
  const step = job?.steps[0];
  // The verdict is the script's last line, so its exit code is the step's.
  const last = step?.run?.trim().split('\n').at(-1) ?? '';
  const expression = /^echo "\$NEEDS" \| jq -e '([^']+)' > \/dev\/null$/u.exec(last)?.[1];

  test('is the last line of the only step, which always runs and may not be ignored', () => {
    expect(expression).toBeDefined();
    expect(job?.steps).toHaveLength(1);
    expect(step?.env?.['NEEDS']).toBe('${{ toJSON(needs) }}');
    expect(step?.if).toBeUndefined();
    expect(step?.['continue-on-error']).toBeUndefined();
    expect(job?.['continue-on-error']).toBeUndefined();
  });

  /** jq is on every GitHub runner; a machine without it skips these, CI never does. */
  const noJq = Bun.which('jq') === null && !process.env['CI'];

  function passes(results: readonly string[]): boolean {
    const needs = Object.fromEntries(results.map((result, index) => [`job${index}`, { result }]));

    const run = Bun.spawnSync(['jq', '-e', expression ?? ''], {
      stdin: Buffer.from(JSON.stringify(needs)),
      stdout: 'ignore',
    });

    return run.exitCode === 0;
  }

  test.skipIf(noJq)('passes when every needed job succeeded', () => {
    expect(passes(['success', 'success'])).toBe(true);
  });

  for (const result of ['failure', 'cancelled', 'skipped'])
    test.skipIf(noJq)(`fails when a needed job is ${result}`, () => {
      expect(passes(['success', result])).toBe(false);
      expect(passes([result])).toBe(false);
    });

  test.skipIf(noJq)('fails when nothing is needed', () => {
    expect(passes([])).toBe(false);
  });
});
