// Runs the real command on a copy of the template in its own git repository.
// Only the slow scripts it calls are replaced; the template-init workflow runs
// it with nothing replaced.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FLAGS, template } from './support.js';
import { applyChanges, ignoredFiles, readTree } from './tree.js';

setDefaultTimeout(120_000);

// The full path: on Windows the temporary folder can have a short name (RUNNER~1),
// and Bun started there writes wrong workspace paths into bun.lock.
const BASE = realpathSync.native(mkdtempSync(join(tmpdir(), 'template-init-')));
const NOTHING = 'bun --version';

afterAll(() => rmSync(BASE, { recursive: true, force: true }));

function run(cwd: string, command: string, ...args: string[]) {
  const { status, stdout, stderr } = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
      // The settings of the person who runs this must not matter: hooks, signing.
      GIT_CONFIG_GLOBAL: join(BASE, 'no-such-file'),
    },
  });

  return { status, output: `${stdout}${stderr}` };
}

const status = (root: string) => run(root, 'git', 'status', '--porcelain').output;

/** A committed copy of the template, with some files changed or added. */
function copy({
  files = {},
  build = NOTHING,
  name = '@tplscope/tplpkg-repo',
}: {
  readonly files?: Readonly<Record<string, string>>;
  readonly build?: string;
  readonly name?: string;
} = {}): string {
  const root = mkdtempSync(join(BASE, 'case-'));
  const tree = new Map([...template, ...Object.entries(files)]);

  const manifest = JSON.parse(template.get('package.json') as string) as {
    name: string;
    scripts: Record<string, string>;
  };

  manifest.name = name;
  Object.assign(manifest.scripts, { build, 'api:update': NOTHING, format: NOTHING });
  tree.set('package.json', JSON.stringify(manifest, null, 2));
  applyChanges(root, tree, { removed: [], changed: [], created: [...tree.keys()] });

  for (const args of [
    ['init', '--quiet'],
    ['add', '--all'],
    ['commit', '--quiet', '--message', 'start'],
  ])
    expect(run(root, 'git', ...args)).toEqual({ status: 0, output: '' });

  return root;
}

function init(root: string, flags: Readonly<Record<string, string>> = {}, ...more: string[]) {
  const args = Object.entries({ ...FLAGS, ...flags }).map(([flag, value]) => `--${flag}=${value}`);

  return run(root, process.execPath, 'scripts/init.ts', ...args, ...more);
}

describe('before anything is written', () => {
  const root = copy();

  /** It failed, said why, and left the committed template as it was. */
  function expectRefused(result: ReturnType<typeof init>, reason: string): void {
    expect(result.output).toContain(reason);
    expect(result.status).toBe(1);
    expect(status(root)).toBe('');
  }

  test('--dry-run prints the plan and writes nothing', () => {
    const { status: code, output } = init(root, { extras: 'cli' }, '--dry-run');

    expect(output).toContain('  packages/rate-limit/src/index.ts');
    expect(output).toContain('  packages/rate-limit-cli/src/index.ts');
    expect(output).toContain('Dry run: nothing was written.');
    expect(code).toBe(0);
    expect(status(root)).toBe('');
    expect(existsSync(join(root, 'node_modules'))).toBe(false);
  });

  test('a missing flag without a terminal, a bad name and an unknown flag fail', () => {
    expectRefused(run(root, process.execPath, 'scripts/init.ts'), '--scope is missing');
    expectRefused(init(root, { name: 'Rate Limit' }), '--name must start with a letter');
    expectRefused(init(root, {}, '--colour=red'), '--colour');
  });

  test('an ignored file of a person is not deleted', () => {
    for (const path of ['packages/tplpkg/.env', 'scripts/init/.env']) {
      writeFileSync(join(root, path), 'A=1');
      expectRefused(init(root), path);
      rmSync(join(root, path));
    }
  });

  test.each(['skip-worktree', 'assume-unchanged'])('an edit hidden by --%s is refused', (flag) => {
    const hidden = copy();

    run(hidden, 'git', 'update-index', `--${flag}`, 'README.md');
    writeFileSync(join(hidden, 'README.md'), 'mine');
    expect(status(hidden)).toBe('');

    const { status: code, output } = init(hidden);

    expect(output).toContain('README.md');
    expect(output).toContain('--no-skip-worktree');
    expect(code).toBe(1);
    expect(readFileSync(join(hidden, 'README.md'), 'utf8')).toBe('mine');
  });

  test.each([
    ['a new file', 'notes.txt'],
    ['a changed file', 'README.md'],
  ])('a dirty tree is refused: %s', (_case, path) => {
    const dirty = copy();

    writeFileSync(join(dirty, path), 'mine');

    const { status: code, output } = init(dirty);

    expect(output).toContain('commit these changes first');
    expect(output).not.toContain('clean -fd');
    expect(output).toContain(path);
    expect(code).toBe(1);
    expect(readFileSync(join(dirty, path), 'utf8')).toBe('mine');
  });

  test('a planted placeholder is listed with its line, and init stays', () => {
    const planted = copy({ files: { 'docs/notes.md': 'one\nthe TplPkg package\n' } });
    const { status: code, output } = init(planted);

    expect(output).toContain('docs/notes.md:2: "TplPkg"');
    expect(code).toBe(1);
    expect(status(planted)).toBe('');
  });
});

