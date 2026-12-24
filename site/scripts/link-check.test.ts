import { describe, expect, it } from 'bun:test';
import { splitDocsUrl } from '../docs-url';
import {
  addressProblems,
  canonicalProblems,
  checkSite,
  collectIds,
  decodeEntities,
  scanStartTags,
  siteLinks,
  type Page,
  type SiteCheckOptions,
} from './link-check';

const SITE = { origin: 'https://acme.dev', base: '/limits' };

function check(
  pages: Page[],
  emitted: string[] = pages.map((p) => p.path),
  options: Partial<SiteCheckOptions> = {},
) {
  const files = new Set(emitted);

  return checkSite(pages, {
    ...SITE,
    exists: (pathname) => files.has(pathname) || files.has(`${pathname}/`),
    ...options,
  });
}

describe('splitDocsUrl', () => {
  it.each([
    ['https://acme.github.io/limits', 'https://acme.github.io', '/limits'],
    ['https://docs.acme.dev/a/b/', 'https://docs.acme.dev', '/a/b'],
    ['https://docs.acme.dev', 'https://docs.acme.dev', ''],
  ])('splits %s', (url, origin, base) => {
    expect(splitDocsUrl(url)).toEqual({ origin, base });
  });
});

describe('scanStartTags', () => {
  it('reads attributes in double, single and no quotes', () => {
    const [tag] = scanStartTags(`<a href="/limits/x/" data-a='1' id=top hidden>`);

    expect(tag?.name).toBe('a');

    expect(Object.fromEntries(tag?.attributes ?? [])).toEqual({
      href: '/limits/x/',
      'data-a': '1',
      id: 'top',
      hidden: '',
    });
  });

  it('ignores markup shown as text inside code', () => {
    const html = '<p><code>&lt;img src="assets/x.webp"&gt;</code></p><img src="/limits/a.png">';
    const srcs = scanStartTags(html).flatMap((t) => t.attributes.get('src') ?? []);

    expect(srcs).toEqual(['/limits/a.png']);
  });

  it('skips script and style bodies and comments', () => {
    const html = [
      '<script>const s = "<a href=\'/nope/\'>";</script>',
      '<style>a[href="/nope/"]{}</style>',
      '<!-- <a href="/nope/"> -->',
      '<a href="/limits/yes/">',
    ].join('');

    const hrefs = scanStartTags(html).flatMap((t) => t.attributes.get('href') ?? []);

    expect(hrefs).toEqual(['/limits/yes/']);
  });

  it('decodes entities in attribute values', () => {
    expect(decodeEntities('a&amp;b&#39;c&#x22;')).toBe('a&b\'c"');

    expect(scanStartTags('<a href="/limits/?a=1&amp;b=2">')[0]?.attributes.get('href')).toBe(
      '/limits/?a=1&b=2',
    );
  });

  it('finishes on a truncated tag without looping', () => {
    expect(scanStartTags('<a href="/limits/x/').length).toBe(1);
    expect(scanStartTags('a < b and <').length).toBe(0);
  });
});

describe('collectIds', () => {
  it('collects ids and anchor names', () => {
    const ids = collectIds(scanStartTags('<h2 id="setup">x</h2><a name="old"></a><p name="no">'));

    expect([...ids].sort()).toEqual(['old', 'setup']);
  });
});

describe('siteLinks', () => {
  const text = [
    'See <https://acme.dev/limits/learn/traps/#t1>, [docs](https://acme.dev/limits/).',
    '"homepage": "https://acme.dev/limits/", `https://acme.dev/limits`',
    'https://acme.dev/limitsless/ and https://other.dev/limits/',
  ].join('\n');

  it('finds the addresses under the site and no others', () => {
    expect(siteLinks(text, SITE)).toEqual([
      'https://acme.dev/limits/learn/traps/#t1',
      'https://acme.dev/limits/',
      'https://acme.dev/limits/',
      'https://acme.dev/limits',
    ]);
  });
});

