/**
 * Holds the colour tokens to WCAG AA: 4.5:1 for text, 3:1 for what a control needs to be seen
 * and used. It runs on every token set in both themes, and it fails on a colour nobody listed
 * here, so a new token cannot go unchecked.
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
  // Filled controls: the skip link and the primary button.
  { min: TEXT, colours: ['bg'], grounds: ['accent', 'strong'] },
  // Borders of controls, and the focus ring wherever it can appear.
  { min: CONTROL, colours: ['control'], grounds: ['bg', 'surface', 'code-bg'] },
  { min: CONTROL, colours: ['accent'], grounds: ['bg', 'surface', 'selected', 'caution-bg'] },
];

/** Only separates one thing from another, which WCAG 1.4.11 leaves free. */
const DECORATIVE = ['line'];

/** The `--docs-*` tokens of the stylesheets in cascade order, for each theme. */
export function themes(sheets: readonly string[]): { dark: Tokens; light: Tokens } {
  const dark = new Map<string, string>();
  const day = new Map<string, string>();

  for (const sheet of sheets) {
    const css = sheet.replace(/\/\*[\s\S]*?\*\//gu, '');

    for (const [, selector = '', body = ''] of css.matchAll(/(:root[^{]*)\{([^}]*)\}/gu)) {
      const theme = selector.includes("[data-theme='light']") ? day : dark;

      for (const [, name = '', value = ''] of body.matchAll(/--docs-([\w-]+):\s*([^;]+);/gu)) {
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
  const known = new Set([...PAIRINGS.flatMap((p) => [...p.colours, ...p.grounds]), ...DECORATIVE]);

  const unlisted = [...tokens]
    .filter(([name, value]) => /^(?:oklch\(|#)/u.test(value) && !known.has(name))
    .map(([name]) => `${title}: --docs-${name} is in no pairing of contrast.ts`);

  const weak = measure(tokenSet)
    .filter(({ ratio, min }) => ratio < min)
    .map(({ pair, ratio, min }) => `${title}: ${pair} is ${ratio.toFixed(2)}:1, needs ${min}:1`);

  return [...unlisted, ...weak];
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
  for (const tokenSet of tokenSets()) {
    console.log(`\n${tokenSet.name}`);

    for (const { pair, ratio, min } of measure(tokenSet)) {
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