test('a run ends with the package only, and cannot run twice', () => {
  // The name `bun create` gives the root package.
  const root = copy({ name: 'my-pkg' });

  // What an install and a build before init leave behind.
  for (const folder of ['packages/tplpkg/node_modules/x', 'packages/tplpkg/dist'])
    mkdirSync(join(root, folder), { recursive: true });

  const { status: code, output } = init(root, {
    extras: 'testing,cli',
    services: 'redis,postgres',
  });

  expect(output).toContain('@acme/rate-limit is ready');
  expect(code).toBe(0);

  expect(readdirSync(join(root, 'packages')).sort()).toEqual([
    'rate-limit',
    'rate-limit-cli',
    'rate-limit-testing',
  ]);

  for (const path of ['scripts/init.ts', 'scripts/init', 'template', 'docs'])
    expect([path, existsSync(join(root, path))]).toEqual([path, false]);

  expect(JSON.parse(readFileSync(join(root, '.noctcore/template.json'), 'utf8'))).toMatchObject({
    version: 1,
    answers: { name: 'rate-limit', extras: ['testing', 'cli'], services: ['redis', 'postgres'] },
  });

  // CI of the new repository refreshes the lockfile and fails on any difference.
  const lock = readFileSync(join(root, 'bun.lock'), 'utf8');

  expect(run(root, process.execPath, 'install', '--lockfile-only').status).toBe(0);
  expect(readFileSync(join(root, 'bun.lock'), 'utf8')).toBe(lock);

  const manifest = readFileSync(join(root, 'package.json'), 'utf8');

  expect(manifest).not.toContain('"init"');
  expect(manifest).toContain('"name": "@acme/rate-limit-repo"');

  const text = [...readTree(root).values()].filter((content) => typeof content === 'string');

  expect(text.filter((content) => content.includes('\r'))).toEqual([]);

  // Without the script, Bun may find a program of the system with that name.
  expect(run(root, process.execPath, 'run', 'init', '--help').output).not.toContain('--scope');

  // Put back by hand, it still sees that it has run.
  for (const [path, content] of template)
    if (path.startsWith('scripts/init')) {
      mkdirSync(join(root, 'scripts/init'), { recursive: true });
      writeFileSync(join(root, path), content);
    }

  const second = init(root);

  expect(second.output).toContain('init has already run here');
  expect(second.output).not.toContain('clean -fd');
  expect(second.status).toBe(1);
});

/** Types the undo commands init printed, from a folder below the root. */
function undoAsPrinted(root: string, output: string): void {
  const commands = [...output.matchAll(/^ {2}git -C "(.+)" (.+)$/gmu)];

  expect(commands.map(([, , rest]) => rest)).toEqual(['restore .', 'clean -fd']);

  for (const [, folder = '', rest = ''] of commands)
    expect(run(join(root, 'scripts'), 'git', '-C', folder, ...rest.split(' ')).status).toBe(0);
}

/** Exactly the committed template, without a folder that is no package. */
function expectUndone(root: string): void {
  expect(status(root)).toBe('');
  expect(readdirSync(join(root, 'packages'))).toEqual(['tplpkg']);
  expect(ignoredFiles(root, readTree(root))).toEqual({ output: [], other: [] });
}

test('a leftover found after the rebuild keeps init, and the printed commands undo the run', () => {
  const root = copy({ build: `bun -e "await Bun.write('built.md', 'a TPL' + 'PKG')"` });
  const { status: code, output } = init(root, { extras: 'cli' });

  expect(output).toContain('built.md:1: "TPLPKG"');
  expect(code).toBe(1);
  expect(existsSync(join(root, 'scripts/init.ts'))).toBe(true);
  expect(existsSync(join(root, '.noctcore/template.json'))).toBe(false);

  // The changes of the failed run may be mixed with a person's: no undo is offered.
  const again = init(root);

  expect(again.output).toContain('commit these changes first');
  expect(again.output).not.toContain('git clean');
  expect(again.output).not.toContain('clean -fd');

  undoAsPrinted(root, output);
  expectUndone(root);
});

// Windows cannot send these signals to another process.
describe.skipIf(process.platform === 'win32')('an interrupt', () => {
  // Writes build output in a process of its own, and does not want to stop.
  const STUBBORN = [
    "for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => {});",
    "setInterval(() => Bun.write('packages/tplpkg/dist/a.js', 'x'), 5);",
    "setTimeout(() => console.log('building'), 100);",
  ].join('\n');

  async function interrupt(root: string, at: string, signal: NodeJS.Signals) {
    const args = Object.entries(FLAGS).map(([flag, value]) => `--${flag}=${value}`);
    const child = spawn(process.execPath, ['scripts/init.ts', ...args], { cwd: root });
    let output = '';
    let sent = false;

    const read = (chunk: Buffer) => {
      output += chunk.toString();

      if (!sent && output.includes(at)) sent = child.kill(signal);
    };

    child.stdout.on('data', read);
    child.stderr.on('data', read);

    const [code] = (await once(child, 'close')) as [number | null];

    return { code, output };
  }

  test.each([
    ['during the install', '$ bun install', 'SIGINT'],
    ['during the build', 'building\n', 'SIGINT'],
    ['during the build', 'building\n', 'SIGTERM'],
    ['during the build', 'building\n', 'SIGHUP'],
  ] as const)('%s (%j, %s) can be undone', async (_when, at, signal) => {
    const root = copy({
      files: { 'scripts/stubborn.ts': STUBBORN },
      build: 'bun scripts/stubborn.ts',
    });

    const { code, output } = await interrupt(root, at, signal);

    expect(output).toContain(`init: stopped by ${signal}`);
    expect(code).toBe(1);
    undoAsPrinted(root, output);
    expectUndone(root);
  });
});