describe('addressProblems', () => {
  const present = 'https://acme.dev/limits/';
  const old = 'https://acme.github.io/limits/';
  const PAGES = ['/limits/', '/limits/learn/traps/', '/limits/changelog/', '/limits/404.html'];

  const files = (site: string) => [
    { path: 'packages/limits/package.json', text: `{\n  "homepage": "${site}"\n}` },
    { path: 'packages/limits/tests/traps/TRAPS.md', text: `under <${site}learn/traps/>.` },
    {
      path: 'packages/limits/tests/traps/T01-a.test.ts',
      text: `// T1: a\n// Stopped by: b\n// Learn: ${site}learn/traps/#t1\n`,
    },
    { path: 'CHANGELOG.md', text: `[docs site](${site}changelog/), [docs](${site}learn/traps/)` },
  ];

  const WHY =
    'Its text or its last part reads like a link to this site. If it is right and leads to ' +
    'another project, add its address to site/other-sites.ts';

  it('passes the present address', () => {
    expect(addressProblems(files(present), SITE, PAGES, [])).toEqual([]);
  });

  it('reports every link to an earlier address', () => {
    expect(addressProblems(files(old), SITE, PAGES, [])).toEqual([
      `packages/limits/package.json: "${old}" is not under ${present}`,
      `packages/limits/tests/traps/TRAPS.md: "${old}learn/traps/" is not under ${present}`,
      `packages/limits/tests/traps/T01-a.test.ts: "${old}learn/traps/#t1" is not under ${present}`,
      `CHANGELOG.md: "${old}changelog/" is not under ${present}. ${WHY}`,
      `CHANGELOG.md: "${old}learn/traps/" is not under ${present}. ${WHY}`,
    ]);
  });

  it.each([
    `[docs](${old})`,
    `[**The docs**](${old})`,
    `[documentation](${old})`,
    `<a class="x" href="${old}"><strong>Docs</strong></a>`,
    `[the first trap](${old}learn/traps/#t1)`,
    `[trap]: ${old}learn/traps`,
    `See ${old}changelog/.`,
  ])('reports %s in any Markdown file', (text) => {
    for (const path of ['template/README.md', 'packages/limits/tests/traps/TRAPS.md']) {
      expect(addressProblems([{ path, text }], SITE, PAGES, []).join()).toContain(
        `${path}: "https://acme.github.io/limits/`,
      );

      expect(
        addressProblems([{ path, text: text.replaceAll(old, present) }], SITE, PAGES, []),
      ).toEqual([]);
    }
  });

  it.each([
    ['See https://docs.example.com/changelog/.', 'https://docs.example.com/changelog/'],
    ['[docs](https://redis.io/docs/)', 'https://redis.io/docs/'],
    ['[a trap](https://acme.dev/other/learn/traps/#t1)', 'https://acme.dev/other/'],
  ])('allows %s once its address is listed', (text, address) => {
    const file = [{ path: 'README.md', text }];

    expect(addressProblems(file, SITE, PAGES, [])).toEqual([
      expect.stringContaining(WHY) as string,
    ]);

    expect(addressProblems(file, SITE, PAGES, [address])).toEqual([]);
    expect(addressProblems(file, SITE, PAGES, [address.replace(/\/$/u, '')])).toEqual([]);

    // Only that address, and not one that merely starts with the same letters.
    expect(addressProblems(file, SITE, PAGES, [address.slice(0, -2)])).toHaveLength(1);
  });

  it('never excuses a link that has to be the site', () => {
    expect(addressProblems(files(old).slice(0, 3), SITE, PAGES, [old])).toHaveLength(3);
  });

  it('leaves other files and other links alone', () => {
    const other = [
      { path: 'scripts/a.ts', text: `// ${old}learn/traps/` },
      { path: 'CHANGELOG.md', text: '[#4](https://github.com/acme/limits/pull/4)' },
      { path: 'README.md', text: '[notes](https://github.com/acme/limits/tree/main/changelog/)' },
      { path: 'README.md', text: '[Redis docs](https://redis.io/docs/), [docs](docs/a.md)' },
      { path: 'docs/a.md', text: 'The docs are at `https://acme.dev/limits`.' },
    ];

    expect(addressProblems(other, SITE, PAGES, [])).toEqual([]);
  });
});

