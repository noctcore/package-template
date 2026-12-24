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

describe('the release environment check', () => {
  test('passes an environment with a required reviewer, asked with the token', async () => {
    const result = await check({ status: 200, body: { protection_rules: [reviewers] } });

    expect(result.status).toBe(0);

    expect(result.asked).toEqual([
      'https://api.github.com/repos/acme/limits/environments/release Bearer stub',
    ]);
  });

  const refused: readonly (readonly [string, Answer | 'unreachable', string])[] = [
    ['a missing environment', { status: 404 }, 'there is no `release` environment'],
    [
      'no reviewer rule',
      { status: 200, body: { protection_rules: [{ type: 'branch_policy' }] } },
      'has no required reviewer',
    ],
    [
      'a reviewer rule with nobody in it',
      {
        status: 200,
        body: { protection_rules: [{ type: 'required_reviewers', reviewers: [] }] },
      },
      'has no required reviewer',
    ],
    ['no rules at all', { status: 200, body: {} }, 'has no required reviewer'],
    ['a refused read', { status: 403 }, 'GitHub answered 403'],
    ['an API error', { status: 500 }, 'GitHub answered 500'],
    ['an API that cannot be reached', 'unreachable', 'could not be read'],
  ];

  for (const [what, answer, message] of refused)
    test(`fails closed on ${what} and says what to do`, async () => {
      const result = await check(answer);

      expect(result.status).toBe(1);
      expect(result.output).toStartWith('::error::Not publishing:');
      expect(result.output).toContain(message);
      expect(result.output).toContain('Settings, Environments');
    });

  test('fails without a repository to ask about', async () => {
    const result = await check({ status: 200, body: { protection_rules: [reviewers] } }, '');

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
