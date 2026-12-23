/** The proof that nothing of the template is left: every path and every file, any letter case. */
import { isListed, OWN_FILES } from './manifest.js';
import { leftoversIn } from './placeholders.js';
import type { ReadonlyTree } from './tree.js';

const LATIN1 = new TextDecoder('latin1');

/** One line per hit, as `path:line: found`. */
export function leftovers(tree: ReadonlyTree): readonly string[] {
  return [...tree].flatMap(([path, content]) => {
    if (isListed(path, OWN_FILES)) return [];

    const inPath = leftoversIn(path).map((found) => `${path}: "${found}" in the path`);

    if (typeof content !== 'string')
      return [
        ...inPath,
        ...leftoversIn(LATIN1.decode(content), true).map(
          (found) => `${path}: "${found}" in binary data`,
        ),
      ];

    return [
      ...inPath,
      ...content
        .split('\n')
        .flatMap((line, index) =>
          leftoversIn(line).map((found) => `${path}:${index + 1}: "${found}"`),
        ),
    ];
  });
}
