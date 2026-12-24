/**
 * Reads the built site back. A wrong base, a dead link or a colour that is too faint all build
 * green, so this checks the emitted HTML:
 *
 * - every link to the site resolves, on its pages and in the files of the repository
 *   (link-check.ts);
 * - no `homepage`, `Learn:` line or Markdown file still links to an earlier address of the site,
 *   as far as the text of the link or the end of its address tells what it was meant for;
 * - every page's canonical address is the one it is served at;
 * - the changelog page has an anchor for every released version (changelog-checks.ts);
 * - every colour of the highlighted code is readable on the code ground (contrast.ts).
 *
 *   bun scripts/check-build.ts
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { DOCS_URL } from '../docs-url';
import { OTHER_SITES } from '../other-sites';
import { changelogProblems, REPO } from './changelog-checks';
import { codeContrastProblems, tokenSets } from './contrast';
import {
  addressProblems,
  canonicalProblems,
  checkSite,
  siteLinks,
  type OutsideLink,
  type Page,
  type RepositoryFile,
} from './link-check';

const { origin, base } = DOCS_URL;
const DIST = join(REPO, 'site', 'dist');
const SKIPPED = new Set(['node_modules', 'dist', '.git', '.astro', 'coverage']);
const CAN_LINK = /\.(?:md|mdx|ts|json|ya?ml)$/u;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return SKIPPED.has(entry.name) ? [] : walk(join(dir, entry.name));

    return entry.isFile() ? [join(dir, entry.name)] : [];
  });
}

function slashed(root: string, file: string): string {
  return relative(root, file).split(sep).join('/');
}

function emitted(pathname: string): boolean {
  // Starlight gives the 404 page a canonical address, but the host serves the file itself.
  if (pathname === `${base}/404/`) return existsSync(join(DIST, '404.html'));

  const path = join(DIST, decodeURIComponent(pathname.slice(base.length)));

  return /\.[a-z0-9]+$/iu.test(path) ? existsSync(path) : existsSync(join(path, 'index.html'));
}

/**
 * The repository's other files. `site/` itself is left out: its pages are checked as built, and
 * its tests hold made-up links.
 */
function repositoryFiles(): RepositoryFile[] {
  return walk(REPO)
    .filter((file) => CAN_LINK.test(file) && !slashed(REPO, file).startsWith('site/'))
    .map((file) => ({ path: slashed(REPO, file), text: readFileSync(file, 'utf8') }));
}

/** Links to the site in those files, and the `Docs:` paths of the changesets. */
function repositoryLinks(files: readonly RepositoryFile[]): OutsideLink[] {
  return files.flatMap(({ path: from, text }) => {
    const docs = from.startsWith('.changeset/') ? [...text.matchAll(/^Docs: (\/\S*\/)$/gmu)] : [];

    return [
      ...siteLinks(text, DOCS_URL),
      ...docs.map(([, path = '']) => `${origin}${base}${path}`),
    ].map((url) => ({ from, url }));
  });
}

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('check-build: dist/index.html was not emitted');
  process.exit(1);
}

const pages: Page[] = walk(DIST)
  .filter((file) => file.endsWith('.html'))
  .map((file) => ({
    path: `${base}/${slashed(DIST, file).replace(/(^|\/)index\.html$/u, '$1')}`,
    html: readFileSync(file, 'utf8'),
  }));

const files = repositoryFiles();
const links = repositoryLinks(files);
const { failures, checked } = checkSite(pages, { origin, base, exists: emitted, links });
const changelog = pages.find(({ path }) => path === `${base}/changelog/`);

failures.push(
  ...addressProblems(
    files,
    DOCS_URL,
    pages.map(({ path }) => path),
    OTHER_SITES,
  ),
  ...canonicalProblems(pages, DOCS_URL),
  ...(changelog ? changelogProblems(changelog.html) : ['the page was not emitted']).map(
    (problem) => `changelog: ${problem}`,
  ),
  ...codeContrastProblems(pages.map(({ html }) => html).join('\n'), tokenSets()),
);

console.log(
  `check-build: ${pages.length} pages, ${checked} links, ${links.length} from the repository`,
);

if (failures.length > 0) {
  const unique = [...new Set(failures)];

  console.error(`check-build: ${unique.length} failure(s)\n  ${unique.slice(0, 50).join('\n  ')}`);
  process.exit(1);
}
