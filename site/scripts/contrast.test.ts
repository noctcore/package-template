import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  codeContrastProblems,
  contrast,
  contrastProblems,
  rawColours,
  rawColoursInConfig,
  rawColoursInMarkup,
  themes,
  tokenSets,
  type TokenSet,
} from './contrast';

const SRC = join(import.meta.dir, '..', 'src');

describe('the token sets', () => {
  for (const tokenSet of tokenSets()) {
    it(`${tokenSet.name} passes WCAG AA`, () => {
      expect(contrastProblems(tokenSet)).toEqual([]);
    });
  }

  it('starts with the neutral one in both themes, and they differ', () => {
    const [dark, light] = tokenSets();

    expect([dark?.name, light?.name]).toEqual(['neutral dark', 'neutral light']);
    expect(dark?.tokens.get('bg')).not.toBe(light?.tokens.get('bg'));
  });

  it('is the only place with a colour', () => {
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' });
    const styled = files.filter((file) => /\.(?:css|astro|mdx)$/u.test(file));

    const found = styled.flatMap((file) => {
      const text = readFileSync(join(SRC, file), 'utf8');

      return (file.endsWith('.css') ? rawColours(text) : rawColoursInMarkup(text)).map(
        (colour) => `${file}: ${colour}`,
      );
    });

    const config = readFileSync(join(SRC, '..', 'astro.config.ts'), 'utf8');

    expect(styled.length).toBeGreaterThan(6);
    expect(found).toEqual([]);
    expect(rawColoursInConfig(config)).toEqual([]);
  });
});

describe('contrast', () => {
  it('agrees with the known ratios', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
    expect(contrast('#ffffff', '#767676')).toBeCloseTo(4.54, 2);
  });

  it('reads oklch as a browser does', () => {
    // oklch(0.628 0.2577 29.23) is pure red.
    expect(contrast('oklch(0.628 0.2577 29.23)', '#ff0000')).toBeCloseTo(1, 2);
    expect(contrast('oklch(1 0 0)', '#ffffff')).toBeCloseTo(1, 3);
  });

  it('refuses a colour it cannot read', () => {
    expect(() => contrast('rebeccapurple', '#ffffff')).toThrow('cannot read the colour');
  });
});

describe('contrastProblems', () => {
  const [neutral] = tokenSets();

  const change = (name: string, value: string): TokenSet => ({
    name: 'x',
    tokens: new Map([...(neutral?.tokens ?? []), [name, value]]),
  });

  it('reports text that is too faint, with its ratio', () => {
    expect(contrastProblems(change('muted', 'oklch(0.45 0.01 165)')).join('\n')).toMatch(
      /x: muted on bg is \d\.\d\d:1, needs 4\.5:1/u,
    );
  });

  it('reports a control border that cannot be seen', () => {
    expect(contrastProblems(change('control', 'oklch(0.33 0.01 165)')).join('\n')).toMatch(
      /x: control on bg is .* needs 3:1/u,
    );
  });

  it.each(['#ff0000', 'rgb(255 0 0)', 'red', 'var(--other)'])(
    'reports the token %s that is in no pairing',
    (value) => {
      expect(contrastProblems(change('danger', value))).toEqual([
        'x: --docs-danger is in no pairing of contrast.ts',
      ]);
    },
  );

  it('checks the open menu button of a phone in both themes', () => {
    const [, day] = tokenSets();
    const grey = '#555555';
    const byDay = { name: 'day', tokens: new Map([...(day?.tokens ?? []), ['line', grey]]) };

    expect(contrastProblems(change('text', grey)).join()).toContain('x: bg on text is');
    expect(contrastProblems(byDay).join()).toContain('day: strong on line is');
  });
});

