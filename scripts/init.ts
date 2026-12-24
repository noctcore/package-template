/**
 * Turns the template into your package: asks for the names, the services and
 * the docs site, renames everything, removes what you do not need, proves that
 * nothing of the template is left, and then deletes itself.
 *
 *   bun run init                asks
 *   bun run init --dry-run ...  prints the plan and writes nothing
 *   bun run init --scope acme --name rate-limit ...
 *
 * Without a terminal every flag is needed; a missing one is named. It uses
 * nothing but Bun and Node, so it runs before the first `bun install`.
 * docs/ARCHITECTURE.md describes what it does to the files.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { collectAnswers, QUESTIONS, type Answers, type Prompt } from './init/answers.js';
import { currentYear } from './init/clock.js';
import { inBatches, quoted, takeSignals } from './init/commands.js';
import { parseObject, printJson, removeAt } from './init/json.js';
import { isListed, OWN_FILES } from './init/manifest.js';
import { compareTrees, planTree } from './init/plan.js';
import { leftovers } from './init/scan.js';
import {
  applyChanges,
  branches,
  hiddenFromStatus,
  ignoredFiles,
  readTree,
  removeFiles,
  uncommitted,
  type Changes,
  type ReadonlyTree,
} from './init/tree.js';

// Without the slash at the end, which would escape the closing quote below on Windows.
const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/u, '');
const RECORD = '.noctcore/template.json';
/** There from the first write to the last, so a run that did not finish is recognised. */
const STARTED = '.noctcore/init-started';
/** Raised when a generated repository would need to do something to follow the template. */
const TEMPLATE_VERSION = 1;

const REBUILD: readonly (readonly string[])[] = [
  ['install'],
  // An install that drops nothing does not save, which leaves the new names unsorted.
  ['install', '--lockfile-only'],
  ['run', 'release-notes', 'changelog'],
  ['run', 'build'],
  ['run', 'api:update'],
];

// Not `bun run format`: Prettier reads .gitignore only, and would rewrite a file that a person
// keeps out of git with .git/info/exclude or a global ignore file.
const FORMAT = ['x', 'prettier', '--write', '--ignore-unknown', '--log-level', 'warn'];

// With the folder in it: both commands stop at the folder they are started in.
const GIT = `git -C ${quoted(ROOT)}`;

// `--staged` too, or a run that was staged with `git add` stays in the index.
const UNDO = `To undo everything, with every other change made since init started:
  ${GIT} restore --staged --worktree .
  ${GIT} clean -fd
  bun install`;

function readFlags() {
  const { values } = parseArgs({
    options: {
      ...Object.fromEntries(QUESTIONS.map(({ flag }) => [flag, { type: 'string' as const }])),
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });

  const { 'dry-run': dryRun, help, ...flags } = values;

  return {
    dryRun: dryRun === true,
    help: help === true,
    flags: flags as Readonly<Record<string, string | undefined>>,
  };
}

function printHelp(): void {
  console.log('bun run init [--dry-run] [flags]\n\nAsks for every flag that is not given:\n');

  for (const { flag, text } of QUESTIONS) console.log(`  --${flag.padEnd(12)} ${text}`);
}

/**
 * Every workflow, the rule set and the `release` environment name `main`, and a git without
 * settings makes `master`. It refuses and renames nothing: which branch to use is up to the person.
 */
function assertOnMain(): void {
  const { current, main } = branches(ROOT);

  if (current === 'main') return;

  const command = main ? 'switch main' : current ? 'branch -m main' : 'switch -c main';

  throw new Error(
    `${current ? `this is the branch ${quoted(current)}` : 'no branch is checked out'}, and the ` +
      `workflows run only for main. Run this, then start again:\n  ${GIT} ${command}`,
  );
}

/** Refuses a second run, and a tree in which a person could lose work. */
function assertFreshTemplate(): void {
  if (existsSync(join(ROOT, STARTED)))
    throw new Error(
      'a run of init did not finish here. Undo that run first, with the commands it printed when ' +
        'it stopped. If it printed none, "git show HEAD:docs/ARCHITECTURE.md" has them.',
    );

  if (existsSync(join(ROOT, RECORD)))
    throw new Error(`init has already run here: ${RECORD} holds its answers`);

  const dirty = uncommitted(ROOT);

  if (dirty.length > 0)
    throw new Error(
      `commit these changes first, so that a failed run can be undone:\n${dirty.join('\n')}`,
    );

  const hidden = hiddenFromStatus(ROOT);

  if (hidden.length === 0) return;

  // Two commands: one call with both flags would only clear the last one.
  const files = hidden.map((path) => quoted(path)).join(' ');

  throw new Error(
    'git status does not look at some files, so an edit in them could be lost. Run both:\n' +
      `  ${GIT} update-index --no-skip-worktree -- ${files}\n` +
      `  ${GIT} update-index --no-assume-unchanged -- ${files}\n` +
      'In a sparse checkout, run "git sparse-checkout disable" instead.',
  );
}

interface Template {
  readonly tree: ReadonlyTree;
  /** Build output in the folders init moves. It is deleted. */
  readonly output: readonly string[];
}

/** Checks the tree and reads it, in one go. */
function readTemplate(): Template {
  assertFreshTemplate();

  const tree = readTree(ROOT);
  const { output, other } = ignoredFiles(ROOT, tree);

  if (other.length > 0)
    throw new Error(`git ignores these files, move them away first:\n${other.join('\n')}`);

  return { tree, output };
}

/** The last look before the first write: the plan was made from exactly what is there. */
function assertUnchanged(before: ReadonlyTree, after: ReadonlyTree): void {
  const { removed, created, changed } = compareTrees(before, readTemplate().tree);
  const moved = [...removed, ...created, ...changed];

  if (moved.length > 0)
    throw new Error(
      `these files changed while init was running, start again:\n${moved.join('\n')}`,
    );

  const taken = compareTrees(before, after).created.filter((path) => existsSync(join(ROOT, path)));

  if (taken.length > 0)
    throw new Error(`init would overwrite these files, move them away first:\n${taken.join('\n')}`);
}

async function askAnswers(flags: Readonly<Record<string, string | undefined>>): Promise<Answers> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return collectAnswers(flags, undefined);

  const terminal = createInterface({ input: process.stdin, output: process.stdout });

  // Ctrl+C and Ctrl+D close the terminal without an answer, and nothing would wait any more.
  const closed = new Promise<never>((_resolve, reject) => {
    terminal.once('close', () => reject(new Error('stopped, nothing was written')));
  });

  const prompt: Prompt = {
    ask: (text) => Promise.race([terminal.question(text), closed]),
    say: (text) => console.log(text),
  };

  try {
    return await collectAnswers(flags, prompt);
  } finally {
    closed.catch(() => undefined);
    terminal.close();
  }
}

