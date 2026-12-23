/** Optional blocks between `tpl:if` and `tpl:end` comment lines. */

/** Every option a marker may name. */
export const OPTIONS = ['redis', 'postgres', 'docs', 'no-docs', 'noctcore'] as const;

export type Option = (typeof OPTIONS)[number];

const HASH_OR_SLASHES = /^\s*(?:#|\/\/) (tpl:.*)$/u;
const HTML = /^\s*<!-- (tpl:.*) -->\s*$/u;

const isOption = (word: string): word is Option => OPTIONS.some((option) => option === word);

function optionsOf(marker: string): readonly Option[] | undefined {
  const [keyword, ...words] = marker.trimEnd().split(' ');

  return keyword === 'tpl:if' && words.length > 0 && words.every(isOption) ? words : undefined;
}

/**
 * Keeps a block when at least one of its options is on, and drops the marker
 * lines. A line that mentions `tpl:` in any other form is an error, so a typo
 * can never leave a block in or out by accident.
 */
export function stripBlocks(path: string, text: string, on: ReadonlySet<Option>): string {
  const kept: string[] = [];
  let open: { readonly line: number; readonly keep: boolean } | undefined;

  text.split('\n').forEach((line, index) => {
    if (!/tpl:/iu.test(line)) {
      if (open?.keep !== false) kept.push(line);

      return;
    }

    const at = `${path}:${index + 1}`;
    const marker = (HASH_OR_SLASHES.exec(line) ?? HTML.exec(line))?.[1];
    const options = marker === undefined ? undefined : optionsOf(marker);

    if (options) {
      if (open) throw new Error(`${at}: the block from line ${open.line} is still open`);

      open = { line: index + 1, keep: options.some((option) => on.has(option)) };
    } else if (marker?.trimEnd() === 'tpl:end') {
      if (!open) throw new Error(`${at}: tpl:end without tpl:if`);

      open = undefined;
    } else {
      throw new Error(`${at}: not a marker this script knows: ${line.trim()}`);
    }
  });

  if (open) throw new Error(`${path}:${open.line}: the block has no tpl:end`);

  return kept.join('\n');
}
