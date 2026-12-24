/** What the case runner and the planted failures share: a folder of their own, and commands in it. */
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATE = fileURLToPath(new URL('../../', import.meta.url));
const MS_PER_MINUTE = 60_000;

export type Variables = Readonly<Record<string, string>>;

export interface Result {
  readonly status: number | null;
  readonly output: string;
}

// The settings of the person and of the system must not matter: hooks, signing, ignore files, and
// the name of the first branch, which is `master` for a git that nobody set up.
const GIT_SETTINGS: Variables = {
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: join(tmpdir(), 'no-such-git-config'),
  GIT_AUTHOR_NAME: 'generate',
  GIT_AUTHOR_EMAIL: 'generate@example.com',
  GIT_COMMITTER_NAME: 'generate',
  GIT_COMMITTER_EMAIL: 'generate@example.com',
};

const withSettings = (variables: Variables) => ({
  ...process.env,
  ...GIT_SETTINGS,
  ...variables,
});

/** Runs a command and prints what it prints. Throws unless it succeeds. */
export function run(
  cwd: string,
  command: string,
  args: readonly string[],
  variables: Variables = {},
): void {
  console.log(`$ ${command} ${args.join(' ')}`);

  const { status, error } = spawnSync(command, args, {
    cwd,
    env: withSettings(variables),
    stdio: ['ignore', 'inherit', 'inherit'],
  });

  if (status !== 0)
    throw new Error(`${command} ${args.join(' ')} failed: ${error?.message ?? `exit ${status}`}`);
}

/** Runs a command and returns what it printed, whether it succeeded or not. */
export function capture(cwd: string, command: string, args: readonly string[]): Result {
  const { status, stdout, stderr } = spawnSync(command, args, {
    cwd,
    env: withSettings({}),
    encoding: 'utf8',
  });

  return { status, output: `${stdout}${stderr}` };
}

/** Runs the bun that runs this script. */
export const bun = (cwd: string, args: readonly string[], variables?: Variables) =>
  run(cwd, process.execPath, args, variables);

export const git = (cwd: string, ...args: string[]) => run(cwd, 'git', args);

export function commitAll(root: string, message: string): void {
  git(root, 'add', '--all');
  git(root, 'commit', '--quiet', '--message', message);
}

/** Fails when a file that git knows or would add is not as it was committed. */
export function assertCommitted(root: string, after: string): void {
  const { status, output } = capture(root, 'git', ['status', '--porcelain']);

  if (status === 0 && output === '') return;

  git(root, '--no-pager', 'diff');
  throw new Error(`the tree is not clean after ${after}:\n${output}`);
}

/**
 * A folder outside the checkout, so nothing of the template is found by accident. It is
 * removed at the end. The full path: on Windows the temporary folder can have a short
 * name (RUNNER~1), and Bun started there writes wrong workspace paths into bun.lock.
 */
async function inFolder(work: (folder: string) => Promise<void>): Promise<void> {
  const base = process.env['RUNNER_TEMP'] ?? tmpdir();
  const folder = realpathSync.native(mkdtempSync(join(base, 'generate-')));

  try {
    await work(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  }
}

/**
 * The template as a repository of its own with one commit, the way `bun create` makes it,
 * on the branch the README leads to. It comes from the git index, so on a machine it is
 * what is staged.
 */
export function exportTemplate(root: string): void {
  mkdirSync(root);
  git(TEMPLATE, 'checkout-index', '--all', `--prefix=${root.replaceAll('\\', '/')}/`);
  git(root, 'init', '--quiet');
  commitAll(root, 'chore(repo): start from the template');

  for (const args of gitCommandsOfTheStart()) git(root, ...args);
}

/** What the README tells a person to run in git between `bun create` and init. */
function gitCommandsOfTheStart(): readonly (readonly string[])[] {
  const readme = readFileSync(join(TEMPLATE, 'README.md'), 'utf8').replaceAll('\r\n', '\n');
  const block = /^bun create [^`]*?^bun run init$/mu.exec(readme)?.[0];

  if (block === undefined) throw new Error('README.md does not start with bun create and init');

  return block
    .split('\n')
    .filter((line) => line.startsWith('git '))
    .map((line) => line.split(' ').slice(1));
}

export type Step = (title: string, work: () => Promise<void> | void) => Promise<void>;

/** Times each step, folds its log on GitHub, and writes the times to the summary of the job. */
function stopwatch(name: string) {
  const done: { readonly title: string; readonly ms: number }[] = [];
  const onGitHub = process.env['GITHUB_ACTIONS'] === 'true';

  return {
    step: (async (title, work) => {
      const start = performance.now();

      console.log(onGitHub ? `::group::${title}` : `\n== ${title}`);

      try {
        await work();
      } finally {
        done.push({ title, ms: performance.now() - start });

        if (onGitHub) console.log('::endgroup::');
      }
    }) satisfies Step,

    report: () => {
      const total = done.reduce((sum, { ms }) => sum + ms, 0);

      const rows = [...done, { title: 'all', ms: total }].map(
        ({ title, ms }) => `| ${title} | ${(ms / MS_PER_MINUTE).toFixed(1)} |`,
      );

      const table = `### ${name}\n\n| Step | Minutes |\n|---|---|\n${rows.join('\n')}\n`;
      const summary = process.env['GITHUB_STEP_SUMMARY'];

      console.log(`\n${table}`);

      if (summary) appendFileSync(summary, table);
    },
  };
}

/** Runs a script of this folder: its steps in a folder of their own, the times, the exit code. */
export async function main(
  name: string,
  work: (folder: string, step: Step) => Promise<void>,
): Promise<void> {
  const { step, report } = stopwatch(name);

  try {
    await inFolder((folder) => work(folder, step));
  } catch (error) {
    const prefix = process.env['GITHUB_ACTIONS'] === 'true' ? '::error::' : '';

    console.error(`\n${prefix}${name}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  } finally {
    report();
  }
}
