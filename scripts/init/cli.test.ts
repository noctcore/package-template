// Runs the real command on a copy of the template in its own git repository.
// Only the slow scripts it calls are replaced; scripts/generate/ runs it
// with nothing replaced.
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

import { QUESTIONS } from './answers.js';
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
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: join(BASE, 'no-such-file'),
    },
  });

  return { status, output: `${stdout}${stderr}` };
}

/** A command from the output of init, typed into the terminal most people have on the system. */
function typed(cwd: string, command: string) {
  const [shell, flags] =
    process.platform === 'win32' ? ['powershell', ['-NoProfile', '-Command']] : ['sh', ['-c']];

  const {
    status: code,
    stdout,
    stderr,
  } = spawnSync(shell, [...flags, command], { cwd, encoding: 'utf8' });

  return { status: code, output: `${stdout}${stderr}` };
}

const printedCommands = (output: string) =>
  [...output.matchAll(/^ {2}(git -C .+)$/gmu)].map(([, command = '']) => command);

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
    ['branch', '-M', 'main'],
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

  test('another branch than main is refused, and the printed command leads to main', () => {
    const git = (...args: string[]) => run(root, 'git', ...args).output.trim();
    const all = () => git('branch', '--format=%(refname:short) %(objectname)').split('\n').sort();
    const commit = git('rev-parse', 'HEAD');

    // What a git without settings makes: no `main` anywhere.
    git('branch', '-m', 'master');

    // Told to leave, with other branches of the person around it.
    git('branch', 'idea');

    for (const [start, command, after] of [
      ['switch master', 'branch -m main', ['idea', 'main']],
      ['switch idea', 'switch main', ['idea', 'main']],
      ['switch --detach', 'switch main', ['idea', 'main']],
    ] as const) {
      git(...start.split(' '));

      const before = all();
      const result = init(root);

      expectRefused(result, 'the workflows run only for main');
      expect(all()).toEqual(before);
      expect(init(root, {}, '--dry-run').status).toBe(0);

      const [printed = ''] = printedCommands(result.output);

      expect(printed).toEndWith(command);
      expect(typed(root, printed).status).toBe(0);
      expect(git('branch', '--show-current')).toBe('main');
      expect(all()).toEqual(after.map((name) => `${name} ${commit}`));
    }

    git('branch', '-D', 'idea');
  });

  test('files hidden from git status are refused, and the printed commands show them again', () => {
    // Everything a shell could read as its own. Windows allows none of it in a file name.
    const odd =
      process.platform === 'win32'
        ? "a b & $HOME `n it's.txt"
        : 'a "b" `date` $HOME $(date) it\'s.txt';

    const hidden = copy({ files: { [odd]: 'x' } });

    for (const [flag, path] of [
      ['--skip-worktree', 'README.md'],
      ['--assume-unchanged', 'README.md'],
      ['--assume-unchanged', 'SECURITY.md'],
      ['--skip-worktree', odd],
    ] as const)
      expect(run(hidden, 'git', 'update-index', flag, path).status).toBe(0);

    writeFileSync(join(hidden, 'README.md'), 'mine');
    expect(status(hidden)).toBe('');

    const { status: code, output } = init(hidden);

    expect(code).toBe(1);
    expect(readFileSync(join(hidden, 'README.md'), 'utf8')).toBe('mine');

    const commands = printedCommands(output);

    expect(commands).toHaveLength(2);

    for (const command of commands) expect(typed(BASE, command)).toEqual({ status: 0, output: '' });

    expect(status(hidden)).toBe(' M README.md\n');
    run(hidden, 'git', 'commit', '--all', '--message', 'mine');
    expect(init(hidden, {}, '--dry-run').status).toBe(0);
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

  for (const path of [
    'scripts/init.ts',
    'scripts/init',
    'scripts/generate',
    '.github/workflows/template-generate.yml',
    'template',
    'docs',
  ])
    expect([path, existsSync(join(root, path))]).toEqual([path, false]);

  expect(JSON.parse(readFileSync(join(root, '.noctcore/template.json'), 'utf8'))).toMatchObject({
    version: 1,
    answers: { name: 'rate-limit', extras: ['testing', 'cli'], services: ['redis', 'postgres'] },
  });

  expect(existsSync(join(root, '.noctcore/init-started'))).toBe(false);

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

describe('work done while init is running', () => {
  /** An edit, a new file and an ignored file, the way a person makes them. */
  const WORK = { 'README.md': 'mine', 'notes.txt': 'mine', 'packages/tplpkg/.env': 'MINE=1' };

  const work = (root: string, paths: readonly string[] = Object.keys(WORK)) => {
    for (const [path, content] of Object.entries(WORK))
      if (paths.includes(path)) writeFileSync(join(root, path), content);
  };

  function expectKept(root: string, paths: readonly string[] = Object.keys(WORK)): void {
    const kept = Object.entries(WORK).filter(([path]) => paths.includes(path));

    for (const [path, content] of kept)
      expect(readFileSync(join(root, path), 'utf8')).toBe(content);

    expect(readdirSync(join(root, 'packages'))).toEqual(['tplpkg']);
    expect(existsSync(join(root, '.noctcore/init-started'))).toBe(false);
  }

  // Bun has no pseudo terminal on Windows.
  test.skipIf(process.platform === 'win32').each([Object.keys(WORK), ['packages/tplpkg/.env']])(
    'between two answers is kept, and init refuses: %s %s %s',
    async (...paths) => {
      const root = copy();
      const answers = Object.values(FLAGS);
      const seen = new TextDecoder();
      let output = '';
      let asked = 0;

      const child = Bun.spawn([process.execPath, 'scripts/init.ts'], {
        cwd: root,
        terminal: {
          data(terminal, chunk) {
            output += seen.decode(chunk, { stream: true });

            const prompt = QUESTIONS[asked]?.text;

            if (prompt === undefined || !output.includes(prompt)) return;
            if (asked === 3) work(root, paths);

            terminal.write(`${answers[asked]}\r`);
            asked += 1;
          },
        },
      });

      expect(await child.exited).toBe(1);
      expect(asked).toBe(QUESTIONS.length);

      expect(output).toContain(`\ninit: `);
      expect(output).toContain(paths[0] ?? '');

      expectKept(root, paths);
    },
  );

  // Runs `change` when init has printed its plan, just before the last look.
  const atThePlan = (root: string, change: string) => {
    const hook = join(BASE, 'hook.ts');

    writeFileSync(
      hook,
      "import { spawnSync } from 'node:child_process';\n" +
        "import { mkdirSync, writeFileSync } from 'node:fs';\n" +
        'const { log } = console;\n' +
        'console.log = (...args) => {\n' +
        '  log(...args);\n' +
        `  if (String(args[0]).startsWith('Then run:')) { ${change} }\n` +
        '};\n',
    );

    const args = Object.entries(FLAGS).map(([flag, value]) => `--${flag}=${value}`);

    return run(root, process.execPath, '--preload', hook, 'scripts/init.ts', ...args);
  };

  test.each(Object.entries(WORK))(
    'between the plan and the first write is kept: %s',
    (path, content) => {
      const root = copy();
      const { status: code, output } = atThePlan(root, `writeFileSync('${path}', '${content}');`);

      expect(output).toContain(path);
      expect(code).toBe(1);
      expectKept(root, [path]);
    },
  );

  test('a commit made after the plan is kept', () => {
    const root = copy();

    const { status: code, output } = atThePlan(
      root,
      "writeFileSync('README.md', 'mine'); spawnSync('git', ['commit', '-qam', 'mine']);",
    );

    expect(output).toContain('these files changed while init was running, start again:\nREADME.md');
    expect(code).toBe(1);
    expect(status(root)).toBe('');
    expectKept(root, ['README.md']);
  });

  test('an ignored file where init wants to create one is kept', () => {
    const root = copy({ files: { 'docs/tplpkg.md': 'x', '.gitignore': 'docs/rate-limit.md\n' } });

    writeFileSync(join(root, 'docs/rate-limit.md'), 'mine');

    const { status: code, output } = init(root);

    expect(output).toContain(
      'init would overwrite these files, move them away first:\ndocs/rate-limit.md',
    );

    expect(code).toBe(1);
    expect(readFileSync(join(root, 'docs/rate-limit.md'), 'utf8')).toBe('mine');
  });
});

/** Types the undo commands init printed, from a folder below the root. */
function undoAsPrinted(root: string, output: string): void {
  const commands = printedCommands(output);

  expect(commands).toHaveLength(2);
  expect(commands[0]).toEndWith(' restore --staged --worktree .');
  expect(commands[1]).toEndWith(' clean -fd');

  for (const command of commands) expect(typed(join(root, 'scripts'), command).status).toBe(0);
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

  // Nobody is told to commit the half, or to delete what may be a person's.
  const again = init(root);

  expect(again.output).toContain('a run of init did not finish here');
  expect(again.output).not.toContain('commit');
  expect(again.output).not.toContain('clean -fd');

  // As a person may do before they read on.
  run(root, 'git', 'add', '--all');
  undoAsPrinted(root, output);
  expectUndone(root);
});

test('a file that a person keeps out of git is not formatted', () => {
  const ugly = '{"a":1,\n"b":2}';
  const root = copy({ files: { 'mine.json': ugly } });
  const globalIgnore = join(BASE, 'global-ignore');

  writeFileSync(join(root, '.git/info/exclude'), 'local.json\n');
  writeFileSync(globalIgnore, 'everywhere.json\n');
  run(root, 'git', 'config', 'core.excludesFile', globalIgnore);

  for (const path of ['local.json', 'everywhere.json']) writeFileSync(join(root, path), ugly);

  expect(init(root).status).toBe(0);

  for (const path of ['local.json', 'everywhere.json'])
    expect([path, readFileSync(join(root, path), 'utf8')]).toEqual([path, ugly]);

  expect(readFileSync(join(root, 'mine.json'), 'utf8')).toBe('{ "a": 1, "b": 2 }\n');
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
