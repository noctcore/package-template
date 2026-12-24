// Every command in the guides is typed by a person into whatever terminal is open. This hands each
// one to bash, zsh and PowerShell with the programs replaced, and compares what they would get.
import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync } from 'node:fs';

import type { Answers } from './answers.js';
import { parseObject } from './json.js';
import { planTree } from './plan.js';
import { ANSWERS, ROOT, template } from './support.js';
import { textOf, type ReadonlyTree } from './tree.js';

// The first PowerShell on a fresh Linux runner takes about five seconds to start.
setDefaultTimeout(60_000);

const PROGRAMS = ['bun', 'cd', 'cp', 'gh', 'git', 'npm'];

interface Shell {
  readonly name: string;
  readonly flags: readonly string[];
  /** Replaces a program by one that prints its name and arguments, one per line. */
  readonly stub: (program: string) => string;
}

const posix = (program: string) => `${program}() { printf '%s\\n' ${program} "$@"; }`;

const SHELLS: readonly Shell[] = [
  { name: 'bash', flags: ['--noprofile', '--norc', '-c'], stub: posix },
  { name: 'zsh', flags: ['-f', '-c'], stub: posix },
  {
    name: 'pwsh',
    flags: ['-NoProfile', '-NonInteractive', '-Command'],
    // An alias, such as `cp`, comes before a function.
    stub: (program) =>
      `Remove-Item -Force -ErrorAction Ignore alias:${program}; ` +
      `function ${program} { '${program}'; $args }`,
  },
];

// The workflow has one job where all of them are installed, and sets this there.
const ALL_SHELLS = process.env['REQUIRE_SHELLS'] === '1';

/** The lines of the `sh` blocks of a Markdown file. */
function commandsIn(markdown: string): readonly string[] {
  return [...markdown.matchAll(/^( *)```sh\n([\s\S]*?)^\1```$/gmu)].flatMap(([, , block = '']) =>
    block
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== ''),
  );
}

/** The words of a command that has nothing but plain words and double quotes in it. */
function wordsOf(command: string): readonly string[] {
  return [...command.matchAll(/"([^"]*)"|(\S+)/gu)].map(([, inner, plain]) => inner ?? plain ?? '');
}

const plan = (answers: Partial<Answers>) => planTree(template, { ...ANSWERS, ...answers }, 2030);

const FULL = plan({ services: ['redis', 'postgres'], extras: ['testing'] });
const SMALL = plan({ docs: null });

const guides = (tree: ReadonlyTree) =>
  [...tree.keys()].filter(
    (path) =>
      /^(?:README|CONTRIBUTING|RELEASING|packages\/[^/]+\/README)\.md$/u.test(path) ||
      /^site\/src\/.*\.mdx?$/u.test(path),
  );

// The README of the template is read before init, the rest is read in the package.
const TREES: readonly (readonly [string, ReadonlyTree, readonly string[]])[] = [
  ['the template', template, ['README.md']],
  ['a package with everything', FULL, guides(FULL)],
  ['a package with nothing extra', SMALL, guides(SMALL)],
];

const COMMANDS = TREES.flatMap(([, tree, paths]) =>
  paths.flatMap((path) => commandsIn(textOf(tree, path))),
);

describe('the commands in the guides', () => {
  test('are found, one program each, without a comment', () => {
    expect(COMMANDS).toContain('bun run init');
    expect(COMMANDS).toContain('npm publish --access public');
    expect(COMMANDS.some((command) => command.startsWith('npm trust github @acme/'))).toBe(true);

    // In an interactive zsh, the one of macOS, `#` is an argument like any other.
    expect(COMMANDS.filter((command) => /(?:^|\s)#/u.test(command))).toEqual([]);

    const others = COMMANDS.filter((command) => !PROGRAMS.includes(wordsOf(command)[0] ?? ''));

    expect(others).toEqual([]);
  });

  for (const { name, flags, stub } of SHELLS)
    test.skipIf(!ALL_SHELLS && Bun.which(name) === null)(`mean the same in ${name}`, () => {
      const commands = [...new Set(COMMANDS)];

      // One process for all of them, with a line between two commands.
      const script = [
        ...PROGRAMS.map(stub),
        ...commands.flatMap((command) => [command, "echo '--'"]),
      ].join('\n');

      const { stdout, stderr } = Bun.spawnSync([name, ...flags, script]);

      expect(stderr.toString()).toBe('');

      const said = stdout.toString().replaceAll('\r\n', '\n').split('\n--\n').slice(0, -1);

      expect(said).toEqual(commands.map((command) => wordsOf(command).join('\n')));
    });

  test.each(TREES)('call only scripts that exist: %s', (_name, tree, paths) => {
    const { scripts } = parseObject('package.json', textOf(tree, 'package.json')) as {
      scripts: Record<string, string>;
    };

    // The code spans in the text too, not only the blocks.
    const text = paths.map((path) => textOf(tree, path)).join('\n');
    const run = [...text.matchAll(/`?bun run ([\w:-]+)/gu)].map(([, script = '']) => script);
    const files = [...text.matchAll(/bun (scripts\/\S+?\.ts)/gu)].map(([, file = '']) => file);

    expect(run.length).toBeGreaterThan(0);
    expect(run.filter((script) => !(script in scripts))).toEqual([]);
    expect(files.filter((file) => !existsSync(`${ROOT}${file}`))).toEqual([]);
  });
});
