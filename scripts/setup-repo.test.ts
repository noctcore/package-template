import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, test } from 'bun:test';

import { readPackages, readSettings, type Ruleset } from './repo-settings';
import type { Gh } from './repo-settings-live';
import { main, npmSteps } from './setup-repo';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const NAME = 'octo/limits';
const BASE = `repos/${NAME}`;

const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const temporary: string[] = [];

afterAll(() => {
  for (const dir of temporary) rmSync(dir, { recursive: true, force: true });
});

/** A checkout with the real settings files, filled in as init leaves them. */
function fixture(fill = true): string {
  const root = mkdtempSync(join(tmpdir(), 'settings-'));
  const settings = join(root, '.github', 'settings');

  temporary.push(root);
  mkdirSync(join(root, 'packages', 'limits'), { recursive: true });
  writeFileSync(join(root, 'packages', 'limits', 'package.json'), '{"name":"@octo/limits"}');
  cpSync(join(ROOT, '.github', 'settings'), settings, { recursive: true });
  mkdirSync(join(root, '.github', 'workflows'));
  writeFileSync(join(root, '.github', 'workflows', 'docs.yml'), 'name: docs');

  if (!fill) return root;

  const edit = (file: string, change: (value: never) => void): void => {
    const path = join(settings, file);
    const value = JSON.parse(readFileSync(path, 'utf8')) as never;

    change(value);
    writeFileSync(path, JSON.stringify(value));
  };

  edit('repo.json', (value: { repository: { description: string } }) => {
    value.repository.description = 'Limits.';
  });

  edit('environments.json', (value: { environments: { reviewers: string[] }[] }) => {
    for (const environment of value.environments) environment.reviewers = ['octo'];
  });

  return root;
}

type Answers = Record<string, { status: number; body?: unknown }>;

interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** `gh` that answers from a table, `404` otherwise, and records what it was asked. */
function stub(answers: Answers): { gh: Gh; calls: Call[] } {
  const calls: Call[] = [];

  const gh: Gh = (args, input) => {
    const method = args[3] ?? '';
    const path = (args[4] ?? '').replace(/[?&]per_page=\d+&page=\d+$/u, '');

    calls.push({ method, path, body: input === undefined ? undefined : JSON.parse(input) });

    const answer = answers[`${method} ${path}`] ?? { status: method === 'GET' ? 404 : 200 };
    const body = answer.body === undefined ? '' : JSON.stringify(answer.body);

    return {
      exitCode: answer.status < 300 ? 0 : 1,
      stdout: `HTTP/2.0 ${answer.status} x\r\nContent-Type: application/json\r\n\r\n${body}`,
      stderr: '',
    };
  };

  return { gh, calls };
}

const ok = (body?: unknown): Answers[string] => ({ status: body === undefined ? 204 : 200, body });

const root = fixture();
const wanted = readSettings(root, readPackages(root));

/** GitHub exactly as the files describe it. */
function matching(): Answers {
  const reviewers = [{ type: 'User', reviewer: { id: 7, login: 'Octo' } }];

  return {
    [`GET ${BASE}`]: ok({
      ...wanted.repository,
      permissions: { admin: true },
      security_and_analysis: {
        secret_scanning: { status: 'enabled' },
        secret_scanning_push_protection: { status: 'enabled' },
      },
    }),
    'GET users/octo': ok({ id: 7 }),
    [`GET ${BASE}/dependency-graph/sbom`]: ok({ sbom: {} }),
    [`GET ${BASE}/actions/permissions/workflow`]: ok(wanted.actions),
    [`GET ${BASE}/vulnerability-alerts`]: ok(),
    [`GET ${BASE}/private-vulnerability-reporting`]: ok({ enabled: true }),
    [`GET ${BASE}/actions/variables`]: ok({
      variables: Object.entries(wanted.variables).map(([name, value]) => ({ name, value })),
    }),
    [`GET ${BASE}/labels`]: ok(wanted.labels),
    [`GET ${BASE}/rulesets?includes_parents=false`]: ok([{ id: 1, name: 'main' }]),
    [`GET ${BASE}/rulesets/1`]: ok({ id: 1, ...wanted.ruleset }),
    [`GET ${BASE}/environments`]: ok({ environments: [{ name: 'release' }] }),
    [`GET ${BASE}/environments/release`]: ok({
      protection_rules: [{ type: 'required_reviewers', reviewers }],
      deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    }),
    [`GET ${BASE}/environments/release/deployment-branch-policies`]: ok({
      branch_policies: [{ name: 'main', type: 'branch' }],
    }),
  };
}

