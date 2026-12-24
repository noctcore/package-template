/**
 * Fails the plan job unless the `release` environment exists, has a required
 * reviewer and does not accept every branch. The publish job names that
 * environment, and GitHub creates a missing one with no protection, so without
 * this a release could publish unapproved. Which branches or tags the
 * environment's policy names is not checked.
 *
 * It reads `GET /repos/{owner}/{repo}/environments/release`, which needs the
 * `actions: read` permission on a private repository. Anything but a clear yes
 * fails: a missing environment, no reviewer, no branch limit, or an API error.
 *
 *   GITHUB_REPOSITORY=owner/repo GH_TOKEN=... bun scripts/release-environment.ts
 */

const TIMEOUT_MS = 30_000;

interface Environment {
  protection_rules?: { type?: string; reviewers?: unknown[] }[];
  deployment_branch_policy?: object | null;
}

export interface Problem {
  /** What is wrong. */
  problem: string;
  /** What the person reading the log should do about it. */
  advice: string;
}

const THEN = 'then re-run this run (see RELEASING.md)';

const CREATE =
  'Under Settings, Environments, create `release` with a required reviewer and deployment ' +
  `branches limited to main, ${THEN}. If the repository is private, that is the likely cause: ` +
  'GitHub Free, Pro and Team have required reviewers only in a public repository, so make it ' +
  'public first.';

// A re-run uses the workflow file of its own commit, so it never sees a fix.
const PERMISSION =
  'Check that the plan job has `actions: read`. If it is missing, add it on main and start the ' +
  '`release` workflow by hand from main: a re-run uses the old workflow file. If it is there, ' +
  `${THEN}.`;

const RETRY = 'Re-run this run. If it keeps failing, see https://www.githubstatus.com.';

/** What is wrong with the API's answer, or undefined when publishing is gated. */
export function environmentProblem(status: number, body: unknown): Problem | undefined {
  if (status === 404) return { problem: 'there is no `release` environment', advice: CREATE };

  if (status !== 200)
    return {
      problem: `GitHub answered ${status} when asked for the environment`,
      advice: status === 401 || status === 403 ? PERMISSION : RETRY,
    };

  const environment = (body ?? {}) as Environment;

  const reviewed = (environment.protection_rules ?? []).some(
    (rule) => rule.type === 'required_reviewers' && (rule.reviewers?.length ?? 0) > 0,
  );

  if (!reviewed)
    return { problem: 'the `release` environment has no required reviewer', advice: CREATE };
  if (!environment.deployment_branch_policy)
    return {
      problem: 'the `release` environment accepts every branch',
      advice:
        'Under Settings, Environments, `release`, set deployment branches and tags to selected ' +
        `ones and add main, ${THEN}.`,
    };

  return undefined;
}

/** The part of `fetch` this needs, so a test can answer for GitHub. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

async function askGitHub(
  repository: string,
  token: string | undefined,
  send: Fetch,
): Promise<Problem | undefined> {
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
    const reason = String(error).replace(/\s+/gu, ' ');

    return { problem: `the environment could not be read: ${reason}`, advice: RETRY };
  }
}

/** Checks the repository `env` names, and returns the exit code of the step. */
export async function checkReleaseEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  send: Fetch = fetch,
  log: (line: string) => void = console.log,
): Promise<number> {
  const repository = env['GITHUB_REPOSITORY'];

  const found = repository
    ? await askGitHub(repository, env['GH_TOKEN'], send)
    : { problem: 'GITHUB_REPOSITORY is not set', advice: 'Run this from the release workflow.' };

  if (found === undefined) {
    log('the release environment has a required reviewer and a branch limit');

    return 0;
  }

  log(`::error::Not publishing: ${found.problem}. ${found.advice}`);

  return 1;
}

if (import.meta.main) process.exitCode = await checkReleaseEnvironment(process.env);