describe('canonicalProblems', () => {
  const page = (path: string, href: string): Page => ({
    path,
    html: `<link rel="canonical" href="${href}">`,
  });

  it('passes pages that name the address they are served at', () => {
    const pages = [
      page('/limits/a/', 'https://acme.dev/limits/a/'),
      page('/limits/404.html', 'https://acme.dev/limits/404/'),
    ];

    expect(canonicalProblems(pages, SITE)).toEqual([]);
  });

  it('reports another origin and a missing address', () => {
    const pages = [page('/limits/a/', 'https://old.dev/limits/a/'), { path: '/limits/', html: '' }];

    expect(canonicalProblems(pages, SITE)).toEqual([
      '/limits/a/: the canonical address is https://old.dev/limits/a/, expected https://acme.dev/limits/a/',
      '/limits/: the canonical address is missing, expected https://acme.dev/limits/',
    ]);
  });
});

describe('checkSite', () => {
  it('passes links that resolve and anchors that exist', () => {
    const pages: Page[] = [
      {
        path: '/limits/',
        html: '<a href="/limits/b/#part">b</a><a href="b/">b</a><a href="#top">t</a><i id="top"></i>',
      },
      { path: '/limits/b/', html: '<h2 id="part">x</h2><a href="#_top">s</a><a href="../">up</a>' },
    ];

    expect(check(pages)).toEqual({ failures: [], checked: 5 });
  });

  it('reports a path outside the base and a missing file', () => {
    const html = '<a href="/learn/"></a><a href="/limits/gone/"></a>';

    expect(check([{ path: '/limits/', html }]).failures).toEqual([
      '/limits/: "/learn/" is outside the /limits/ base',
      '/limits/: "/limits/gone/" does not resolve to an emitted file',
    ]);
  });

  it('reports a relative link that climbs too far or leads nowhere', () => {
    const html = '<a href="../../b/"></a><a href="../gone/"></a>';

    expect(check([{ path: '/limits/a/', html }]).failures).toEqual([
      '/limits/a/: "../../b/" is outside the /limits/ base',
      '/limits/a/: "../gone/" does not resolve to an emitted file',
    ]);
  });

  it('reports an anchor missing on the same page and on another', () => {
    const pages: Page[] = [
      { path: '/limits/', html: '<a href="#missing"></a><a href="/limits/b/#nope"></a>' },
      { path: '/limits/b/', html: '<h2 id="yes"></h2>' },
    ];

    expect(check(pages).failures).toEqual([
      '/limits/: "#missing" names no id on that page',
      '/limits/: "/limits/b/#nope" names no id on that page',
    ]);
  });

  it('checks a full address of the site and leaves other sites alone', () => {
    const html = [
      '<link href="https://acme.dev/limits/gone/">',
      '<a href="https://acme.dev/other-project/"></a>',
      '<a href="https://example.com/#x"></a>',
      '<a href="//cdn.example.com/a.js"></a>',
      '<a href="mailto:a@example.com"></a>',
    ].join('');

    expect(check([{ path: '/limits/', html }])).toEqual({
      failures: ['/limits/: "https://acme.dev/limits/gone/" does not resolve to an emitted file'],
      checked: 1,
    });
  });

  it('checks assets by file and decodes percent-encoded fragments', () => {
    const html = '<img src="/limits/logo.svg"><a href="#caf%C3%A9"></a><b id="café"></b>';

    expect(check([{ path: '/limits/', html }], ['/limits/', '/limits/logo.svg']).failures).toEqual(
      [],
    );
  });

  it('checks a link from a file of the repository', () => {
    const pages: Page[] = [{ path: '/limits/learn/traps/', html: '<h2 id="t1"></h2>' }];

    const links = ['#t1', '#t2'].map((fragment) => ({
      from: 'TRAPS.md',
      url: `https://acme.dev/limits/learn/traps/${fragment}`,
    }));

    expect(check(pages, undefined, { links }).failures).toEqual([
      'TRAPS.md: "https://acme.dev/limits/learn/traps/#t2" names no id on that page',
    ]);
  });

  it('works at the root of a domain', () => {
    const html = '<a href="/b/"></a><a href="/gone/"></a>';

    const pages: Page[] = [
      { path: '/', html },
      { path: '/b/', html: '' },
    ];

    expect(check(pages, undefined, { base: '' }).failures).toEqual([
      '/: "/gone/" does not resolve to an emitted file',
    ]);
  });
});
