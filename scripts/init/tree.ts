/** The repository on disk: read it, write a plan to it, and clean up. */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';

/** Files by path, with forward slashes. Text is a string with LF line ends, anything else bytes. */
export type Tree = Map<string, string | Uint8Array>;
export type ReadonlyTree = ReadonlyMap<string, string | Uint8Array>;

export interface Changes {
  readonly removed: readonly string[];
  readonly created: readonly string[];
  readonly changed: readonly string[];
}

/** The text of a file that has to be there. */
export function textOf(tree: ReadonlyTree, path: string): string {
  const content = tree.get(path);

  if (typeof content !== 'string') throw new Error(`${path} is missing`);

  return content;
}

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function decode(bytes: Uint8Array): string | Uint8Array {
  if (bytes.includes(0)) return bytes;

  try {
    return UTF8.decode(bytes).replaceAll('\r\n', '\n');
  } catch {
    return bytes;
  }
}

function git(root: string, args: readonly string[]): string {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });

  if (result.status !== 0)
    throw new Error(`git ${args[0]} failed: ${result.stderr || String(result.error)}`);

  return result.stdout;
}

/** What `git status` lists: anything not committed, new files included. */
export function uncommitted(root: string): readonly string[] {
  return git(root, ['status', '--porcelain', '--untracked-files=all'])
    .split('\n')
    .filter((line) => line !== '');
}

/**
 * Files git was told to look away from (`--skip-worktree`, `--assume-unchanged`).
 * `git status` never lists an edit in one, and `git restore` may not undo it.
 */
export function hiddenFromStatus(root: string): readonly string[] {
  return git(root, ['ls-files', '-v', '-z'])
    .split('\0')
    .filter((entry) => /^[a-zS] /u.test(entry))
    .map((entry) => entry.slice(2));
}

/** The branch that is checked out, if any, and whether there is a `main`, here or on a remote. */
export function branches(root: string): { readonly current?: string; readonly main: boolean } {
  const [current = ''] = git(root, ['branch', '--show-current']).split('\n');
  const refs = ['refs/heads/main', 'refs/remotes/*/main'];
  const main = git(root, ['for-each-ref', '--format=%(refname)', ...refs]) !== '';

  return current === '' ? { main } : { current, main };
}

/** Every file git knows or would add. Ignored files are build output and stay out. */
export function readTree(root: string): Tree {
  const paths = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    .split('\0')
    .filter((path) => path !== '' && existsSync(join(root, path)));

  return new Map(
    [...new Set(paths)].map((path) => {
      if (!lstatSync(join(root, path)).isFile()) throw new Error(`${path} is not a regular file`);

      return [path, decode(readFileSync(join(root, path)))];
    }),
  );
}

const BUILD_OUTPUT = /^(?:node_modules|dist|coverage|\.astro|\.DS_Store|.*\.tsbuildinfo)$/u;
// TypeDoc writes this one below a source folder, so its name alone says nothing.
const GENERATED_DOCS = 'site/src/content/docs/reference/api';

export interface Ignored {
  readonly output: readonly string[];
  readonly other: readonly string[];
}

/**
 * The files git ignores in the folders init moves or deletes. Build output can
 * go: left behind, it would keep `packages/tplpkg/` alive as a package without a
 * manifest. Anything else belongs to a person.
 */
export function ignoredFiles(root: string, tracked: ReadonlyTree): Ignored {
  const output: string[] = [];
  const other: string[] = [];

  const holdsTracked = (path: string) =>
    [...tracked.keys()].some((file) => file === path || file.startsWith(`${path}/`));

  const walk = (folder: string): void => {
    for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
      const path = `${folder}/${entry.name}`;

      const generated = BUILD_OUTPUT.test(entry.name) || path === GENERATED_DOCS;

      if (generated && !holdsTracked(path)) output.push(path);
      else if (entry.isDirectory()) walk(path);
      else if (!tracked.has(path)) other.push(path);
    }
  };

  for (const folder of ['packages', 'template', 'site', 'scripts/init', 'scripts/generate'])
    if (existsSync(join(root, folder))) walk(folder);

  return { output, other };
}

function removeEmptyParents(root: string, path: string): void {
  for (let folder = dirname(path); folder !== '.'; folder = dirname(folder)) {
    const absolute = join(root, folder);

    if (!existsSync(absolute)) continue;
    if (readdirSync(absolute).length > 0) return;

    rmdirSync(absolute);
  }
}

export function removeFiles(root: string, paths: readonly string[]): void {
  for (const path of paths) rmSync(join(root, path), { recursive: true, force: true });

  for (const path of paths) removeEmptyParents(root, path);
}

export function applyChanges(root: string, after: ReadonlyTree, changes: Changes): void {
  removeFiles(root, changes.removed);

  for (const path of [...changes.created, ...changes.changed]) {
    const content = after.get(path);

    if (content === undefined) throw new Error(`${path} is not in the plan`);

    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}
