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

/** What a block may be. A command under any other name would not be looked at. */
const LANGUAGES = new Set(['sh', 'md', 'text', 'ts', 'yaml']);

const COMMAND = /^\s*(?:[$>] )?(?:git|gh|bunx?|np[mx])(?:\s|$)/u;

/** The lines of the `sh` blocks of a Markdown file, and every block that is not plain to read. */
function blocksOf(markdown: string): { commands: readonly string[]; unclear: readonly string[] } {
  const commands: string[] = [];
  const unclear: string[] = [];
  let open: { indent: string; language: string } | undefined;

  for (const line of markdown.split('\n')) {
    const [, indent = '', language = ''] = /^( *)```(\w*)$/u.exec(line) ?? [];

    if (open && line === `${open.indent}\`\`\``) open = undefined;
    else if (open) {
      if (open.language === 'sh' && line.trim() !== '') commands.push(line.trim());
      if (open.language !== 'sh' && COMMAND.test(line)) unclear.push(line);
    } else if (LANGUAGES.has(language)) open = { indent, language };
    else if (/```|~~~/u.test(line)) unclear.push(line);
  }

  return { commands, unclear: open ? [...unclear, 'a block without an end'] : unclear };
}

/** The words of a command that has nothing but plain words and double quotes in it. */
function wordsOf(command: string): readonly string[] {
  return [...command.matchAll(/"([^"]*)"|(\S+)/gu)].map(([, inner, plain]) => inner ?? plain ?? '');
}

const plan = (answers: Partial<Answers>) => planTree(template, { ...ANSWERS, ...answers }, 2030);

const FULL = plan({ services: ['redis', 'postgres'], extras: ['testing'] });
const SMALL = plan({ docs: null });

const guides = (tree: ReadonlyTree) => [...tree.keys()].filter((path) => /\.mdx?$/u.test(path));

// Some files are read in the template before init, the rest in the package.
const TREES: readonly (readonly [string, ReadonlyTree, readonly string[]])[] = [
  ['the template', template, guides(template)],
  ['a package with everything', FULL, guides(FULL)],
  ['a package with nothing extra', SMALL, guides(SMALL)],
];

const COMMANDS = TREES.flatMap(([, tree, paths]) =>
  paths.flatMap((path) => blocksOf(textOf(tree, path)).commands),
);

describe('the commands in the guides', () => {
  test.each(TREES)('are all in blocks that say what they are: %s', (_name, tree, paths) => {
    for (const path of ['README.md', 'CONTRIBUTING.md', 'RELEASING.md', 'SECURITY.md'])
      expect(paths).toContain(path);

    expect(
      paths.flatMap((path) =>
        blocksOf(textOf(tree, path)).unclear.map((line) => `${path}: ${line}`),
      ),
    ).toEqual([]);
  });

  test.each([
    ['no language', '```\nrm x\n```'],
    ['tildes', '~~~sh\nrm x\n~~~'],
    ['a language nobody listed', '```bash\nrm x\n```'],
    ['more after the language', '```sh title=x\nrm x\n```'],
    ['four backticks', '````sh\nrm x\n````'],
    ['a quote', '> ```sh\n> rm x\n> ```'],
    ['no end', '```sh\nrm x'],
    ['a command in a text block', '```text\ngit push\n```'],
    ['a command after a prompt', '```text\n  $ npx x\n```'],
  ])('a block with %s is found', (_name, markdown) => {
    expect(blocksOf(markdown).unclear).not.toEqual([]);
  });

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
