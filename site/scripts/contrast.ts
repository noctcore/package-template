/**
 * Holds the colour tokens to WCAG AA: 4.5:1 for text, 3:1 for what a control needs to be seen
 * and used.
 *
 * Covered: every pairing listed below, in every token set and both themes. A token in no pairing
 * fails. So does a colour from anywhere but a token: one written into the CSS, the Astro and MDX
 * files or astro.config.ts, and one of Starlight's own `--sl-color-*` read there directly.
 *
 * Not covered: where a token is used. A listed token in a role no pairing has, such as the line
 * colour on text, passes, so a new use of a token needs its pairing added by hand. Neither are
 * the colours Starlight sets and theme.css does not map to a token, nor `opacity`.
 *
 *   bun scripts/contrast.ts
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const STYLES = fileURLToPath(new URL('../src/styles/', import.meta.url));

type Tokens = ReadonlyMap<string, string>;
type Rgb = readonly [number, number, number];

export interface TokenSet {
  readonly name: string;
  readonly tokens: Tokens;
}

interface Pairing {
  readonly min: number;
  readonly colours: readonly string[];
  readonly grounds: readonly string[];
}

const TEXT = 4.5;
const CONTROL = 3;

export const PAIRINGS: readonly Pairing[] = [
  // Reading text, links and their hover state on the page, a raised surface and code.
  {
    min: TEXT,
    colours: ['strong', 'text', 'muted', 'accent', 'accent-hover'],
    grounds: ['bg', 'surface', 'code-bg'],
  },
  // The current page, a hovered chip and a selected search result.
  { min: TEXT, colours: ['strong', 'text', 'muted', 'accent'], grounds: ['selected'] },
  // A caution: its title, text, links and the notes under an entry.
  {
    min: TEXT,
    colours: ['caution', 'strong', 'text', 'muted', 'accent', 'accent-hover'],
    grounds: ['caution-bg'],
  },
  // Filled controls: the skip link, and the menu button of a phone, closed and open at night.
  { min: TEXT, colours: ['bg'], grounds: ['accent', 'strong', 'text'] },
  // The same button open by day. Starlight fills it with the grey that is the line colour here.
  { min: TEXT, colours: ['strong'], grounds: ['line'] },
  // Borders of controls, and the focus ring wherever it can appear.
  { min: CONTROL, colours: ['control'], grounds: ['bg', 'surface', 'code-bg'] },
  { min: CONTROL, colours: ['accent'], grounds: ['bg', 'surface', 'selected', 'caution-bg'] },
];

/** The tokens that are no colour. Every other token has to be in a pairing. */
const NOT_COLOURS = ['font', 'font-mono', 'heading-weight', 'heading-tracking', 'radius'];

const TOKEN_BLOCK = /(:root[^{]*)\{([^}]*)\}/gu;
const TOKEN = /--docs-([\w-]+):\s*([^;]+);/gu;

function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//gu, '');
}

/** The `--docs-*` tokens of the stylesheets in cascade order, for each theme. */
export function themes(sheets: readonly string[]): { dark: Tokens; light: Tokens } {
  const dark = new Map<string, string>();
  const day = new Map<string, string>();

  for (const sheet of sheets) {
    for (const [, selector = '', body = ''] of withoutComments(sheet).matchAll(TOKEN_BLOCK)) {
      const theme = selector.includes("[data-theme='light']") ? day : dark;

      for (const [, name = '', value = ''] of body.matchAll(TOKEN)) {
        theme.set(name, value.trim());
      }
    }
  }

  return { dark, light: new Map([...dark, ...day]) };
}