/** A repository just made from the template: nothing set up. */
function empty(): Answers {
  return {
    ...matching(),
    [`GET ${BASE}`]: ok({
      description: null,
      has_issues: true,
      has_wiki: true,
      delete_branch_on_merge: false,
      allow_merge_commit: true,
      allow_squash_merge: true,
      allow_rebase_merge: true,
      permissions: { admin: true },
      security_and_analysis: {
        secret_scanning: { status: 'disabled' },
        secret_scanning_push_protection: { status: 'disabled' },
      },
    }),
    [`GET ${BASE}/actions/permissions/workflow`]: ok({
      default_workflow_permissions: 'write',
      can_approve_pull_request_reviews: false,
    }),
    [`GET ${BASE}/vulnerability-alerts`]: { status: 404 },
    [`GET ${BASE}/dependency-graph/sbom`]: { status: 404 },
    [`GET ${BASE}/private-vulnerability-reporting`]: ok({ enabled: false }),
    [`GET ${BASE}/actions/variables`]: ok({ variables: [] }),
    [`GET ${BASE}/labels`]: ok([{ name: 'Bug' }, { name: 'wontfix' }]),
    [`GET ${BASE}/rulesets?includes_parents=false`]: ok([]),
    [`GET ${BASE}/environments`]: ok({ environments: [] }),
  };
}

function run(answers: Answers, argv: string[] = [], typed: string | null = null, at = root) {
  const { gh, calls } = stub(answers);
  const lines: string[] = [];

  const code = main(['--repo', NAME, ...argv], {
    gh,
    log: (line) => lines.push(line),
    ask: () => typed,
    root: at,
  });

  return {
    code,
    text: lines.join('\n'),
    calls,
    writes: calls.filter((call) => call.method !== 'GET'),
  };
}

const paths = (writes: Call[]): string[] => writes.map((w) => `${w.method} ${w.path}`);

describe('setup-repo, reading', () => {
  test('says nothing differs and exits 0 when GitHub matches', () => {
    const result = run(matching());

    expect(result.text).toContain('GitHub matches the settings files');
    expect(result.text).not.toMatch(/^(differs|unknown)/mu);
    expect(result.code).toBe(0);
    expect(result.writes).toEqual([]);
  });

  test('prints every difference, exits 1 and writes nothing', () => {
    const result = run(empty());

    for (const line of [
      'repository: has_wiki is true',
      'security: secret_scanning is off',
      'security: dependabot_alerts is off',
      'actions: default workflow token is write',
      'variables: RELEASES_ENABLED is not set',
      'variables: PAGES_ENABLED is not set',
      'labels: `pkg: limits` is missing',
      'environments: `release` is missing',
      'ruleset: ruleset `main` is missing',
      'left alone: `wontfix`',
    ])
      expect(result.text).toContain(line);

    expect(result.text).not.toContain('`bug` is missing');
    expect(result.writes).toEqual([]);
  });

  // One at a time: an unknown beside it would hide an exit code that is wrong.
  for (const [path, status, line] of [
    ['actions/permissions/workflow', 403, 'workflow permissions: could not be read (HTTP 403)'],
    ['labels', 500, 'labels could not be read (HTTP 500)'],
    ['actions/variables', 403, 'variables could not be read'],
    ['rulesets?includes_parents=false', 403, 'rulesets could not be read'],
    ['rulesets/1', 500, 'rulesets could not be read'],
    ['environments', 403, 'environments could not be read'],
    ['environments/release', 500, '`release` could not be read'],
    ['environments/release/deployment-branch-policies', 403, 'branch list could not be read'],
    ['private-vulnerability-reporting', 403, 'private_vulnerability_reporting: could not be read'],
    ['dependency-graph/sbom', 404, 'dependency_graph: could not be read'],
  ] as const)
    test(`calls ${path} unknown when it is refused, and exits 2`, () => {
      const result = run({ ...matching(), [`GET ${BASE}/${path}`]: { status } });

      expect(result.text).toContain(line);
      expect(result.text).not.toContain('is missing');
      expect(result.code).toBe(2);
    });

  test('does not take a 404 for "off" without admin rights', () => {
    const result = run({
      ...matching(),
      [`GET ${BASE}`]: ok({ ...wanted.repository, permissions: { admin: false } }),
      [`GET ${BASE}/vulnerability-alerts`]: { status: 404 },
    });

    expect(result.text).toContain('dependabot_alerts: could not be read');
    expect(result.text).toContain('secret_scanning: could not be read');
    expect(result.text).not.toContain('is off');
    expect(result.code).toBe(2);
  });

  test('exits 2 when the repository cannot be read, or gh cannot run', () => {
    expect(run({}).code).toBe(2);

    const lines: string[] = [];

    const gh: Gh = () => {
      throw new Error('no gh');
    };

    const code = main(['--repo', NAME], { gh, log: (l) => lines.push(l), ask: () => null, root });

    expect(lines.join('\n')).toContain('gh could not be run');
    expect(code).toBe(2);
  });

  test('skips a value that is still a placeholder, and writes nothing for it', () => {
    const at = fixture(false);
    const placeholder = `${'tpl'}maintainer`;
    const raw = readFileSync(join(at, '.github', 'settings', 'environments.json'), 'utf8');

    // Only before init: after it the files hold the real login.
    if (!raw.includes(placeholder)) return;

    const result = run(empty(), ['--apply'], NAME, at);

    expect(result.text).toContain("description: still the template's placeholder");
    expect(result.text).toContain("`release` reviewer: still the template's placeholder");
    expect(result.text).not.toMatch(/^unknown {2}environments/mu);
    expect(paths(result.writes).join()).not.toContain('environments');
    expect(JSON.stringify(result.writes)).not.toContain(`${'Tpl'}description`);
  });

  test('leaves PAGES_ENABLED alone without a docs workflow', () => {
    const at = fixture();

    rmSync(join(at, '.github', 'workflows', 'docs.yml'));

    expect(run(empty(), [], null, at).text).not.toContain('PAGES_ENABLED');
  });
});

