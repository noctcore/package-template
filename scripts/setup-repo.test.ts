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

const PULLS = `GET ${BASE}/pulls?state=all&sort=updated&direction=desc&per_page=10`;

/** One pull request whose head has these checks, from GitHub Actions. */
function heads(names: readonly string[], app = 15368): Answers {
  return {
    [PULLS]: ok([{ head: { sha: 'abc' } }]),
    [`GET ${BASE}/commits/abc/check-runs`]: ok({
      check_runs: names.map((name) => ({ name, app: { id: app } })),
    }),
    [`GET ${BASE}/commits/abc/status`]: ok({ statuses: [] }),
  };
}

const CHECKS = ['ci ok', 'changeset status', 'codeql · javascript-typescript', 'dependency review'];

/** The live ruleset: the file's, with the empty list GitHub gives an admin. */
const liveRuleset = (): Ruleset & { id: number } => ({
  ...structuredClone(wanted.ruleset),
  id: 1,
  bypass_actors: [],
});

const PUBLIC = { private: false, default_branch: 'main' };

/** GitHub exactly as the files describe it. */
function matching(): Answers {
  const reviewers = [{ type: 'User', reviewer: { id: 7, login: 'Octo' } }];

  return {
    [`GET ${BASE}`]: ok({
      ...PUBLIC,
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
    [`GET ${BASE}/rulesets/1`]: ok(liveRuleset()),
    ...heads(CHECKS),
    [`GET ${BASE}/environments`]: ok({ environments: [{ name: 'release' }] }),
    [`GET ${BASE}/environments/release`]: ok({
      can_admins_bypass: false,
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
      ...PUBLIC,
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
      [`GET ${BASE}`]: ok({ ...PUBLIC, ...wanted.repository, permissions: { admin: false } }),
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

describe('setup-repo, a repository that cannot release', () => {
  const changed = (answers: Answers, more: object): Answers => ({
    ...answers,
    [`GET ${BASE}`]: ok({ ...(answers[`GET ${BASE}`]?.body as object), ...more }),
  });

  for (const [what, more, reason, code] of [
    ['private', { private: true }, 'differs  repository: it is private', 1],
    ['not known to be public', { private: undefined }, 'unknown  repository: private', 2],
  ] as const) {
    test(`says first that it is ${what}, and gives no npm command`, () => {
      const result = run(changed(matching(), more));
      const [, , first] = result.text.split('\n');

      expect(first).toContain(reason);
      expect(result.text).not.toContain('npm publish');
      expect(result.text).not.toContain('npm trust');
      expect(result.code).toBe(code);
    });

    test(`writes nothing with --apply when it is ${what}`, () => {
      const result = run(changed(empty(), more), ['--apply'], NAME);

      expect(result.writes).toEqual([]);
      expect(result.text).toContain('Nothing was written');
      expect(result.code).toBe(2);
    });
  }

  const MAIN = `GET ${BASE}/branches/main`;
  const rename = `gh api -X POST repos/${NAME}/branches/old%2Fone/rename -f new_name=main`;
  const choose = `gh api -X PATCH repos/${NAME} -f default_branch=main`;

  for (const [what, answer, says, not] of [
    ['and there is no main', { status: 404 }, [rename], [choose]],
    ['and there is a main beside it', ok({ name: 'main' }), [choose], [rename]],
    // GitHub sends the old name of a renamed branch on to the new one.
    ['which was main before', ok({ name: 'old/one' }), [rename], [choose]],
    ['and nobody can say whether there is a main', { status: 500 }, [rename, choose], []],
  ] as const)
    test(`writes nothing when the default branch is another one, ${what}`, () => {
      const answers = { ...changed(empty(), { default_branch: 'old/one' }), [MAIN]: answer };
      const result = run(answers, ['--apply'], NAME);

      expect(result.text).toContain('the default branch is "old/one"');

      for (const command of says) expect(result.text).toContain(command);

      for (const command of not) expect(result.text).not.toContain(command);

      expect(result.writes).toEqual([]);
      expect(result.text).toContain('Nothing was written. First make `main` the default branch');
      expect(result.text).not.toContain('npm publish');
      expect(result.code).toBe(2);
    });

  test('writes nothing when GitHub does not name the default branch', () => {
    const result = run(changed(empty(), { default_branch: undefined }), ['--apply'], NAME);

    expect(result.text).toContain('unknown  repository: default_branch');
    expect(result.writes).toEqual([]);
    expect(result.code).toBe(2);
  });

  test('names both when it is private and on another branch', () => {
    const more = { private: true, default_branch: 'master' };
    const result = run(changed(empty(), more), ['--apply'], NAME);

    expect(result.text).toContain(
      'First make the repository public, and make `main` the default branch',
    );

    expect(result.writes).toEqual([]);
  });

  test('exits 1 for another default branch in a repository that matches otherwise', () => {
    expect(run(changed(matching(), { default_branch: 'master' })).code).toBe(1);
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

  test('writes what the list in RELEASING.md says, no more and no less', () => {
    const list: readonly (readonly [string, readonly string[]])[] = [
      ['the description', ['description', 'PUT /topics']],
      ['the wiki and merge commits', ['has_wiki', 'allow_merge_commit']],
      [
        'Dependabot alerts',
        [
          'PUT /vulnerability-alerts',
          'secret_scanning',
          'secret_scanning_push_protection',
          'PUT /private-vulnerability-reporting',
        ],
      ],
      ['a read-only token', ['PUT /actions/permissions/workflow default_workflow_permissions']],
      ['the labels', ['POST /labels']],
      [
        'the `release` environment',
        ['PUT /environments/release', 'POST /environments/release/deployment-branch-policies'],
      ],
      [
        'a rule set for `main`',
        [
          'POST /rulesets deletion',
          'POST /rulesets non_fast_forward',
          'POST /rulesets pull_request',
          'POST /rulesets required_status_checks',
        ],
      ],
    ];

    const at = fixture();
    const file = join(at, '.github', 'settings', 'repo.json');
    const repo = JSON.parse(readFileSync(file, 'utf8')) as { repository: { topics: string[] } };

    repo.repository.topics = ['limits'];
    writeFileSync(file, JSON.stringify(repo));

    const { writes } = run(empty(), ['--apply'], NAME, at);

    const written = writes.flatMap(({ method, path, body }) => {
      const to = `${method} ${path.slice(BASE.length)}`;
      const fields = (body ?? {}) as Record<string, unknown>;

      if (path === BASE)
        return Object.keys((fields['security_and_analysis'] as object | undefined) ?? fields);
      if (to === 'POST /rulesets')
        return (body as Ruleset).rules.map(({ type }) => `${to} ${type}`);

      // The other field of this one is sent back as it was.
      return to.endsWith('/workflow') ? `${to} default_workflow_permissions` : to;
    });

    expect([...new Set(written)].sort()).toEqual(list.flatMap(([, keys]) => keys).sort());

    const step = /`--apply` writes[\s\S]*?(?=^\d+\. )/mu.exec(read('RELEASING.md'))?.[0] ?? '';
    const items = [...step.matchAll(/^ {3}- (.*)$/gmu)].map(([, item = '']) => item);

    expect(items).toHaveLength(list.length);

    for (const [index, [start]] of list.entries()) expect(items[index]).toStartWith(start);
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
    const ruleset = liveRuleset();
    const pull = ruleset.rules.find((rule) => rule.type === 'pull_request');
    const checks = ruleset.rules.find((rule) => rule.type === 'required_status_checks');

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
          can_admins_bypass: true,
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
      'require_code_owner_review is true, the file says false, not loosened',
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
          ...liveRuleset(),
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
          can_admins_bypass: false,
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
      can_admins_bypass: false,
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
    expect(result.text).toContain('does not accept next: not added by --apply');
    expect(result.code).toBe(1);
  });

  test('does not widen a read token, or turn on the wiki or a merge method', () => {
    const at = fixture();
    const path = join(at, '.github', 'settings', 'repo.json');

    const file = JSON.parse(readFileSync(path, 'utf8')) as {
      repository: Record<string, unknown>;
      actions: Record<string, unknown>;
      security: Record<string, unknown>;
    };

    const live = matching()[`GET ${BASE}`]?.body as object;

    Object.assign(file.repository, { has_wiki: true, allow_merge_commit: true });
    file.actions['default_workflow_permissions'] = 'write';
    file.security['secret_scanning'] = false;
    writeFileSync(path, JSON.stringify(file));

    const result = run(
      {
        ...matching(),
        [`GET ${BASE}`]: ok({ ...live, allow_squash_merge: false }),
      },
      ['--apply'],
      NAME,
      at,
    );

    expect(result.writes).toEqual([]);
    expect(result.text).toContain('not widened by --apply');
    expect(result.text).toContain(`gh api -X PATCH repos/${NAME} -F allow_squash_merge=true`);
    expect(result.text).toContain(`gh api -X PATCH repos/${NAME} -F allow_merge_commit=true`);
    expect(result.text).toContain('has_wiki is false, not turned on');
    expect(result.text).toContain('secret_scanning is on, not turned off');
    expect(result.code).toBe(1);
  });
});

describe('setup-repo, what the review found', () => {
  const env = `${BASE}/environments/Release`;

  const reviewed = (login: string, policy: object | null): Answers[string] =>
    ok({
      can_admins_bypass: true,
      protection_rules: [
        { type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { id: 9, login } }] },
      ],
      deployment_branch_policy: policy,
    });

  test('finds an environment whose name differs in case, and keeps its reviewers', () => {
    const answers: Answers = {
      ...matching(),
      [`GET ${BASE}/environments`]: ok({ environments: [{ name: 'Release' }] }),
      [`GET ${env}`]: reviewed('someone', null),
    };

    const result = run(answers, ['--apply'], NAME);

    expect(result.text).not.toContain('`release` is missing');
    expect(result.text).not.toContain('left alone');
    expect(paths(result.writes)).toEqual([`PUT ${env}`, `POST ${env}/deployment-branch-policies`]);
    expect(result.writes[0]?.body).toMatchObject({ reviewers: [{ type: 'User', id: 9 }] });
    expect(result.text).toContain('administrators may bypass the protection');
  });

  test('ignores case in the names of rulesets, checks, variables, topics and labels', () => {
    const at = fixture();
    const repo = join(at, '.github', 'settings', 'repo.json');

    const file = JSON.parse(readFileSync(repo, 'utf8')) as { repository: { topics: string[] } };

    file.repository.topics = ['Limits'];
    writeFileSync(repo, JSON.stringify(file));

    const ruleset = liveRuleset();

    ruleset.name = 'Main';
    ruleset.rules = JSON.parse(JSON.stringify(ruleset.rules).replace('ci ok', 'CI OK')) as never;

    const result = run(
      {
        ...matching(),
        [`GET ${BASE}`]: ok({
          ...(matching()[`GET ${BASE}`]?.body as object),
          topics: ['limits'],
        }),
        [`GET ${BASE}/rulesets?includes_parents=false`]: ok([{ id: 1, name: 'Main' }]),
        [`GET ${BASE}/rulesets/1`]: ok(ruleset),
        [`GET ${BASE}/actions/variables`]: ok({
          variables: Object.entries(wanted.variables).map(([name, value]) => ({
            name: name.toLowerCase(),
            value,
          })),
        }),
        [`GET ${BASE}/labels`]: ok(
          wanted.labels.map((label) => ({ ...label, name: label.name.toUpperCase() })),
        ),
      },
      ['--apply'],
      NAME,
      at,
    );

    expect(result.writes).toEqual([]);
    expect(result.text).not.toMatch(/^(differs|unknown|note)/mu);
    expect(result.code).toBe(0);
  });

  test('prints how to let Actions create pull requests, and never turns it on', () => {
    const result = run(
      {
        ...matching(),
        [`GET ${BASE}/actions/permissions/workflow`]: ok({
          default_workflow_permissions: 'write',
          can_approve_pull_request_reviews: false,
        }),
      },
      ['--apply'],
      NAME,
    );

    expect(result.writes.map((w) => w.body)).toEqual([
      { default_workflow_permissions: 'read', can_approve_pull_request_reviews: false },
    ]);

    expect(result.text).toContain('-F can_approve_pull_request_reviews=true');
    expect(result.text).toContain('Settings, Actions, General, Workflow permissions');
  });

  test('requires only a check a pull request head has had from that app', () => {
    for (const [what, answers] of [
      ['none', heads([])],
      ['another app', heads(CHECKS, 1)],
    ] as const) {
      const result = run({ ...empty(), ...answers }, ['--apply'], NAME);
      const posted = result.writes.find((w) => w.path === `${BASE}/rulesets`)?.body;

      expect([what, JSON.stringify(posted)]).not.toContain('required_status_checks');
      expect(result.text).toContain('required check `ci ok` is not added');
      expect(result.text).toContain('wait for it to go green');
    }

    const some = run({ ...empty(), ...heads(['CI ok']) }, ['--apply'], NAME);
    const posted = JSON.stringify(some.writes.find((w) => w.path === `${BASE}/rulesets`)?.body);

    expect(posted).toContain('"ci ok"');
    expect(posted).not.toContain('dependency review');
  });

  test('neither adds nor pins an unseen check on a ruleset that is there', () => {
    const ruleset = liveRuleset();

    ruleset.rules = [
      {
        type: 'required_status_checks',
        parameters: { required_status_checks: [{ context: 'ci ok' }] },
      },
    ];

    const result = run(
      { ...matching(), ...heads([]), [`GET ${BASE}/rulesets/1`]: ok(ruleset) },
      ['--apply'],
      NAME,
    );

    const put = JSON.stringify(result.writes.find((w) => w.path === `${BASE}/rulesets/1`)?.body);

    expect(put).toContain('[{"context":"ci ok"}]');
    expect(put).not.toContain('integration_id');
  });

  for (const path of ['pulls', 'commits/abc/check-runs'])
    test(`requires nothing when ${path} cannot be read, and exits 2`, () => {
      const refused = path === 'pulls' ? PULLS : `GET ${BASE}/${path}`;
      const result = run({ ...empty(), [refused]: { status: 403 } }, ['--apply'], NAME);
      const posted = result.writes.find((w) => w.path === `${BASE}/rulesets`)?.body;

      expect(JSON.stringify(posted)).not.toContain('required_status_checks');
      expect(result.text).toContain('the pull request heads could not be read (HTTP 403)');
    });

  test('notes a label of another colour or description, and writes nothing for it', () => {
    const labels = wanted.labels.map((label) =>
      label.name === 'bug' ? { ...label, color: '000000', description: 'Other' } : label,
    );

    const result = run({ ...matching(), [`GET ${BASE}/labels`]: ok(labels) }, ['--apply'], NAME);

    expect(result.text).toContain('`bug` has another colour and description, left as it is');
    expect(result.writes).toEqual([]);
    expect(result.code).toBe(0);
  });

  test('calls a ruleset without its bypass list unknown, and does not write it', () => {
    const ruleset: Ruleset = { ...liveRuleset(), enforcement: 'disabled' };

    delete ruleset.bypass_actors;

    const result = run(
      { ...matching(), [`GET ${BASE}/rulesets/1`]: ok(ruleset) },
      ['--apply'],
      NAME,
    );

    expect(result.text).toContain('bypass actors could not be read');
    expect(result.writes).toEqual([]);
    expect(result.code).toBe(2);
  });

  test('turns do_not_enforce_on_create off again', () => {
    const ruleset = liveRuleset();
    const checks = ruleset.rules.find((rule) => rule.type === 'required_status_checks');

    Object.assign(checks?.parameters ?? {}, { do_not_enforce_on_create: true });

    const result = run(
      { ...matching(), [`GET ${BASE}/rulesets/1`]: ok(ruleset) },
      ['--apply'],
      NAME,
    );

    expect(result.text).toContain('do_not_enforce_on_create is true, the file says false');
    expect(JSON.stringify(result.writes[0]?.body)).toContain('"do_not_enforce_on_create":false');
    expect(result.code).toBe(1);
  });

  for (const [file, from, to] of [
    ['repo.json', '"has_wiki"', '"has_wikis"'],
    ['repo.json', '"RELEASES_ENABLED"', '"RELEASE_ENABLED"'],
    ['repo.json', '"default_workflow_permissions"', '"default_workflow_permission"'],
    ['ruleset.json', '"enforcement"', '"enforcment"'],
    ['ruleset.json', '"require_code_owner_review"', '"require_codeowner_review"'],
    ['ruleset.json', '"non_fast_forward"', '"non_fast_forwards"'],
    ['ruleset.json', '"integration_id"', '"integration"'],
    ['labels.json', '"color"', '"colour"'],
    ['environments.json', '"reviewers"', '"reviewer"'],
  ] as const)
    test(`refuses ${to} in ${file}`, () => {
      const at = fixture();
      const path = join(at, '.github', 'settings', file);
      const text = readFileSync(path, 'utf8');

      expect(text).toContain(from);
      writeFileSync(path, text.replace(from, to));

      const result = run(matching(), [], null, at);

      expect(result.text).toContain(`the settings files cannot be used`);
      expect(result.text).toContain(to.replaceAll('"', ''));
      expect(result.calls).toEqual([]);
      expect(result.code).toBe(2);
    });

  test('calls a reviewer it cannot look up unknown, also beside one it can', () => {
    const at = fixture();
    const path = join(at, '.github', 'settings', 'environments.json');

    writeFileSync(path, readFileSync(path, 'utf8').replace('["octo"]', '["octo","nobody"]'));

    for (const answers of [empty(), matching()]) {
      const result = run(answers, [], null, at);

      expect(result.text).toContain('the reviewer nobody could not be looked up');
      expect(result.code).toBe(2);
    }
  });

  test('leaves a "protected branches" limit for a person', () => {
    const result = run(
      {
        ...matching(),
        [`GET ${BASE}/environments/release`]: reviewed('octo', {
          protected_branches: true,
          custom_branch_policies: false,
        }),
      },
      ['--apply'],
      NAME,
    );

    expect(result.text).toContain('accepts every protected branch');
    expect(result.writes).toEqual([]);
  });

  test('does not add a branch to a limit that has none', () => {
    const result = run(
      {
        ...matching(),
        [`GET ${BASE}/environments/release/deployment-branch-policies`]: ok({
          branch_policies: [],
        }),
      },
      ['--apply'],
      NAME,
    );

    expect(result.text).toContain('Add it by hand');
    expect(result.writes).toEqual([]);
  });

  test('keeps the last merge method on', () => {
    const result = run(
      {
        ...matching(),
        [`GET ${BASE}`]: ok({
          ...(matching()[`GET ${BASE}`]?.body as object),
          allow_merge_commit: true,
          allow_squash_merge: false,
          allow_rebase_merge: false,
        }),
      },
      ['--apply'],
      NAME,
    );

    expect(result.writes).toEqual([]);
    expect(result.text).toContain('allow_merge_commit stays on');
  });

  test('writes nothing without --apply, whatever is typed', () => {
    const result = run(empty(), [], NAME);

    expect(result.writes).toEqual([]);
    expect(result.code).not.toBe(0);
  });

  for (const repo of ['../..', './x', 'x/..', 'x/.'])
    test(`refuses --repo ${repo} before asking GitHub anything`, () => {
      const { gh, calls } = stub(matching());
      const code = main(['--repo', repo], { gh, log: () => {}, ask: () => null, root });

      expect(code).toBe(2);
      expect(calls).toEqual([]);
    });
});

describe('setup-repo, what a PUT must not lose', () => {
  const RELEASE = `GET ${BASE}/environments/release`;
  const RULESET = `GET ${BASE}/rulesets/1`;

  const environment = (more: object = {}): Answers[string] =>
    ok({
      can_admins_bypass: false,
      protection_rules: [],
      deployment_branch_policy: null,
      ...more,
    });

  /** An environment and a ruleset that both need a PUT. */
  const unfinished = (): Answers => ({
    ...matching(),
    [RELEASE]: environment(),
    [RULESET]: ok({ ...liveRuleset(), enforcement: 'disabled' }),
  });

  const PUTS = [`PUT ${BASE}/environments/release`, `PUT ${BASE}/rulesets/1`];

  test('repeats can_admins_bypass, and does not write without it', () => {
    const kept = run(unfinished(), ['--apply'], NAME);

    expect(kept.writes[0]?.body).toMatchObject({ can_admins_bypass: false });
    expect(kept.text).not.toContain('administrators may bypass');

    for (const unknown of [undefined, null]) {
      const missing = run(
        { ...unfinished(), [RELEASE]: environment({ can_admins_bypass: unknown }) },
        ['--apply'],
        NAME,
      );

      expect(missing.text).toContain('no value for can_admins_bypass');
      expect(paths(missing.writes)).toEqual([PUTS[1] ?? '']);
      expect(missing.code).toBe(2);
    }
  });

  for (const [what, more] of [
    ['mystery', { mystery: true }],
    ['a_new_rule', { protection_rules: [{ type: 'a_new_rule' }] }],
    ['new_in_the_rule', { protection_rules: [{ type: 'wait_timer', new_in_the_rule: 1 }] }],
    [
      'new_in_the_reviewer',
      {
        protection_rules: [
          {
            type: 'required_reviewers',
            reviewers: [
              { type: 'User', reviewer: { id: 9, login: 'octo' }, new_in_the_reviewer: 1 },
            ],
          },
        ],
      },
    ],
    [
      'new_in_the_policy',
      {
        deployment_branch_policy: {
          protected_branches: true,
          custom_branch_policies: false,
          new_in_the_policy: 1,
        },
      },
    ],
  ] as const)
    test(`does not write an environment with ${what}, which it cannot repeat`, () => {
      const result = run({ ...unfinished(), [RELEASE]: environment(more) }, ['--apply'], NAME);

      expect(result.text).toContain(`GitHub returns ${what}`);
      expect(paths(result.writes)).toEqual([PUTS[1] ?? '']);
      expect(result.code).toBe(2);
    });

  test('does not write a ruleset with a field it cannot repeat', () => {
    const ruleset = { ...liveRuleset(), enforcement: 'disabled', mystery: true };
    const result = run({ ...matching(), [RULESET]: ok(ruleset) }, ['--apply'], NAME);

    expect(result.text).toContain('GitHub returns mystery');
    expect(result.writes).toEqual([]);
    expect(result.code).toBe(2);
  });

  test('repeats what it does not know inside a ruleset and the workflow permissions', () => {
    const ruleset = liveRuleset() as unknown as Record<string, unknown>;
    const rules = liveRuleset().rules.map((rule) => ({ ...rule, new_in_the_rule: rule.type }));
    const { conditions } = liveRuleset();

    const result = run(
      {
        ...matching(),
        [RULESET]: ok({
          ...ruleset,
          enforcement: 'disabled',
          rules,
          conditions: {
            new_condition: 1,
            ref_name: { ...conditions.ref_name, new_in_ref_name: 2 },
          },
        }),
        [`GET ${BASE}/actions/permissions/workflow`]: ok({
          default_workflow_permissions: 'write',
          can_approve_pull_request_reviews: true,
          new_permission: 'x',
        }),
      },
      ['--apply'],
      NAME,
    );

    const sent = JSON.stringify(result.writes.map((write) => write.body));

    expect(sent).toContain('"new_permission":"x"');
    expect(sent).toContain('"new_condition":1');
    expect(sent).toContain('"new_in_ref_name":2');

    for (const type of ['pull_request', 'required_status_checks', 'deletion'])
      expect(sent).toContain(`"new_in_the_rule":"${type}"`);
  });

  /** Changes what GitHub answers when `when` first says so. */
  function during(
    answers: Answers,
    change: Answers,
    when: 'the question' | 'the first write',
  ): { code: number; text: string; writes: string[] } {
    const { gh, calls } = stub(answers);
    const lines: string[] = [];
    const apply = (): void => void Object.assign(answers, change);

    const code = main(['--repo', NAME, '--apply'], {
      gh: (args, input) => {
        const answer = gh(args, input);

        if (when === 'the first write' && args[3] !== 'GET') apply();

        return answer;
      },
      log: (line) => lines.push(line),
      ask: () => {
        if (when === 'the question') apply();

        return NAME;
      },
      root,
    });

    return {
      code,
      text: lines.join('\n'),
      writes: paths(calls.filter((call) => call.method !== 'GET')),
    };
  }

  const reviewers = [{ type: 'User', reviewer: { id: 9, login: 'octo' } }];
  const added = liveRuleset();

  added.enforcement = 'disabled';
  added.rules.push({ type: 'required_signatures' });

  for (const [what, change] of [
    [
      'a branch limit',
      {
        [RELEASE]: environment({
          deployment_branch_policy: { protected_branches: true, custom_branch_policies: false },
        }),
      },
    ],
    [
      'reviewers',
      {
        [RELEASE]: environment({ protection_rules: [{ type: 'required_reviewers', reviewers }] }),
      },
    ],
    ['a rule or a required check', { [RULESET]: ok(added) }],
  ] as const) {
    test(`writes nothing when ${what} appears while it waits for the name`, () => {
      const result = during(unfinished(), change, 'the question');

      expect(result.writes).toEqual([]);
      expect(result.text).toContain('Nothing was written');
      expect(result.code).toBe(2);
    });

    test(`does not overwrite ${what} that appears between two writes`, () => {
      const answers = {
        ...unfinished(),
        [`GET ${BASE}/private-vulnerability-reporting`]: ok({ enabled: false }),
      };

      const result = during(answers, change, 'the first write');
      const object = what === 'a rule or a required check' ? PUTS[1] : PUTS[0];

      expect(result.writes).not.toContain(object);
      expect(result.text).toContain('GitHub changed since the plan was made');
      expect(result.code).toBe(2);
    });
  }

  for (const key of ['delete_branch_on_merge', 'has_issues'])
    test(`leaves ${key} for a person`, () => {
      const live = matching()[`GET ${BASE}`]?.body as object;

      const result = run(
        { ...matching(), [`GET ${BASE}`]: ok({ ...live, [key]: false }) },
        ['--apply'],
        NAME,
      );

      expect(result.text).toContain(`gh api -X PATCH repos/${NAME} -F ${key}=true`);
      expect(result.writes).toEqual([]);
    });

  for (const [what, answers] of [
    ['a new', empty()],
    ['an existing', unfinished()],
  ] as const)
    test(`holds ${what} ruleset back when only merge commits are on`, () => {
      const live = matching()[`GET ${BASE}`]?.body as object;

      const result = run(
        {
          ...answers,
          [`GET ${BASE}`]: ok({
            ...live,
            allow_merge_commit: true,
            allow_squash_merge: false,
            allow_rebase_merge: false,
          }),
        },
        ['--apply'],
        NAME,
      );

      expect(result.text).toContain('the ruleset is not written');
      expect(paths(result.writes).join()).not.toContain('rulesets');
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

  test('lists every label in use, and RELEASING.md lists the same ones', () => {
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
    const step =
      /^\d+\. Create the labels[\s\S]*?(?=^\d+\. )/mu.exec(read('RELEASING.md'))?.[0] ?? '';

    // There is one `pkg:` label per package, and the step names one as an example.
    const fixed = (name: string) => !name.startsWith('pkg:') && !name.startsWith('.');
    const documented = [...step.matchAll(/`([^`]+)`/gu)].map((match) => match[1] ?? '');

    const used = [...forms, ...labeler, ...dependabot.updates.flatMap((update) => update.labels)];

    expect(documented).toContain('release');

    expect(used.filter((label) => !labels.includes(label))).toEqual([]);
    expect(documented.filter(fixed).sort()).toEqual(labels.filter(fixed).sort());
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

    const steps = npmSteps(repository, first ? [first] : []).join('\n');

    // The publish job only starts once the Version Packages pull request is in.
    expect(steps).toMatch(/release\.yml[\s\S]*then merge it[\s\S]*npm trust github/u);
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
