/** The extra packages: a copy of template/package/ each, and a line in every list. */
import { parseObject, printJson } from './json.js';
import { EXTRA_SOURCE } from './manifest.js';
import { textOf, type Tree } from './tree.js';

const FIRST = '@tplscope/tplpkg';
const npmName = (suffix: string) => `${FIRST}-${suffix}`;

/** Copies the starting point into packages/, with the suffix already in place. */
export function copyExtras(tree: Tree, suffixes: readonly string[]): void {
  const source = [...tree].filter(([path]) => path.startsWith(EXTRA_SOURCE));

  if (source.length === 0) throw new Error(`${EXTRA_SOURCE} is missing`);

  for (const suffix of suffixes)
    for (const [path, content] of source) {
      const fill = (text: string) => text.replaceAll('tplsuffix', suffix);
      const target = `packages/tplpkg-${suffix}/${fill(path.slice(EXTRA_SOURCE.length))}`;

      tree.set(target, typeof content === 'string' ? fill(content) : content);
    }
}

const LOCKED_WORKSPACE = / {4}"template\/package": \{\n[^]*?\n {4}\},\n/u;
const LOCKED_LINK = / {4}"@tplscope\/tplpkg-tplsuffix": \[.*\],\n/u;

/**
 * Moves the lockfile entries of template/package/ to the copies. `bun install`
 * would add a copy it does not know, but at the newest version in each range
 * instead of the locked one.
 */
export function lockExtras(tree: Tree, suffixes: readonly string[]): void {
  const lock = textOf(tree, 'bun.lock');

  const copyFor = (part: string) =>
    suffixes
      .map((suffix) =>
        part
          .replaceAll('template/package', `packages/tplpkg-${suffix}`)
          .replaceAll('tplsuffix', suffix),
      )
      .join('');

  if (!LOCKED_WORKSPACE.test(lock) || !LOCKED_LINK.test(lock))
    throw new Error('bun.lock has no entry for template/package');

  tree.set('bun.lock', lock.replace(LOCKED_WORKSPACE, copyFor).replace(LOCKED_LINK, copyFor));
}

/** Repeats the line `start`, or its paragraph, under the original: once per extra package. */
function repeatLines(
  path: string,
  text: string,
  start: string,
  length: 'line' | 'paragraph',
  suffixes: readonly string[],
): string {
  const lines = text.split('\n');
  const from = lines.findIndex((line) => line.trim() === start);

  if (from === -1) throw new Error(`${path}: no line "${start}" to repeat for the extra packages`);

  const blank = lines.indexOf('', from);
  const to = length === 'line' ? from + 1 : blank === -1 ? lines.length : blank;
  const block = lines.slice(from, to);

  const copies = suffixes.flatMap((suffix) => [
    ...(length === 'paragraph' ? [''] : []),
    ...block.map((line) => line.replaceAll('tplpkg', `tplpkg-${suffix}`)),
  ]);

  return [...lines.slice(0, to), ...copies, ...lines.slice(to)].join('\n');
}

type Edit = (path: string, text: string, suffixes: readonly string[]) => string;

const LISTS: Readonly<Record<string, Edit>> = {
  '.changeset/config.json': (path, text, suffixes) =>
    printJson({ ...parseObject(path, text), fixed: [[FIRST, ...suffixes.map(npmName)]] }),

  '.noctcore/release-notes.json': (path, text, suffixes) =>
    printJson({
      ...parseObject(path, text),
      packages: [FIRST, ...suffixes.map(npmName)],
      label: `\`${FIRST}*\``,
    }),

  'scripts/runtime-dependencies.json': (path, text, suffixes) =>
    printJson({
      ...parseObject(path, text),
      ...Object.fromEntries(
        suffixes.map((suffix) => [
          npmName(suffix),
          { dependencies: [], optionalDependencies: [], peerDependencies: [] },
        ]),
      ),
    }),

  '.github/ISSUE_TEMPLATE/bug_report.yml': (path, text, suffixes) =>
    repeatLines(path, text, `- '${FIRST}'`, 'line', suffixes),

  '.github/labeler.yml': (path, text, suffixes) =>
    repeatLines(path, text, "'pkg: tplpkg':", 'paragraph', suffixes),
};

/** Not in the template yet: the workflows bring it. */
const MAY_BE_MISSING = '.github/labeler.yml';

export function listExtras(tree: Tree, suffixes: readonly string[]): void {
  if (suffixes.length === 0) return;

  for (const [path, edit] of Object.entries(LISTS))
    if (tree.has(path) || path !== MAY_BE_MISSING)
      tree.set(path, edit(path, textOf(tree, path), suffixes));
}