function printPlan(
  answers: Answers,
  { removed, created, changed }: Changes,
  output: readonly string[],
): void {
  console.log(`\nAnswers:\n${printJson(answers)}`);

  for (const [title, paths] of Object.entries({
    Remove: removed,
    Create: created,
    Change: changed,
    'Delete build output,': output,
  }))
    console.log(`${title} ${paths.length} file(s):\n${paths.map((p) => `  ${p}`).join('\n')}\n`);

  console.log(`Then run:\n${REBUILD.map((args) => `  bun ${args.join(' ')}`).join('\n')}`);
  console.log('Then format every file git knows.');
  console.log(`Then scan for leftovers, and delete:\n${OWN_FILES.map((p) => `  ${p}`).join('\n')}`);
}

const lockfileVersion = () =>
  /"lockfileVersion": \d+/u.exec(readFileSync(join(ROOT, 'bun.lock'), 'utf8'))?.[0];

function assertClean(tree: ReadonlyTree): void {
  const hits = leftovers(tree);

  if (hits.length > 0)
    throw new Error(`${hits.length} leftover(s) of the template:\n${hits.join('\n')}`);
}

/** Removes the init command and records the answers. Only after a clean scan. */
function recordAnswers(answers: Answers): void {
  const manifest = parseObject('package.json', readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const withoutInit = removeAt(manifest, ['scripts', 'init']);

  if (!withoutInit) throw new Error('package.json has no init script');

  mkdirSync(dirname(join(ROOT, RECORD)), { recursive: true });
  writeFileSync(join(ROOT, 'package.json'), printJson(withoutInit));

  writeFileSync(
    join(ROOT, RECORD),
    printJson({ template: 'noctcore/package-template', version: TEMPLATE_VERSION, answers }),
  );
}

async function write(
  answers: Answers,
  before: ReadonlyTree,
  after: ReadonlyTree,
  output: readonly string[],
): Promise<void> {
  const lockfile = lockfileVersion();
  const commands = takeSignals(ROOT);

  try {
    writeFileSync(join(ROOT, STARTED), 'init has not finished\n');
    removeFiles(ROOT, output);
    applyChanges(ROOT, after, compareTrees(before, after));

    for (const args of REBUILD) await commands.bun(args);

    for (const paths of inBatches([...readTree(ROOT).keys()]))
      await commands.bun([...FORMAT, ...paths], `${FORMAT.join(' ')} (${paths.length} files)`);

    if (lockfileVersion() !== lockfile)
      throw new Error(`bun ${process.versions['bun']} changed the format of bun.lock`);

    assertClean(readTree(ROOT));
    recordAnswers(answers);
    await commands.bun(['x', 'prettier', '--write', 'package.json', RECORD]);

    // Its own files one by one: nothing else that is in the folder by now.
    removeFiles(
      ROOT,
      [...before.keys()].filter((path) => isListed(path, OWN_FILES)),
    );

    removeFiles(ROOT, [STARTED]);
  } catch (error) {
    // git clean keeps ignored files, and a folder in packages/ with nothing but
    // build output in it breaks the scripts that list the packages.
    removeFiles(ROOT, ignoredFiles(ROOT, new Map()).output);

    throw new Error(`${error instanceof Error ? error.message : String(error)}\n\n${UNDO}`, {
      cause: error,
    });
  } finally {
    commands.release();
  }
}

async function main(): Promise<void> {
  const { dryRun, help, flags } = readFlags();

  if (help) return printHelp();

  // A dry run writes nothing, so it may look from any branch.
  if (!dryRun) assertOnMain();

  // Before the questions, so nobody answers them for nothing. Only the second
  // look counts: the questions can stay open for hours while a person works.
  readTemplate();

  const answers = await askAnswers(flags);
  const { tree: before, output } = readTemplate();
  const after = planTree(before, answers, currentYear());

  printPlan(answers, compareTrees(before, after), output);
  assertClean(after);

  if (dryRun) return console.log('\nDry run: nothing was written.');

  assertOnMain();
  assertUnchanged(before, after);
  await write(answers, before, after, output);

  console.log(`\n@${answers.scope}/${answers.name} is ready. Review it with git status, then run:`);
  console.log('  bun run gate');
}

try {
  await main();
} catch (error) {
  console.error(`\ninit: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
