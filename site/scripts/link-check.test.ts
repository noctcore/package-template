import { describe, expect, it } from 'bun:test';
import { splitDocsUrl } from '../docs-url';
import {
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
