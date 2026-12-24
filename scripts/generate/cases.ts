/**
 * The packages the template-generate workflow makes from the template. Its matrix
 * has one job for each, and workflow.test.ts holds both lists, so a case cannot go
 * missing unseen.
 */
export interface Case {
  readonly id: string;
  readonly os: 'ubuntu-24.04' | 'windows-latest';
  readonly extras: readonly string[];
  readonly services: readonly ('redis' | 'postgres')[];
  /** An address, `pages` for the default one, or `none`. */
  readonly docs: string;
  readonly profile: 'neutral' | 'noctcore';
  /** Whether the ESLint plugins go at the end, and the gate runs once more without them. */
  readonly dropPlugins: boolean;
}

const PLAIN = {
  os: 'ubuntu-24.04',
  extras: [],
  services: [],
  docs: 'pages',
  profile: 'neutral',
  dropPlugins: false,
} as const;

export const CASES: readonly Case[] = [
  { ...PLAIN, id: 'no-services' },
  { ...PLAIN, id: 'redis', services: ['redis'] },
  { ...PLAIN, id: 'postgres', services: ['postgres'] },
  {
    ...PLAIN,
    id: 'two-packages',
    extras: ['testing'],
    services: ['redis', 'postgres'],
    docs: 'https://docs.acme.dev/limits',
  },
  { ...PLAIN, id: 'no-docs', docs: 'none', dropPlugins: true },
  { ...PLAIN, id: 'noctcore', profile: 'noctcore' },
  { ...PLAIN, id: 'windows', os: 'windows-latest' },
];

/** The same for every case. The free text has the characters that files escape. */
export const PACKAGE = {
  scope: 'acme',
  name: 'rate-limit',
  description: 'Counts "calls" & more.',
  owner: 'acme',
  maintainer: 'jane',
  holder: "Jane O'Neil",
} as const;

const list = (items: readonly string[]) => (items.length === 0 ? 'none' : items.join(','));

/** The answers of a case, the way a person passes them to `bun run init`. */
export function flagsOf(
  { extras, services, docs, profile }: Case,
  other: Readonly<Record<string, string>> = {},
): readonly string[] {
  const answers = { ...PACKAGE, extras: list(extras), services: list(services), docs, profile };

  return Object.entries({ ...answers, ...other }).flatMap(([flag, value]) => [`--${flag}`, value]);
}

/** One case by its id. */
export function caseNamed(id: string | undefined): Case {
  const found = CASES.find((one) => one.id === id);

  if (!found) throw new Error(`name a case: ${CASES.map((one) => one.id).join(', ')}`);

  return found;
}