describe('setup-repo --apply', () => {
  for (const typed of [null, '', 'limits', 'octo/other'])
    test(`writes nothing when ${JSON.stringify(typed)} is typed`, () => {
      const result = run(empty(), ['--apply'], typed);

      expect(result.writes).toEqual([]);
      expect(result.code).toBe(2);
    });

  test('writes what is missing, deletes nothing and sets no variable', () => {
    const result = run(empty(), ['--apply'], NAME);
    const env = `${BASE}/environments/release`;

    expect(paths(result.writes)).toEqual([
      `PATCH ${BASE}`,
      `PUT ${BASE}/vulnerability-alerts`,
      `PATCH ${BASE}`,
      `PUT ${BASE}/private-vulnerability-reporting`,
      `PUT ${BASE}/actions/permissions/workflow`,
      ...wanted.labels.filter((l) => l.name !== 'bug').map(() => `POST ${BASE}/labels`),
      `PUT ${env}`,
      `POST ${env}/deployment-branch-policies`,
      `POST ${BASE}/rulesets`,
    ]);

    expect(result.writes.find((w) => w.path === env)?.body).toEqual({
      prevent_self_review: false,
      reviewers: [{ type: 'User', id: 7 }],
      deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    });

    expect(result.writes.at(-2)?.body).toEqual({ name: 'main', type: 'branch' });
  });

  test('stops at the first write GitHub refuses, and exits 2', () => {
    const result = run(
      { ...empty(), [`PUT ${BASE}/vulnerability-alerts`]: { status: 403 } },
      ['--apply'],
      NAME,
    );

    expect(result.writes).toHaveLength(2);
    expect(result.text).toContain('failed  turn on Dependabot alerts');
    expect(result.code).toBe(2);
  });

  test('never removes or loosens what GitHub has beyond the files', () => {
    const ruleset = structuredClone(wanted.ruleset) as Ruleset & { id: number };
    const pull = ruleset.rules.find((rule) => rule.type === 'pull_request');
    const checks = ruleset.rules.find((rule) => rule.type === 'required_status_checks');

    ruleset.id = 1;
    ruleset.bypass_actors = [{ actor_id: 5 }];
    ruleset.rules = [...ruleset.rules, { type: 'required_signatures' }];

    Object.assign(pull?.parameters ?? {}, {
      required_approving_review_count: 2,
      require_code_owner_review: true,
    });

    (checks?.parameters?.['required_status_checks'] as object[]).push({ context: 'extra' });

    const result = run(
      {
        ...matching(),
        [`GET ${BASE}/rulesets/1`]: ok(ruleset),
        [`GET ${BASE}/environments/release`]: ok({
          protection_rules: [
            {
              type: 'required_reviewers',
              reviewers: [{ type: 'User', reviewer: { id: 9, login: 'someone' } }],
            },
          ],
          deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
        }),
        [`GET ${BASE}/environments/release/deployment-branch-policies`]: ok({
          branch_policies: [{ name: 'release/*', type: 'branch' }],
        }),
      },
      ['--apply'],
      NAME,
    );

    expect(result.writes).toEqual([]);

    for (const line of [
      'bypass actors',
      'rule `required_signatures`',
      'required check `extra`',
      'not lowered by --apply',
      'require_code_owner_review is true, the file says false, not turned off',
      '`release` is not reviewed by octo: not added',
      'reviewer someone',
      'also accepts release/*',
      'does not accept main: not added',
    ])
      expect(result.text).toContain(line);

    expect(result.code).toBe(1);
  });

  test('keeps what GitHub has when it tightens a ruleset and an environment', () => {
    const result = run(
      {
        ...matching(),
        [`GET ${BASE}/rulesets/1`]: ok({
          id: 1,
          ...wanted.ruleset,
          enforcement: 'disabled',
          rules: [
            { type: 'required_signatures' },
            {
              type: 'required_status_checks',
              parameters: { required_status_checks: [{ context: 'extra' }] },
            },
          ],
        }),
        [`GET ${BASE}/environments/release`]: ok({
          protection_rules: [
            { type: 'wait_timer', wait_timer: 5 },
            {
              type: 'required_reviewers',
              prevent_self_review: true,
              reviewers: [{ type: 'User', reviewer: { id: 7, login: 'octo' } }],
            },
          ],
          deployment_branch_policy: null,
        }),
      },
      ['--apply'],
      NAME,
    );

    const put = result.writes.find((w) => w.path === `${BASE}/rulesets/1`)?.body as Ruleset;

    expect(put.enforcement).toBe('active');

    expect(put.rules.map((rule) => rule.type).sort()).toEqual([
      'deletion',
      'non_fast_forward',
      'pull_request',
      'required_signatures',
      'required_status_checks',
    ]);

    expect(JSON.stringify(put)).toContain('{"context":"extra"}');
    expect(result.text).toContain('requiring ci ok');

    expect(result.writes.find((w) => w.path.endsWith('/release'))?.body).toEqual({
      wait_timer: 5,
      prevent_self_review: true,
      reviewers: [{ type: 'User', id: 7 }],
      deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    });
  });

  test('does not switch off a ruleset or widen the branches because the file says so', () => {
    const at = fixture();
    const settings = join(at, '.github', 'settings');

    const change = (file: string, from: string, to: string): void => {
      const path = join(settings, file);
      const text = JSON.stringify(JSON.parse(readFileSync(path, 'utf8')));

      expect(text).toContain(from);
      writeFileSync(path, text.replace(from, to));
    };

    change('ruleset.json', '"enforcement":"active"', '"enforcement":"disabled"');
    change('environments.json', '"branches":["main"]', '"branches":["main","next"]');

    const result = run(matching(), ['--apply'], NAME, at);

    expect(result.writes).toEqual([]);
    expect(result.text).toContain('does not accept next: not added');
    expect(result.code).toBe(1);
  });

  test('does not widen a read token, or turn on the wiki or merge commits', () => {
    const at = fixture();
    const path = join(at, '.github', 'settings', 'repo.json');

    const file = JSON.parse(readFileSync(path, 'utf8')) as {
      repository: Record<string, unknown>;
      actions: Record<string, unknown>;
      security: Record<string, unknown>;
    };

    Object.assign(file.repository, { has_wiki: true, allow_merge_commit: true });
    file.actions['default_workflow_permissions'] = 'write';
    file.security['secret_scanning'] = false;
    writeFileSync(path, JSON.stringify(file));

    const result = run(matching(), ['--apply'], NAME, at);

    expect(result.writes).toEqual([]);
    expect(result.text).toContain('not widened by --apply');
    expect(result.text).toContain('has_wiki is false, not turned on');
    expect(result.text).toContain('secret_scanning is on, not turned off');
    expect(result.code).toBe(1);
  });
});