describe('rawColours', () => {
  it.each([
    ['a { color: red; }', 'red'],
    ['a { border: 1px solid #ABC }', '#abc'],
    ['a { background: rgb(1 2 3 / 50%); }', 'rgb(1 2 3 / 50%)'],
    ['a { background: color-mix(in oklab, var(--a), var(--b)); }', 'color-mix'],
    ['@media print { a { color: CanvasText; } }', 'canvastext'],
    [':root { --sl-color-text: oklch(0.5 0.1 100); }', 'oklch(0.5 0.1 100)'],
    ['html { --docs-bg: tan; }', 'tan'],
    ['a { color: var(--docs-text, black); }', 'black'],
    ['a { color: var(--sl-color-orange); }', '--sl-color-orange'],
    ['a { border: 1px solid var( --sl-color-gray-5 ); }', '--sl-color-gray-5'],
  ])('finds the colour in %s', (css, colour) => {
    expect(rawColours(css).join()).toContain(colour);
  });

  it('leaves tokens, comments, names and keywords alone', () => {
    const css = [
      ':root { --docs-bg: oklch(0.5 0.1 100); --docs-text: red; }',
      ':root { --sl-color-text: var(--docs-text); }',
      '/* a { color: red; } */ .red:hover { color: var(--docs-red); }',
      "a { color: currentColor; background: transparent; transition: color 1s; font: 'Tan'; }",
    ].join('\n');

    expect(rawColours(css)).toEqual([]);
  });

  it.each([
    '<style>a { color: red; }</style>',
    '<p style="color: red">x</p>',
    "<p style={{ color: 'red' }}>x</p>",
    '<svg><path fill="red" /></svg>',
  ])('finds the colour in the markup %s', (markup) => {
    expect(rawColoursInMarkup(markup)).toEqual(['red']);
  });
});

describe('rawColoursInConfig', () => {
  it.each([
    ["{ codeBackground: '#112233' }", '#112233'],
    ['{ borderColor: "tomato" }', 'tomato'],
    ['{ borderColor: `rgb(1 2 3 / 50%)` }', 'rgb(1 2 3 / 50%)'],
    ["{ uiSelectionBackground: 'var(--sl-color-accent)' }", '--sl-color-accent'],
    ["{ tag: 'style', content: 'a{color:red}' }", 'red'],
  ])('finds the colour in %s', (source, colour) => {
    expect(rawColoursInConfig(source)).toEqual([colour]);
  });

  it('leaves tokens, prose, paths and comments alone', () => {
    const source = [
      "// Not 'red'.",
      "title: 'Red', href: 'https://acme.dev/red/#fade', themes: ['github-light'],",
      "codeBackground: 'var(--docs-code-bg)', scope: '@acme/red',",
    ].join('\n');

    expect(rawColoursInConfig(source)).toEqual([]);
  });
});

describe('codeContrastProblems', () => {
  const sets = tokenSets().slice(0, 2);
  const code = (dark: string, light: string) => `<span style="--0:${dark};--1:${light}">x</span>`;

  it('passes colours that are readable in both themes', () => {
    expect(codeContrastProblems(code('#ffffff', '#000000'), sets)).toEqual([]);
  });

  it('holds each colour to the theme it is used in', () => {
    expect(codeContrastProblems(code('#333333', '#dddddd'), sets).join('\n')).toMatch(
      /^neutral dark: code colour #333333 is .*\nneutral light: code colour #dddddd is /u,
    );
  });

  it('fails when the pages hold no highlighted code', () => {
    expect(codeContrastProblems('<p>none</p>', sets)).toEqual([
      'no highlighted code found in the built pages',
    ]);
  });
});

describe('themes', () => {
  it('lets a later sheet win, and day fall back to night', () => {
    const { dark, light } = themes([
      ":root { --docs-a: #111111; --docs-b: #222222; } :root[data-theme='light'] { --docs-a: #eeeeee; }",
      ':root { --docs-b: #333333; } /* :root { --docs-b: #444444; } */',
    ]);

    expect([dark.get('a'), dark.get('b')]).toEqual(['#111111', '#333333']);
    expect([light.get('a'), light.get('b')]).toEqual(['#eeeeee', '#333333']);
  });
});
