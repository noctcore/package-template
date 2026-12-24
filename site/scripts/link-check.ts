/**
 * The link checks behind check-build.ts, kept free of I/O so they can be tested.
 *
 * HTML is read with a small linear scanner over real start tags. A regex over
 * the whole document would also match markup shown as text inside <code>
 * (quotes are not escaped in text nodes), and a nested-quantifier regex risks
 * polynomial backtracking. Text `<` is always emitted as `&lt;`, so a `<`
 * followed by a letter starts a tag; <script> and <style> bodies are skipped.
 */

import type { DocsUrl } from '../docs-url';

export interface StartTag {
  readonly name: string;
  readonly attributes: ReadonlyMap<string, string>;
}

const RAW_TEXT = new Set(['script', 'style']);

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
};

function isLetter(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z]/u.test(char);
}

function isSpace(char: string | undefined): boolean {
  return char === ' ' || char === '\n' || char === '\t' || char === '\r' || char === '\f';
}

/** Decodes the character references that appear in attribute values. */
export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/giu, (match, ref: string) => {
    if (ref[0] === '#') {
      const code =
        ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : Number(ref.slice(1));

      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }

    return ENTITIES[ref.toLowerCase()] ?? match;
  });
}

/** Every start tag in the document, in order, with its attributes. */
export function scanStartTags(html: string): StartTag[] {
  const tags: StartTag[] = [];
  const lower = html.toLowerCase();
  let i = 0;

  while (i < html.length) {
    const open = html.indexOf('<', i);

    if (open === -1) break;

    if (html.startsWith('<!--', open)) {
      const close = html.indexOf('-->', open + 4);

      i = close === -1 ? html.length : close + 3;
      continue;
    }

    if (!isLetter(html[open + 1])) {
      // An end tag, a doctype or a stray `<`: nothing to collect.
      i = open + 1;
      continue;
    }

    let j = open + 1;

    while (j < html.length && !isSpace(html[j]) && html[j] !== '>' && html[j] !== '/') j++;

    const name = html.slice(open + 1, j).toLowerCase();
    const attributes = new Map<string, string>();

    while (j < html.length && html[j] !== '>') {
      if (isSpace(html[j]) || html[j] === '/') {
        j++;
        continue;
      }

      const nameStart = j;

      while (j < html.length && !isSpace(html[j]) && !'=>/'.includes(html[j] ?? '')) j++;

      const attribute = html.slice(nameStart, j).toLowerCase();

      while (isSpace(html[j])) j++;

      let value = '';

      if (html[j] === '=') {
        j++;

        while (isSpace(html[j])) j++;

        const quote = html[j];

        if (quote === '"' || quote === "'") {
          const end = html.indexOf(quote, j + 1);
          const stop = end === -1 ? html.length : end;

          value = html.slice(j + 1, stop);
          j = stop + 1;
        } else {
          const valueStart = j;

          while (j < html.length && !isSpace(html[j]) && html[j] !== '>') j++;

          value = html.slice(valueStart, j);
        }
      }

      if (attribute !== '' && !attributes.has(attribute))
        attributes.set(attribute, decodeEntities(value));
    }

    tags.push({ name, attributes });
    i = j + 1;

    if (RAW_TEXT.has(name)) {
      const close = lower.indexOf(`</${name}`, i);

      i = close === -1 ? html.length : close;
    }
  }

  return tags;
}

/** The fragment targets a page defines: every `id`, and `name` on anchors. */
export function collectIds(tags: readonly StartTag[]): Set<string> {
  const ids = new Set<string>();

  for (const tag of tags) {
    const id = tag.attributes.get('id');

    if (id) ids.add(id);

    const name = tag.name === 'a' ? tag.attributes.get('name') : undefined;

    if (name) ids.add(name);
  }

  return ids;
}

/** Every `href` and `src` value in the document's start tags. */
export function collectReferences(tags: readonly StartTag[]): string[] {
  const refs: string[] = [];

  for (const tag of tags) {
    for (const attribute of ['href', 'src']) {
      const value = tag.attributes.get(attribute);

      if (value !== undefined) refs.push(value);
    }
  }

  return refs;
}

