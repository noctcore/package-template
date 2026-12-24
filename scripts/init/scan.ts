/** The proof that nothing of the template is left: every path and every file, any letter case. */
import { isListed, OWN_FILES } from './manifest.js';
import { leftoversIn } from './placeholders.js';
import type { ReadonlyTree } from './tree.js';

const decoders = {
  latin1: new TextDecoder('latin1'),
  utf16le: new TextDecoder('utf-16le'),
  utf16be: new TextDecoder('utf-16be'),
};

/** The text of a file, or undefined for binary data. UTF-16 is known by its byte order mark. */
function textIn(content: string | Uint8Array): string | undefined {
  if (typeof content === 'string') return content;
  if (content[0] === 0xff && content[1] === 0xfe) return decoders.utf16le.decode(content);
  if (content[0] === 0xfe && content[1] === 0xff) return decoders.utf16be.decode(content);

  return undefined;
}

/** Without its zero bytes, UTF-16 that has no mark reads like any other text. */
const visibleBytes = (content: Uint8Array) => decoders.latin1.decode(content).replaceAll('\0', '');

function inContent(path: string, content: string | Uint8Array): readonly string[] {
  const text = textIn(content);

  if (text === undefined)
    return leftoversIn(visibleBytes(content as Uint8Array), true).map(
      (found) => `${path}: "${found}" in binary data`,
    );

  return text
    .split('\n')
    .flatMap((line, index) => leftoversIn(line).map((found) => `${path}:${index + 1}: "${found}"`));
}

/** One line per hit, as `path:line: found`. */
export function leftovers(tree: ReadonlyTree): readonly string[] {
  return [...tree].flatMap(([path, content]) =>
    isListed(path, OWN_FILES)
      ? []
      : [
          ...leftoversIn(path).map((found) => `${path}: "${found}" in the path`),
          ...inContent(path, content),
        ],
  );
}
