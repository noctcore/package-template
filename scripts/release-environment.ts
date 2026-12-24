/**
 * Fails the plan job unless the `release` environment exists and has a required
 * reviewer. The publish job names that environment, and GitHub creates a missing
 * one with no protection, so without this a release could publish unapproved.
 *
 * It reads `GET /repos/{owner}/{repo}/environments/release`, which needs the
 * `actions: read` permission on a private repository. Anything but a clear yes
 * fails: a missing environment, no reviewer, or an API error.
 *
 *   GITHUB_REPOSITORY=owner/repo GH_TOKEN=... bun scripts/release-environment.ts
 */

const TIMEOUT_MS = 30_000;

interface Environment {
  protection_rules?: { type?: string; reviewers?: unknown[] }[];
}

/** What is wrong with the API's answer, or undefined when publishing is gated. */
export function environmentProblem(status: number, body: unknown): string | undefined {
  if (status === 404) return 'there is no `release` environment';
  if (status !== 200) return `GitHub answered ${status} when asked for the environment`;

  const rules = (body as Environment | null)?.protection_rules ?? [];

  const reviewed = rules.some(
    (rule) => rule.type === 'required_reviewers' && (rule.reviewers?.length ?? 0) > 0,
  );

  return reviewed ? undefined : 'the `release` environment has no required reviewer';
}

/** The part of `fetch` this needs, so a test can answer for GitHub. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

async function askGitHub(
  repository: string,
  token: string | undefined,
  send: Fetch,
): Promise<string | undefined> {
  try {
    const response = await send(`https://api.github.com/repos/${repository}/environments/release`, {
      headers: {
        accept: 'application/vnd.github+json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    const body: unknown = response.ok ? await response.json() : undefined;

    return environmentProblem(response.status, body);
  } catch (error) {
    return `the environment could not be read: ${String(error).replace(/\s+/gu, ' ')}`;
  }
}

/** Checks the repository `env` names, and returns the exit code of the step. */
export async function checkReleaseEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  send: Fetch = fetch,
  log: (line: string) => void = console.log,
): Promise<number> {
  const repository = env['GITHUB_REPOSITORY'];

  const problem = repository
    ? await askGitHub(repository, env['GH_TOKEN'], send)
    : 'GITHUB_REPOSITORY is not set';

  if (problem === undefined) {
    log('the release environment has a required reviewer');

    return 0;
  }

  log(
    `::error::Not publishing: ${problem}. Under Settings, Environments, create \`release\` with ` +
      'a required reviewer and deployment branches limited to main, then re-run this run ' +
      '(see RELEASING.md).',
  );

  return 1;
}

if (import.meta.main) process.exitCode = await checkReleaseEnvironment(process.env);
