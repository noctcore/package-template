/**
 * The placeholder names, what each becomes, and how a value is written in each
 * kind of file. The table in docs/ARCHITECTURE.md is the contract for both.
 */
import type { Answers } from './answers.js';

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** `rate-limit` becomes `RateLimit`. */
export const pascalCase = (name: string) => name.split('-').map(capitalize).join('');

/** `rate-limit` becomes `RATE_LIMIT`. */
export const constantCase = (name: string) => name.replaceAll('-', '_').toUpperCase();

/** The docs address of the template: one placeholder, replaced as a whole. */
export const DOCS_URL = 'https://tplowner.github.io/tplpkg';

export const REPOSITORY_URL = 'https://github.com/tplowner/tplpkg';

/**
 * What no generated repository may contain, in any letter case. The
 * description is listed without its full stop, so a cut one is found too.
 */
const LEFTOVERS =
  /tplscope|tplpkg|tplsuffix|tplowner|tplmaintainer|tplholder|tplyear|tpldescription|tpl:/giu;

/** The same without the marker prefix, which is too short to look for in binary data. */
const LEFTOVER_NAMES = new RegExp(LEFTOVERS.source.replace(/\|tpl:$/u, ''), 'giu');

/** Every leftover in one line of text or in one path. */
export function leftoversIn(text: string, binary = false): readonly string[] {
  return text.match(binary ? LEFTOVER_NAMES : LEFTOVERS) ?? [];
}

type Escape = (value: string) => string;

const asIs: Escape = (value) => value;
const inJson: Escape = (value) => JSON.stringify(value).slice(1, -1);
const inYaml: Escape = (value) => value.replaceAll("'", "''");
const reference = (character: string) => `&#${character.codePointAt(0)};`;

// The first character is written as a reference too unless it is a letter:
// `- `, `+ ` or `1. ` at the start of a line would begin a list.
const inMarkdown: Escape = (value) =>
  value.replace(/[&<>"\\`*_[\]{}|~#$]|^\P{L}/gu, (character) => reference(character));

/** A YAML list item or key whose whole value is one single-quoted string. */
const YAML_QUOTED = /^\s*(?:- )?(?:[\w-]+: )?'[^']*'\s*$/u;

function isFrontmatter(lines: readonly string[], index: number): boolean {
  if (lines[0] !== '---') return false;

  return index < lines.indexOf('---', 1);
}

/** How free text (the description, the holder) is written on one line of a file. */
function freeTextEscape(path: string, lines: readonly string[], index: number): Escape {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const markdown = /\.mdx?$/u.test(name);
  const yaml = /\.ya?ml$/u.test(name) || (markdown && isFrontmatter(lines, index));

  if (name === 'LICENSE') return asIs;
  if (name.endsWith('.json')) return inJson;
  if (yaml && YAML_QUOTED.test(lines[index] ?? '')) return inYaml;
  if (markdown && !yaml) return inMarkdown;

  throw new Error(
    `${path}:${index + 1}: the description and the holder are not allowed here. ` +
      'They may stand in JSON, Markdown, LICENSE and a whole single-quoted YAML value.',
  );
}

export interface Replacements {
  /** Values made of a safe character set, written as they are everywhere. */
  readonly names: ReadonlyMap<string, string>;
  /** Free text, escaped for the file it lands in. */
  readonly freeText: ReadonlyMap<string, string>;
}

export function replacementsFor(answers: Answers, year: number): Replacements {
  const repository = REPOSITORY_URL.replace('tplowner', answers.owner).replace(
    'tplpkg',
    answers.name,
  );

  return {
    names: new Map([
      [DOCS_URL, answers.docs ?? `${repository}/tree/main`],
      ['tplscope', answers.scope],
      ['tplpkg', answers.name],
      ['Tplpkg', pascalCase(answers.name)],
      ['TPLPKG', constantCase(answers.name)],
      ['tplowner', answers.owner],
      ['tplmaintainer', answers.maintainer],
      ['tplyear', String(year)],
    ]),
    freeText: new Map([
      ['tplholder', answers.holder],
      ['Tpldescription.', answers.description],
    ]),
  };
}

// One pass, longest first, so an answer is never replaced again.
const PLACEHOLDER =
  /https:\/\/tplowner\.github\.io\/tplpkg|Tpldescription\.|tplmaintainer|tplholder|tplscope|tplowner|tplyear|tplpkg|Tplpkg|TPLPKG/gu;

/** Replaces the placeholders in a path. */
export function replaceInPath(path: string, { names }: Replacements): string {
  return path.replace(PLACEHOLDER, (found) => names.get(found) ?? found);
}

/** Replaces the placeholders in the text of one file. */
export function replaceInText(
  path: string,
  text: string,
  { names, freeText }: Replacements,
): string {
  const lines = text.split('\n');

  return lines
    .map((line, index) =>
      line.replace(PLACEHOLDER, (found) => {
        const free = freeText.get(found);

        if (free !== undefined) return freeTextEscape(path, lines, index)(free);

        return names.get(found) ?? found;
      }),
    )
    .join('\n');
}
