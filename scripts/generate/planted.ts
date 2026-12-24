/**
 * Plants what init has to refuse and what the second scan has to find, one at a time,
 * and proves that each failure comes from the plant: the message names it, and without
 * the plant the same command passes.
 *
 *   bun scripts/generate/planted.ts
 */
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { quoted } from '../init/commands.js';
import { caseNamed, flagsOf } from './cases.js';
import { leftoversIn } from './generated.js';
import { assertCommitted, bun, capture, commitAll, exportTemplate, git, main } from './sandbox.js';

const ONE = caseNamed('no-docs');
const DRY = '--dry-run';
const NOTHING_WRITTEN = 'Dry run: nothing was written.';

const init = (root: string, ...args: readonly string[]) =>
  capture(root, process.execPath, ['scripts/init.ts', ...args]);

/** The same command without a plant. If this fails, a failure with one proves nothing. */
function assertPasses(root: string): void {
  const { status, output } = init(root, ...flagsOf(ONE), DRY);

  if (status !== 0 || !output.includes(NOTHING_WRITTEN))
    throw new Error(`init should pass without a plant:\n${output}`);

  assertCommitted(root, 'a dry run');
}

/** The message is the last thing init prints, so it is compared whole. */
function assertRefused({ status, output }: ReturnType<typeof init>, message: string): void {
  const said = output.slice(output.lastIndexOf('\ninit: ')).trim();

  if (status !== 1 || said !== `init: ${message}`)
    throw new Error(`init ended with ${status}, expected "${message}":\n${output}`);

  console.log(`refused, as it should be: ${said}`);
}

function refusals(root: string): void {
  const flags = [...flagsOf(ONE), DRY];
  const notes = join(root, 'notes.md');

  assertPasses(root);

  writeFileSync(notes, 'one\nthe TplPkg package\n');

  assertRefused(
    init(root, ...flags),
    'commit these changes first, so that a failed run can be undone:\n?? notes.md',
  );

  commitAll(root, 'docs(repo): plant a placeholder');

  assertRefused(init(root, ...flags), '1 leftover(s) of the template:\nnotes.md:2: "TplPkg"');

  git(root, 'reset', '--quiet', '--hard', 'HEAD~1');
  assertPasses(root);

  assertRefused(
    init(root, ...flagsOf(ONE, { name: 'Rate Limit' }), DRY),
    '--name must start with a letter and use a-z, 0-9 and single hyphens',
  );
}

/** The branch a git without settings makes. Nothing but the refusal, and no branch is renamed. */
function otherBranch(root: string): void {
  const command = `git -C ${quoted(root)}`;
  const why = 'and the workflows run only for main. Run this, then start again:';

  git(root, 'branch', '--move', 'master');

  assertRefused(
    init(root, ...flagsOf(ONE)),
    `this is the branch ${quoted('master')}, ${why}\n  ${command} branch -m main`,
  );

  git(root, 'branch', 'main');

  assertRefused(
    init(root, ...flagsOf(ONE)),
    `this is the branch ${quoted('master')}, ${why}\n  ${command} switch main`,
  );

  git(root, 'switch', '--quiet', 'main');
  git(root, 'branch', '--quiet', '--delete', 'master');
  assertCommitted(root, 'a refused branch');
}

function secondRun(root: string): void {
  bun(root, ['run', 'init', ...flagsOf(ONE)]);
  commitAll(root, 'chore(repo): run init');

  // Init deleted itself, so a second run needs its files back.
  git(root, 'checkout', '--quiet', 'HEAD~1', '--', 'scripts/init.ts', 'scripts/init');
  commitAll(root, 'chore(repo): bring init back');

  const record = '.noctcore/template.json';

  assertRefused(
    init(root, ...flagsOf(ONE)),
    `init has already run here: ${record} holds its answers`,
  );

  // Without the record it gets past that check, so nothing else stopped it there.
  rmSync(join(root, record));
  commitAll(root, 'chore(repo): forget the first run');

  if (init(root, ...flagsOf(ONE), DRY).output.includes('already run'))
    throw new Error('init says it has already run without the record of that run');

  git(root, 'reset', '--quiet', '--hard', 'HEAD~2');
}

/** The second scan on a real package: clean, and then with one leftover of each kind. */
function secondScan(root: string, scratch: string): void {
  const scan = (name: string) => {
    mkdirSync(join(scratch, name));

    return leftoversIn(root, join(scratch, name), ONE);
  };

  const clean = scan('clean');

  if (clean.length > 0) throw new Error(`the package is not clean:\n${clean.join('\n')}`);

  writeFileSync(join(root, 'utf16.txt'), Buffer.from('the TplPkg package', 'utf16le'));
  writeFileSync(join(root, 'about-tplscope.md'), '');
  appendFileSync(join(root, 'packages/rate-limit/README.md'), 'by tplowner\n');

  const expected = [
    'about-tplscope.md: tplscope in the name',
    'acme-rate-limit-0.0.0.tgz: README.md: tplowner in the content',
    'packages/rate-limit/README.md: tplowner in the content',
    'utf16.txt: tplpkg in the content',
  ];

  const found = [...scan('planted')].sort();

  if (found.join('\n') !== expected.join('\n'))
    throw new Error(`the second scan found:\n${found.join('\n')}\nnot:\n${expected.join('\n')}`);

  console.log(`found, as it should be:\n${found.join('\n')}`);
}

await main('planted failures', async (folder, step) => {
  const root = join(folder, 'made');

  await step('placeholder, dirty tree, bad name', () => {
    exportTemplate(root);
    refusals(root);
  });

  await step('another branch', () => otherBranch(root));
  await step('second run', () => secondRun(root));
  await step('second leftover scan', () => secondScan(root, folder));
});