interface Workflow {
  on: Record<string, Record<string, unknown> | null>;
  jobs: Record<
    string,
    { name?: string; strategy?: { matrix?: Record<string, unknown[]> & { include?: object[] } } }
  >;
}

/** The names of the checks every pull request gets: no path or branch filter. */
function checkNames(): string[] {
  const directory = '.github/workflows';

  return readdirSync(join(ROOT, directory)).flatMap((file) => {
    const workflow = Bun.YAML.parse(read(`${directory}/${file}`)) as Workflow;

    if (!('pull_request' in workflow.on)) return [];
    if (Object.keys(workflow.on['pull_request'] ?? {}).length > 0) return [];

    return Object.entries(workflow.jobs).flatMap(([id, job]) => {
      const name = job.name ?? id;
      const matrix = job.strategy?.matrix;

      const rows: object[] =
        matrix?.include ??
        Object.entries(matrix ?? {}).flatMap(([key, values]) =>
          values.map((value) => ({ [key]: value })),
        );

      if (!name.includes('${{')) return [name];

      return rows.map((row) =>
        name.replace(/\$\{\{ matrix\.(\w+) \}\}/gu, (_, key: string) =>
          String((row as Record<string, unknown>)[key]),
        ),
      );
    });
  });
}

describe('.github/settings', () => {
  test('requires only checks that every pull request gets', () => {
    const rule = wanted.ruleset.rules.find((one) => one.type === 'required_status_checks');

    const required = (rule?.parameters?.['required_status_checks'] as { context: string }[]).map(
      (check) => check.context,
    );

    expect(required).toContain('ci ok');
    const produced = checkNames();

    expect(required.filter((context) => !produced.includes(context))).toEqual([]);
  });

  test('lists every label the labeler, the issue forms and Dependabot use', () => {
    const labels = readSettings(ROOT, readPackages(ROOT)).labels.map((label) => label.name);

    const forms = readdirSync(join(ROOT, '.github', 'ISSUE_TEMPLATE')).flatMap((file) => {
      const form = Bun.YAML.parse(read(`.github/ISSUE_TEMPLATE/${file}`)) as { labels?: string[] };

      return form.labels ?? [];
    });

    const dependabot = Bun.YAML.parse(read('.github/dependabot.yml')) as {
      updates: { labels: string[] }[];
    };

    const labeler = Object.keys(Bun.YAML.parse(read('.github/labeler.yml')) as object);

    // The list a person is told to create in RELEASING.md.
    const step = /3\. Create the labels[\s\S]*?\n4\. /u.exec(read('RELEASING.md'))?.[0] ?? '';
    const documented = [...step.matchAll(/`([^`]+)`/gu)].map((match) => match[1] ?? '');

    const used = [
      ...forms,
      ...labeler,
      ...dependabot.updates.flatMap((update) => update.labels),
      ...documented.filter((name) => !name.startsWith('pkg:') && !name.startsWith('.')),
    ];

    expect(documented).toContain('release');

    expect(used.filter((label) => !labels.includes(label))).toEqual([]);
  });
});

describe('npm steps', () => {
  test('are the commands of RELEASING.md, filled in, in its order', () => {
    const [first] = readPackages(ROOT);
    const releasing = read('RELEASING.md');
    const repository = /--repository (\S+) --environment/u.exec(releasing)?.[1] ?? '';

    const commands = npmSteps(repository, first ? [first] : [])
      .filter((line) => line.startsWith('   npm '))
      .map((line) => line.trim().replace(/ {3}#.*$/u, ''));

    const documented = releasing.split('\n').map((line) => line.trim());

    expect(commands).toHaveLength(6);
    expect(commands.filter((command) => !documented.includes(command))).toEqual([]);

    expect(commands.map((command) => releasing.indexOf(command))).toEqual(
      commands.map((command) => releasing.indexOf(command)).sort((a, b) => a - b),
    );
  });

  test('name every package', () => {
    const lines = npmSteps(NAME, [
      { name: '@octo/limits', folder: 'limits' },
      { name: '@octo/limits-redis', folder: 'limits-redis' },
    ]).join('\n');

    expect(lines).toContain('npm trust github @octo/limits-redis --file release.yml');
    expect(lines).toContain('packages/limits-redis/package.json');
  });
});
