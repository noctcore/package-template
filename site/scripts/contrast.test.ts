import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contrast, contrastProblems, themes, tokenSets, type TokenSet } from './contrast';

const STYLES = join(import.meta.dir, '..', 'src', 'styles');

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
    for (const file of readdirSync(STYLES).filter((name) => !name.startsWith('tokens'))) {
      const css = readFileSync(join(STYLES, file), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '');

      expect(css).not.toMatch(/:[^;{}]*(?:#[0-9a-f]{3}|\b(?:rgba?|hsla?|oklch|oklab|color-mix)\()/iu);
    }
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

  it('reports a colour that is in no pairing', () => {
    expect(contrastProblems(change('danger', '#ff0000'))).toEqual([
      'x: --docs-danger is in no pairing of contrast.ts',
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
