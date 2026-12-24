// Ties the changelog page to what was released. The repository's own data is checked as it is,
// empty before the first release, and a fixture covers a changelog with entries.
import { describe, expect, it } from 'bun:test';
import {
  buildChangelogView,
  compareVersions,
  parseReleaseData,
  type FixedReleaseData,
} from '@noctcore/harness/release-notes';
import { capitalise, renderBlock, renderInline } from '../src/changelog/markdown';
import { changelog, releaseData } from '../src/changelog/releases';
import { changelogProblems, config, requiredIds } from './changelog-checks';

const [primary = ''] = config.packages;

function anchors(ids: readonly string[]): string {
  return ids.map((id) => ` id="${id}"`).join('');
}

function release(version: string): FixedReleaseData['versions'][number] {
  return {
    version,
    date: '2027-01-02',
    entries: [
      {
        kind: 'new',
        packages: [primary],
        bump: 'minor',
        summary: `Change ${version}.`,
        behaviourChange: null,
        actionNeeded: null,
        docs: null,
        body: '',
        pr: null,
        issues: [],
        commit: null,
      },
    ],
  };
}

function view(...versions: string[]) {
  return buildChangelogView({ versions: versions.map(release), summarised: null }, config);
}

describe('the changelog page', () => {
  it('has every released version, and no anchor twice', () => {
    expect(changelogProblems(anchors(changelog.ids))).toEqual([]);
  });

  it('lists the versions newest first', () => {
    const shown = (releaseData as FixedReleaseData).versions.map(({ version }) => version);

    expect(shown).toEqual([...shown].sort((a, b) => compareVersions(b, a)));
  });

  it('is empty before the first release and asks for no anchor', () => {
    expect(view().sections).toEqual([]);
    expect(requiredIds(new Map([[primary, ['0.0.0']]]))).toEqual([]);
  });

  it('fails when a released version is missing, or an id appears twice', () => {
    const published = new Map([[primary, ['0.2.0', '0.1.0']]]);
    const required = requiredIds(published);
    const both = view('0.2.0', '0.1.0');
    const one = view('0.1.0');

    expect(changelogProblems(anchors(both.ids), required)).toEqual([]);
    expect(changelogProblems(anchors(one.ids), required)).toContain('missing #v0.2.0');
    expect(changelogProblems(' id="a" id="a"', [])).toEqual(['duplicate id "a"']);
  });

  it('names only packages this repository releases', () => {
    const entries = (releaseData as FixedReleaseData).versions.flatMap((v) => v.entries);

    for (const name of entries.flatMap((entry) => entry.packages)) {
      expect(config.packages).toContain(name);
    }
  });

  it('refuses release data of the other shape', () => {
    expect(() => parseReleaseData({ runs: [] }, 'fixed')).toThrow();
  });
});

describe('Markdown rendering', () => {
  it('escapes raw HTML instead of passing it through', () => {
    const html = renderBlock('hi <img src=x onerror=alert(1)> <script>alert(1)</script>');

    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
  });

  it('drops a link target that is not http(s), mailto, a path or a fragment', () => {
    expect(renderInline('[x](javascript:alert(1))')).toBe('<a>x</a>');
    expect(renderInline('[x](//evil.example/)')).toBe('<a>x</a>');

    expect(renderInline('[x](https://example.com/a)')).toBe(
      '<a href="https://example.com/a">x</a>',
    );

    expect(renderInline('[x](/learn/traps/#t1)')).toBe('<a href="/learn/traps/#t1">x</a>');
  });

  it('keeps code, emphasis and lists and unwraps the paragraph of an inline line', () => {
    expect(renderInline('a `b` **c**')).toBe('a <code>b</code> <strong>c</strong>');
    expect(renderBlock('- a\n- b')).toContain('<li>b</li>');
  });

  it('turns headings and images into plain text or nothing', () => {
    const html = renderBlock('# Title\n\n![alt](https://example.com/x.png)');

    expect(html).not.toContain('<h1');
    expect(html).not.toContain('<img');
  });
});

describe('capitalise', () => {
  it('capitalises a paragraph that starts in lower case and leaves code alone', () => {
    expect(capitalise('the store now fails')).toBe('The store now fails');
    expect(capitalise('`claim` now fails')).toBe('`claim` now fails');
  });
});