export interface Page {
  /** The page's path with the base, as it is served (for example `/limits/learn/traps/`). */
  readonly path: string;
  readonly html: string;
}

/** A link to the site from a file that is not a page of it. */
export interface OutsideLink {
  readonly from: string;
  readonly url: string;
}

export interface SiteCheckOptions extends DocsUrl {
  /** Whether a path with the base (without query or fragment) is an emitted file. */
  readonly exists: (pathname: string) => boolean;
  readonly links?: readonly OutsideLink[];
}

export interface SiteCheckResult {
  readonly failures: string[];
  readonly checked: number;
}

/** Every address a text mentions, in any form, without the punctuation after it. */
function addressesIn(text: string): string[] {
  return [...text.matchAll(/https?:\/\/[^\s<>()"'`|\\]+/gu)].map(([url]) =>
    url.replace(/[.,:;]+$/u, ''),
  );
}

/** Every address under `site` that a text mentions. */
export function siteLinks(text: string, { origin, base }: DocsUrl): string[] {
  const site = `${origin}${base}`;

  return addressesIn(text).filter((url) => url === site || url.startsWith(`${site}/`));
}

export interface RepositoryFile {
  readonly path: string;
  readonly text: string;
}

/** What each kind of file links to, which has to be the site under its present address. */
const MUST_BE_THE_SITE: readonly (readonly [file: RegExp, link: RegExp])[] = [
  [/\/package\.json$/u, /"homepage": "([^"]*)"/gu],
  [/\/tests\/traps\/TRAPS\.md$/u, /<(https?:\/\/[^>]*)>/gu],
  [/\/tests\/traps\/T\d+[^/]*\.test\.ts$/u, /^\/\/ Learn: (.*)$/gmu],
];

const NAMES_THE_SITE = /^(?:the )?(?:docs|docs site|documentation|changelog page)$/iu;

function textBetweenTags(html: string): string {
  return [...`>${html}`.matchAll(/>([^<>]*)/gu)].map(([, text = '']) => text).join('');
}

/** The links of a Markdown file, as `[text](url)` or `<a href="url">text</a>`, with their text. */
function markdownLinks(text: string): { url: string; label: string }[] {
  const links = [...text.matchAll(/\[([^[\]]*)\]\(<?([^\s()<>]+)/gu)];
  const anchors = [...text.matchAll(/<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gu)];

  return [
    ...links.map(([, label = '', url = '']) => ({ url, label: label.replace(/[*_`]/gu, '') })),
    ...anchors.map(([, url = '', body = '']) => ({ url, label: textBetweenTags(body) })),
  ];
}

/** Whether an address ends like a page of the site. GitHub shows files, so it is left out. */
function endsLikeAPage(url: string, pages: readonly string[]): boolean {
  if (!URL.canParse(url)) return false;

  const { hostname, pathname } = new URL(url);
  const path = pathname.replace(/\/(?:index\.html)?$/u, '');

  return hostname !== 'github.com' && pages.some((page) => path.endsWith(page));
}

/**
 * The addresses in a Markdown file that are meant for the site: the text of the link says so, or
 * the address, written in any form, ends like one of its pages.
 */
function meantForTheSite(text: string, pages: readonly string[]): string[] {
  const named = markdownLinks(text).filter(
    ({ url, label }) => /^https?:/u.test(url) && NAMES_THE_SITE.test(label.trim()),
  );

  const addresses = addressesIn(text);

  return [...named.map(({ url }) => url), ...addresses.filter((url) => endsLikeAPage(url, pages))];
}

/** Whether `url` is one of the addresses `allowed` lists, or lies below one. */
function isListed(url: string, allowed: readonly string[]): boolean {
  const address = url.replace(/[?#].*$/u, '').replace(/\/$/u, '');

  return allowed
    .map((entry) => entry.replace(/\/$/u, ''))
    .some((entry) => address === entry || address.startsWith(`${entry}/`));
}

const HOW_TO_ALLOW =
  'Its text or its last part reads like a link to this site. If it is right and leads to another ' +
  'project, add its address to site/other-sites.ts';

/**
 * Links that still point at an earlier address of the site. `siteLinks` finds only links under
 * the present one, so after a move the old ones would pass as links to somebody else's site.
 * `pagePaths` are the paths of the site's pages, with the base. `otherSites` are the addresses a
 * Markdown file may link to although they look like the site.
 */
export function addressProblems(
  files: readonly RepositoryFile[],
  docs: DocsUrl,
  pagePaths: readonly string[],
  otherSites: readonly string[],
): string[] {
  const site = `${docs.origin}${docs.base}/`;

  // `/learn/traps`: without the base, which a move can change, and without the home page.
  const pages = pagePaths
    .map((path) => path.slice(docs.base.length).replace(/\/$/u, ''))
    .filter((path) => path !== '' && !path.endsWith('.html'));

  return files.flatMap(({ path, text }) => {
    const fixed = MUST_BE_THE_SITE.filter(([file]) => file.test(path)).flatMap(([, link]) =>
      [...text.matchAll(link)].map(([, url = '']) => url),
    );

    const meant = path.endsWith('.md') ? meantForTheSite(text, pages) : [];
    const elsewhere = (url: string) => url !== site.slice(0, -1) && !url.startsWith(site);
    const problem = (url: string) => `${path}: "${url}" is not under ${site}`;
    const wrong = new Set(fixed.filter(elsewhere));

    const unlisted = new Set(
      meant.filter((url) => elsewhere(url) && !wrong.has(url) && !isListed(url, otherSites)),
    );

    return [
      ...[...wrong].map(problem),
      ...[...unlisted].map((url) => `${problem(url)}. ${HOW_TO_ALLOW}`),
    ];
  });
}

/**
 * Pages whose canonical address is not where they are served. A wrong `site` in the Astro config
 * shows up nowhere else: every link on a page is a path.
 */
export function canonicalProblems(pages: readonly Page[], { origin }: DocsUrl): string[] {
  return pages.flatMap(({ path, html }) => {
    const canonical = scanStartTags(html)
      .find(({ name, attributes }) => name === 'link' && attributes.get('rel') === 'canonical')
      ?.attributes.get('href');

    // The 404 page is one file, and its address is written with a slash.
    const expected = `${origin}${path.replace(/\/404\.html$/u, '/404/')}`;

    return canonical === expected
      ? []
      : [`${path}: the canonical address is ${canonical ?? 'missing'}, expected ${expected}`];
  });
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Checks every link to the site, written as a path, relative to its page or as a full address:
 * it sits under the base and resolves to an emitted file, and its `#fragment` names an id the
 * target page defines. Links to other sites are left alone.
 */
export function checkSite(pages: readonly Page[], options: SiteCheckOptions): SiteCheckResult {
  const { origin, base, exists, links = [] } = options;
  const failures: string[] = [];
  const idsByPath = new Map<string, Set<string>>();
  let checked = 0;

  const references = links.map(({ from, url }) => ({ from, ref: url, resolved: url }));

  for (const page of pages) {
    const tags = scanStartTags(page.html);

    idsByPath.set(page.path, collectIds(tags));

    for (const ref of collectReferences(tags)) {
      references.push({ from: page.path, ref, resolved: `${origin}${page.path}` });
    }
  }

  for (const { from, ref, resolved } of references) {
    if (!URL.canParse(ref, resolved)) {
      failures.push(`${from}: "${ref}" is not a link`);
      continue;
    }

    const { origin: target, pathname, hash } = new URL(ref, resolved);

    if (target !== origin) continue;

    if (pathname !== base && !pathname.startsWith(`${base}/`)) {
      // A full address on the same host can be another project; a path was meant for this site.
      if (!/^[a-z]+:/iu.test(ref)) {
        checked++;
        failures.push(`${from}: "${ref}" is outside the ${base}/ base`);
      }

      continue;
    }

    checked++;

    if (!exists(pathname)) {
      failures.push(`${from}: "${ref}" does not resolve to an emitted file`);
      continue;
    }

    const fragment = decode(hash.slice(1));
    const ids = idsByPath.get(pathname) ?? idsByPath.get(`${pathname}/`);

    // `#_top` is Starlight's skip target and always works.
    if (fragment !== '' && fragment !== '_top' && ids && !ids.has(fragment)) {
      failures.push(`${from}: "${ref}" names no id on that page`);
    }
  }

  return { failures, checked };
}
