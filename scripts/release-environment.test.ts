import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'bun:test';

import { checkReleaseEnvironment, type Fetch } from './release-environment.js';

const reviewers = { type: 'required_reviewers', reviewers: [{ type: 'User' }] };

interface Answer {
  status: number;
  body?: unknown;
}

/** Runs the check against an API that gives `answer`, or cannot be reached. */
async function check(
  answer: Answer | 'unreachable',
  repository = 'acme/limits',
): Promise<{ status: number; output: string; asked: string[] }> {
  const asked: string[] = [];
  const lines: string[] = [];

  const send: Fetch = (url, init) => {
    asked.push(`${url} ${new Headers(init.headers).get('authorization')}`);

    return answer === 'unreachable'
      ? Promise.reject(new Error('connect refused'))
      : Promise.resolve(Response.json(answer.body ?? {}, { status: answer.status }));
  };

  const status = await checkReleaseEnvironment(
    { GITHUB_REPOSITORY: repository, GH_TOKEN: 'stub' },
    send,
    (line) => lines.push(line),
  );

  return { status, output: lines.join('\n'), asked };
}

const gated = { protection_rules: [reviewers], deployment_branch_policy: { any: true } };

describe('the release environment check', () => {
  test('passes a reviewed environment with a branch limit, asked with the token', async () => {
    const result = await check({ status: 200, body: gated });

    expect(result.status).toBe(0);

    expect(result.asked).toEqual([
      'https://api.github.com/repos/acme/limits/environments/release Bearer stub',
    ]);
  });

  const create = 'create `release` with a required reviewer';
  const permission = 'has `actions: read`';
  const retry = 'Re-run this run';
  const isPrivate = 'If the repository is private';

  const refused: readonly (readonly [string, Answer | 'unreachable', string, string])[] = [
    ['a missing environment', { status: 404 }, 'there is no `release` environment', create],
    [
      'no reviewer rule',
      { status: 200, body: { ...gated, protection_rules: [{ type: 'branch_policy' }] } },
      'has no required reviewer',
      create,
    ],
    [
      'a reviewer rule with nobody in it',
      {
        status: 200,
        body: { ...gated, protection_rules: [{ type: 'required_reviewers', reviewers: [] }] },
      },
      'has no required reviewer',
      create,
    ],
    ['no rules at all', { status: 200, body: {} }, 'has no required reviewer', create],
    [
      'an environment every branch may use',
      { status: 200, body: { ...gated, deployment_branch_policy: null } },
      'accepts every branch',
      'selected ones and add main',
    ],
    ['a token that is not accepted', { status: 401 }, 'GitHub answered 401', permission],
    ['a refused read', { status: 403 }, 'GitHub answered 403', permission],
    ['an API error', { status: 500 }, 'GitHub answered 500', retry],
    ['an unavailable API', { status: 503 }, 'GitHub answered 503', retry],
    ['an API that cannot be reached', 'unreachable', 'could not be read', retry],
  ];

  for (const [what, answer, message, advice] of refused)
    test(`fails closed on ${what} and says what to do about it`, async () => {
      const result = await check(answer);

      expect(result.status).toBe(1);
      expect(result.output).toStartWith('::error::Not publishing:');
      expect(result.output).toContain(message);
      expect(result.output).toContain(advice);

      // Required reviewers are what a private repository lacks.
      expect(result.output.includes(isPrivate)).toBe(advice === create);

      for (const other of [create, permission, retry].filter((text) => text !== advice))
        expect(result.output).not.toContain(other);
    });

  test('says a missing permission is fixed on main, not by a re-run', async () => {
    const result = await check({ status: 403 });

    expect(result.output).toContain('add it on main');
    expect(result.output).toContain('a re-run uses the old workflow file');
  });

  test('fails without a repository to ask about', async () => {
    const result = await check({ status: 200, body: gated }, '');

    expect(result.status).toBe(1);
    expect(result.asked).toEqual([]);
  });

  // With no repository nothing is asked, so this runs offline.
  test('the file run by the workflow exits non-zero', () => {
    const script = fileURLToPath(new URL('./release-environment.ts', import.meta.url));

    const result = Bun.spawnSync([process.execPath, script], {
      env: { ...process.env, GITHUB_REPOSITORY: '' },
      stderr: 'ignore',
    });

    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toStartWith('::error::Not publishing:');
  });
});
