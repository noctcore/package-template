// Holds the workflow that makes packages from the template: which cases it has, that
// each one really runs, and that its last job cannot pass without all of them.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import { CASES } from './cases.js';
import { TOOLS } from './linters.js';

interface Step {
  readonly uses?: string;
  readonly run?: string;
  readonly env?: Readonly<Record<string, string>>;
}

interface Job {
  readonly name: string;
  readonly if?: string;
  readonly needs?: readonly string[];
  readonly 'runs-on': string;
  readonly strategy?: {
    readonly 'fail-fast'?: boolean;
    readonly matrix: Readonly<Record<string, unknown>>;
  };
  readonly steps: readonly Step[];
}

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const source = read('.github/workflows/template-generate.yml');

const workflow = Bun.YAML.parse(source) as {
  readonly on: Readonly<Record<string, unknown>>;
  readonly jobs: Readonly<Record<string, Job>>;
};

const HERE = "github.repository == 'noctcore/package-template'";
const { package: packages, planted, guides, 'generate-ok': verdict } = workflow.jobs;

describe('the cases', () => {
  // Written out once more on purpose: removing or weakening a case has to change this list too.
  test('are all there', () => {
    const [ubuntu, windows] = ['ubuntu-24.04', 'windows-latest'];

    const row = ({
      id,
      os,
      extras,
      services,
      docs,
      profile,
      dropPlugins,
    }: (typeof CASES)[number]) =>
      [id, os, extras.join('+'), services.join('+'), docs, profile, dropPlugins].join(' | ');

    expect(CASES.map(row)).toEqual([
      `no-services | ${ubuntu} |  |  | pages | neutral | false`,
      `redis | ${ubuntu} |  | redis | pages | neutral | false`,
      `postgres | ${ubuntu} |  | postgres | pages | neutral | false`,
      `two-packages | ${ubuntu} | testing | redis+postgres | https://docs.acme.dev/limits | neutral | false`,
      `no-docs | ${ubuntu} |  |  | none | neutral | true`,
      `noctcore | ${ubuntu} |  |  | pages | noctcore | false`,
      `windows | ${windows} |  |  | pages | neutral | false`,
    ]);
  });

  test('each have a job in the matrix', () => {
    expect(packages?.strategy).toEqual({
      'fail-fast': false,
      matrix: { include: CASES.map(({ id, os }) => ({ case: id, os })) },
    });

    expect(packages?.['runs-on']).toBe('${{ matrix.os }}');
  });
});

describe('the workflow', () => {
  test('runs on every pull request and weekly', () => {
    // No filter: `null` is every pull request.
    expect(workflow.on).toEqual({
      pull_request: null,
      schedule: [{ cron: expect.stringMatching(/^\d+ \d+ \* \* \d$/u) as string }],
    });
  });

  test('runs the scripts, and nothing can skip or ignore them', () => {
    const commands = (job: Job | undefined) => job?.steps.flatMap(({ run }) => run ?? []);

    expect(commands(packages)).toEqual(['bun scripts/generate/package.ts "$CASE"']);
    expect(packages?.steps.at(-1)?.env).toEqual({ CASE: '${{ matrix.case }}' });
    expect(commands(planted)).toEqual(['bun scripts/generate/planted.ts']);

    expect(commands(guides)).toEqual(['bun test ./scripts/init/docs-commands.test.ts']);
    expect(guides?.steps.at(-1)?.env).toEqual({ REQUIRE_SHELLS: '1' });

    expect([packages?.if, planted?.if, guides?.if]).toEqual([HERE, HERE, HERE]);
    expect(source).not.toContain('continue-on-error');

    const steps = Object.values(workflow.jobs).flatMap((job) => job.steps);

    expect(steps.filter((step) => 'if' in step)).toEqual([]);
  });
});

/** A branch rule requires only `generate ok`, so it has to stand for every job. */
describe('generate ok', () => {
  const step = verdict?.steps[0];
  // The verdict is the last line of the script, so its exit code is the one of the step.
  const last = step?.run?.trim().split('\n').at(-1) ?? '';
  const expression = /^echo "\$NEEDS" \| jq -e '([^']+)' > \/dev\/null$/u.exec(last)?.[1];

  test('needs every other job and runs whatever happened to them', () => {
    const others = Object.keys(workflow.jobs).filter((name) => name !== 'generate-ok');

    expect([...(verdict?.needs ?? [])].sort()).toEqual(others.sort());
    expect(verdict?.name).toBe('generate ok');
    expect(verdict?.if).toBe(`always() && ${HERE}`);
    expect(verdict?.steps).toHaveLength(1);
    expect(step?.env).toEqual({ NEEDS: '${{ toJSON(needs) }}' });
    expect(expression).toBeDefined();
  });

  /** jq is on every GitHub runner; a machine without it skips these, CI never does. */
  const noJq = Bun.which('jq') === null && !process.env['CI'];

  test.skipIf(noJq).each([
    ['success', 'success', true],
    ['success', 'failure', false],
    ['success', 'cancelled', false],
    ['skipped', 'success', false],
    ['skipped', 'skipped', false],
  ])('package %s and planted %s: %p', (first, second, passes) => {
    const needs = { package: { result: first }, planted: { result: second } };

    const { exitCode } = Bun.spawnSync(['jq', '-e', expression ?? ''], {
      stdin: Buffer.from(JSON.stringify(needs)),
      stdout: 'ignore',
    });

    expect(exitCode === 0).toBe(passes);
  });
});

test('actionlint is the one of the workflows lint workflow', () => {
  const lint = read('.github/workflows/workflows-lint.yml');
  const actionlint = TOOLS.find(({ name }) => name === 'actionlint');

  expect(lint).toContain(`ACTIONLINT_VERSION: ${actionlint?.version}\n`);
  expect(lint).toContain(`ACTIONLINT_SHA256: ${actionlint?.downloads['linux']?.sha256}\n`);
});
