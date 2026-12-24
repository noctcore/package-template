/**
 * Works out the whole generated repository in memory, from the template's files
 * and the answers. Nothing here reads or writes the disk, so `--dry-run` and
 * the tests see exactly what a real run writes.
 */
import type { Answers } from './answers.js';
import { copyExtras, listExtras, lockExtras } from './extras.js';
import { parseObject, printJson, removeAt } from './json.js';
import { stripBlocks } from './markers.js';
import { isListed, optionsFor, OWN_FILES, REBUILT_FILES, removalsFor } from './manifest.js';
import {
  DOCS_URL,
  replaceInPath,
  replaceInText,
  replacementsFor,
  REPOSITORY_URL,
} from './placeholders.js';
import { textOf, type Changes, type ReadonlyTree, type Tree } from './tree.js';

/** The name of the root package. `bun create` puts the name of the new folder there. */
const ROOT_NAME = '@tplscope/tplpkg-repo';

const TRAP_TEST = /^packages\/tplpkg\/tests\/traps\/T\d+[^/]*\.test\.ts$/u;
const TRAP_TABLE = `${REPOSITORY_URL}/blob/main/packages/tplpkg/tests/traps/TRAPS.md`;

/** Changes the text of one file that has to be there. */
function edit(tree: Tree, path: string, change: (text: string) => string): void {
  tree.set(path, change(textOf(tree, path)));
}

function dropFilesAndKeys(tree: Tree, answers: Answers): void {
  const removals = removalsFor(answers).filter(
    ({ partOf }) =>
      partOf === undefined || [...tree.keys()].some((path) => path.startsWith(partOf)),
  );

  // JSON first, then files: every entry is checked against the whole template.
  for (const { json } of removals)
    for (const [path, key] of json)
      edit(tree, path, (text) => {
        const left = removeAt(parseObject(path, text), key);

        if (!left) throw new Error(`${path}: nothing at ${key.join(' > ')}`);

        return printJson(left);
      });

  const doomed = removals.flatMap(({ files }) =>
    files.map((entry) => {
      const paths = [...tree.keys()].filter((path) => isListed(path, [entry]));

      if (paths.length === 0) throw new Error(`${entry} is missing`);

      return paths;
    }),
  );

  for (const path of doomed.flat()) tree.delete(path);
}

/** Names the root package, and drops every `bun run <script>` step of the gate whose script is gone. */
function editRoot(tree: Tree): void {
  edit(tree, 'package.json', (text) => {
    const manifest = parseObject('package.json', text);
    const scripts = manifest['scripts'] as Record<string, string>;

    const gate = (scripts['gate'] ?? '').split(' && ').filter((step) => {
      const script = /^bun run ([\w:-]+)$/u.exec(step)?.[1];

      return script === undefined || script in scripts;
    });

    return printJson({
      ...manifest,
      name: ROOT_NAME,
      scripts: { ...scripts, gate: gate.join(' && ') },
    });
  });
}

/** Points every address of the docs site at the repository instead. */
function dropDocsLinks(tree: Tree): void {
  for (const [path, content] of tree) {
    if (typeof content !== 'string') continue;

    let text = content;

    if (path.endsWith('/package.json'))
      text = text.replace(`"homepage": "${DOCS_URL}/"`, `"homepage": "${REPOSITORY_URL}#readme"`);
    else if (path === '.noctcore/release-notes.json')
      text = text.replace(`"site": "${DOCS_URL}"`, `"site": "${REPOSITORY_URL}/tree/main"`);
    else if (TRAP_TEST.test(path))
      text = text.replace(/^\/\/ Learn: .*$/mu, `// Learn: ${TRAP_TABLE}`);

    const left = text.split('\n').findIndex((line) => line.includes(DOCS_URL));

    if (left !== -1 && !isListed(path, REBUILT_FILES))
      throw new Error(`${path}:${left + 1}: links to the docs site outside a "tpl:if docs" block`);

    tree.set(path, text);
  }
}

/** The files of the generated repository, still with the init script in it. */
export function planTree(template: ReadonlyTree, answers: Answers, year: number): Tree {
  const own = [...template].filter(([path]) => isListed(path, OWN_FILES));
  const tree: Tree = new Map([...template].filter(([path]) => !isListed(path, OWN_FILES)));
  const readme = textOf(tree, 'template/README.md');
  const licence = textOf(tree, 'template/LICENSE');

  copyExtras(tree, answers.extras);
  lockExtras(tree, answers.extras);
  tree.set('README.md', readme);
  tree.set('LICENSE', licence);
  dropFilesAndKeys(tree, answers);
  editRoot(tree);
  listExtras(tree, answers.extras);

  const on = optionsFor(answers);

  for (const [path, content] of tree)
    if (typeof content === 'string') tree.set(path, stripBlocks(path, content, on));

  if (answers.docs === null) dropDocsLinks(tree);

  const replacements = replacementsFor(answers, year);

  const renamed = [...tree].map(
    ([path, content]) =>
      [
        replaceInPath(path, replacements),
        typeof content === 'string' ? replaceInText(path, content, replacements) : content,
      ] as const,
  );

  return new Map([...renamed, ...own]);
}

const same = (a: string | Uint8Array, b: string | Uint8Array | undefined) =>
  a === b || (typeof a !== 'string' && b !== undefined && Buffer.from(a).equals(Buffer.from(b)));

export function compareTrees(before: ReadonlyTree, after: ReadonlyTree): Changes {
  const paths = [...after.keys()].sort();

  return {
    removed: [...before.keys()].filter((path) => !after.has(path)).sort(),
    created: paths.filter((path) => !before.has(path)),
    changed: paths.filter(
      (path) => before.has(path) && !same(after.get(path) ?? '', before.get(path)),
    ),
  };
}