/** `oklch(L C H)` or `#rrggbb` to linear sRGB, clipped to what a screen can show. */
export function toLinearRgb(colour: string): Rgb {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(colour);

  if (hex) {
    const [r = 0, g = 0, b = 0] = hex.slice(1).map((pair) => {
      const c = parseInt(pair, 16) / 255;

      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });

    return [r, g, b];
  }

  const oklch = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/u.exec(colour);

  if (!oklch) throw new Error(`cannot read the colour "${colour}"; write oklch(L C H) or #rrggbb`);

  const [L = 0, C = 0, H = 0] = oklch.slice(1).map(Number);
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  // The OKLab matrices: https://bottosson.github.io/posts/oklab/
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clip = (c: number) => Math.min(1, Math.max(0, c));

  return [
    clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

function luminance(colour: string): number {
  const [r, g, b] = toLinearRgb(colour);

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG contrast ratio of two colours, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);

  return (light + 0.05) / (dark + 0.05);
}

/** The value of one colour token. */
export function colourOf(tokenSet: TokenSet, name: string): string {
  const value = tokenSet.tokens.get(name);

  if (value === undefined) throw new Error(`${tokenSet.name}: no token --docs-${name}`);

  return value;
}

export interface Measured {
  readonly pair: string;
  readonly ratio: number;
  readonly min: number;
}

export function measure(tokenSet: TokenSet): Measured[] {
  return PAIRINGS.flatMap(({ min, colours, grounds }) =>
    grounds.flatMap((ground) =>
      colours.map((colour) => ({
        pair: `${colour} on ${ground}`,
        ratio: contrast(colourOf(tokenSet, colour), colourOf(tokenSet, ground)),
        min,
      })),
    ),
  );
}

/** What is wrong with one token set in one theme, one line each. */
export function contrastProblems(tokenSet: TokenSet): string[] {
  const { name: title, tokens } = tokenSet;
  const known = new Set([...PAIRINGS.flatMap((p) => [...p.colours, ...p.grounds]), ...NOT_COLOURS]);

  const unlisted = [...tokens.keys()]
    .filter((name) => !known.has(name))
    .map((name) => `${title}: --docs-${name} is in no pairing of contrast.ts`);

  const weak = measure(tokenSet)
    .filter(({ ratio, min }) => ratio < min)
    .map(({ pair, ratio, min }) => `${title}: ${pair} is ${ratio.toFixed(2)}:1, needs ${min}:1`);

  return [...unlisted, ...weak];
}

const COLOUR_FUNCTION =
  /(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark|device-cmyk)\(/iu;

/** These two add no colour of their own. */
const NO_COLOUR = new Set(['transparent', 'currentcolor']);

function coloursIn(value: string): string[] {
  const starlight = [...value.matchAll(/var\(\s*(--sl-color-[\w-]+)/gu)].map(
    ([, name = '']) => name,
  );

  const plain = value.replace(/var\(\s*--[\w-]+|url\([^)]*\)|"[^"]*"|'[^']*'/gu, ' ');

  const words = [...plain.matchAll(/#[\da-f]{3,8}\b|(?<![\w-])[a-z]+(?![\w(-])/giu)]
    .map(([word]) => word.toLowerCase())
    .filter((word) => !NO_COLOUR.has(word) && Bun.color(word, 'css') !== null);

  return [...starlight, ...(COLOUR_FUNCTION.test(plain) ? [plain.trim()] : []), ...words];
}

/**
 * Colours in a stylesheet that are not the value of a `--docs-*` token in a `:root` block, and
 * Starlight's own, which no pairing measures.
 */
export function rawColours(css: string): string[] {
  const rest = withoutComments(css).replace(TOKEN_BLOCK, (block) => block.replace(TOKEN, ''));

  return [...rest.matchAll(/[\w-]+\s*:\s*([^;{}]+)(?=[;}])/gu)].flatMap(([, value = '']) =>
    coloursIn(value),
  );
}

/** The same for an Astro or MDX file: its style blocks, style attributes and SVG paints. */
export function rawColoursInMarkup(source: string): string[] {
  const blocks = [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gu)];

  const styles = [...source.matchAll(/\bstyle=(?:"([^"]*)"|'([^']*)'|\{+([^}]*)\})/gu)].map(
    ([, double = '', single = '', object = '']) =>
      `x{${double}${single}${object.replace(/["'`]/gu, '').replaceAll(',', ';')};}`,
  );

  const paints = [
    ...source.matchAll(/\b(?:fill|stroke|color|stop-color|bgcolor)=["']([^"']*)["']/giu),
  ].map(([, value = '']) => `x{x:${value};}`);

  return [...blocks.map(([, css = '']) => css), ...styles, ...paints].flatMap(rawColours);
}

/** Settings that hold words for a reader, where "Red" is no colour. */
const PROSE = new Set(['title', 'label', 'name', 'description']);

/** The same for astro.config.ts: its strings, except prose, paths and package names. */
export function rawColoursInConfig(source: string): string[] {
  const code = source.replace(/^\s*\/\/.*$/gmu, '');

  return [...code.matchAll(/(?:(\w+):\s*)?(?:'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`)/gu)]
    .filter(([, key = '']) => !PROSE.has(key))
    .map(([, , single, double, template]) => single ?? double ?? template ?? '')
    .filter((text) => !/^[^\s()]*\/[^\s()]*$/u.test(text))
    .flatMap(coloursIn);
}

/**
 * The highlighter writes its colours into the page: `--0` for night and `--1` for day, in the
 * order of the themes in astro.config.ts. Each has to be readable on the code ground.
 */
export function codeContrastProblems(html: string, sets: readonly TokenSet[]): string[] {
  const used = (index: number) =>
    new Set([...html.matchAll(new RegExp(`--${index}:(#[0-9a-f]{6})\\b`, 'giu'))].map((m) => m[1]));

  const [night, day] = [used(0), used(1)];

  // Finding nothing means the highlighter changed its output, not that all is well.
  if (night.size === 0 || day.size === 0) return ['no highlighted code found in the built pages'];

  return sets.flatMap((tokenSet) => {
    const ground = colourOf(tokenSet, 'code-bg');

    return [...(tokenSet.name.endsWith('light') ? day : night)]
      .filter((colour = '') => contrast(colour, ground) < TEXT)
      .map(
        (colour = '') =>
          `${tokenSet.name}: code colour ${colour} is ${contrast(colour, ground).toFixed(2)}:1 on code-bg`,
      );
  });
}

/**
 * Each token set as the site loads it: `tokens.css` alone, and with every other `tokens.*.css`
 * on top of it.
 */
export function tokenSets(): TokenSet[] {
  const read = (file: string) => readFileSync(`${STYLES}${file}`, 'utf8');
  const profiles = readdirSync(STYLES).filter((file) => /^tokens\..+\.css$/u.test(file));
  const base = read('tokens.css');

  return [
    { name: 'neutral', sheets: [base] },
    ...profiles.map((file) => ({
      name: file.split('.')[1] ?? file,
      sheets: [base, read(file)],
    })),
  ].flatMap(({ name, sheets }) => {
    const { dark, light } = themes(sheets);

    return [
      { name: `${name} dark`, tokens: dark },
      { name: `${name} light`, tokens: light },
    ];
  });
}

if (import.meta.main) {
  for (const set of tokenSets()) {
    console.log(`\n${set.name}`);

    for (const { pair, ratio, min } of measure(set)) {
      console.log(`  ${ratio.toFixed(2).padStart(5)}:1  (needs ${min}:1)  ${pair}`);
    }
  }

  const problems = tokenSets().flatMap(contrastProblems);

  if (problems.length > 0) {
    console.error(`\ncontrast: ${problems.length} problem(s)\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }

  console.log('\ncontrast ok');
}
