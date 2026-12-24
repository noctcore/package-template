/**
 * Takes the ESLint plugins of noctcore out of a package, exactly as README.md tells a
 * person to under "What belongs to noctcore", and leaves the rest to the gate.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { bun, capture } from './sandbox.js';

const PLUGINS = '@noctcore/eslint-plugin-';

/** One edit of the README. It throws when there is nothing to delete, so a stale step is seen. */
function remove(root: string, path: string, part: RegExp, times: number): void {
  const file = join(root, path);
  const text = readFileSync(file, 'utf8');
  const found = [...text.matchAll(part)].length;

  if (found !== times) throw new Error(`${path}: found ${found} of ${times} parts to delete`);

  writeFileSync(file, text.replace(part, ''));
}

export function removePlugins(root: string): void {
  remove(
    root,
    'eslint.config.js',
    /^ *\/\/ @noctcore plugins\n[\s\S]*?^ *\/\/ end of @noctcore plugins\n/gmu,
    2,
  );

  remove(root, 'package.json', /^ *"@noctcore\/eslint-plugin-[^\n]*\n/gmu, 6);
  remove(root, '.github/dependabot.yml', /^ {6}eslint-plugins:\n(?: {8}[^\n]*\n)+/gmu, 1);
  remove(root, '.github/dependabot.yml', /^ *- '@noctcore\/eslint-plugin-\*'\n/gmu, 2);
  bun(root, ['install']);
  bun(root, ['run', 'format']);

  const { output } = capture(root, 'git', ['grep', '--line-number', '--fixed-strings', PLUGINS]);

  if (output !== '') throw new Error(`the plugins are still named:\n${output}`);
}
