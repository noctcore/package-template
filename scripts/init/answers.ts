/**
 * The questions. Each one is also a flag with the same name, and both ways go
 * through the same `parse`, so they give the same answers.
 */
import {
  docsUrlProblem,
  freeTextProblem,
  loginProblem,
  packageNameProblem,
  scopeProblem,
  suffixProblem,
} from './names.js';

export type Service = 'redis' | 'postgres';

export interface Answers {
  readonly scope: string;
  readonly name: string;
  readonly description: string;
  readonly owner: string;
  readonly maintainer: string;
  readonly holder: string;
  readonly extras: readonly string[];
  readonly services: readonly Service[];
  /** The docs URL, or null for no docs site. */
  readonly docs: string | null;
  readonly profile: 'neutral' | 'noctcore';
}

/** What was typed, by question name, trimmed and already checked. */
export type RawAnswers = Readonly<Record<string, string>>;

export interface Question {
  readonly flag: keyof Answers;
  readonly text: string;
  /** Offered at the prompt. A flag never falls back to it. */
  readonly fallback?: (raw: RawAnswers) => string;
  readonly problem: (value: string, raw: RawAnswers) => string | undefined;
}

const NONE = 'none';
const PAGES = 'pages';
const SERVICES: readonly Service[] = ['redis', 'postgres'];

const listOf = (value: string) => (value === NONE ? [] : value.split(',').map((x) => x.trim()));

const isService = (value: string): value is Service =>
  SERVICES.some((service) => service === value);

function firstProblem(
  items: readonly string[],
  problem: (item: string) => string | undefined,
): string | undefined {
  if (new Set(items).size !== items.length) return 'lists the same thing twice';

  for (const item of items) {
    const found = problem(item);

    if (found !== undefined) return `"${item}" ${found}`;
  }

  return undefined;
}

export const QUESTIONS: readonly Question[] = [
  { flag: 'scope', text: 'npm scope, without the @', problem: scopeProblem },
  {
    flag: 'name',
    text: 'package name, also the repository name',
    problem: packageNameProblem,
  },
  { flag: 'description', text: 'description, one sentence', problem: freeTextProblem },
  {
    flag: 'owner',
    text: 'GitHub owner of the repository',
    fallback: (raw) => raw['scope'] ?? '',
    problem: loginProblem,
  },
  {
    flag: 'maintainer',
    text: 'GitHub login of the maintainer',
    fallback: (raw) => raw['owner'] ?? '',
    problem: loginProblem,
  },
  {
    flag: 'holder',
    text: 'licence holder',
    fallback: (raw) => raw['maintainer'] ?? '',
    problem: freeTextProblem,
  },
  {
    flag: 'extras',
    text: 'extra packages, as suffixes with commas (testing,cli), or none',
    fallback: () => NONE,
    problem: (value) => firstProblem(listOf(value), suffixProblem),
  },
  {
    flag: 'services',
    text: 'services: none, redis, postgres or redis,postgres',
    fallback: () => NONE,
    problem: (value) =>
      firstProblem(listOf(value), (item) =>
        isService(item) ? undefined : 'is not redis or postgres',
      ),
  },
  {
    flag: 'docs',
    text: 'docs site: its https address, pages for <owner>.github.io/<name>, or none',
    fallback: () => PAGES,
    problem: (value) => (value === NONE || value === PAGES ? undefined : docsUrlProblem(value)),
  },
  {
    flag: 'profile',
    text: 'profile: neutral or noctcore',
    fallback: () => 'neutral',
    problem: (value) =>
      value === 'neutral' || value === 'noctcore' ? undefined : 'is not neutral or noctcore',
  },
];

function checked(question: Question, value: string, raw: RawAnswers): string | undefined {
  return value === '' ? 'is empty' : question.problem(value, raw);
}

function docsUrl({ docs, owner, name }: RawAnswers): string | null {
  if (docs === NONE) return null;
  if (docs === PAGES) return `https://${owner?.toLowerCase()}.github.io/${name}`;

  return docs ?? null;
}

function toAnswers(raw: RawAnswers): Answers {
  const text = (flag: keyof Answers) => raw[flag] ?? '';
  const chosen = listOf(text('services'));

  return {
    scope: text('scope'),
    name: text('name'),
    description: /[.!?]$/u.test(text('description'))
      ? text('description')
      : `${text('description')}.`,
    owner: text('owner'),
    maintainer: text('maintainer'),
    holder: text('holder'),
    extras: listOf(text('extras')),
    services: SERVICES.filter((service) => chosen.includes(service)),
    docs: docsUrl(raw),
    profile: text('profile') === 'noctcore' ? 'noctcore' : 'neutral',
  };
}

export interface Prompt {
  ask(text: string): Promise<string>;
  say(text: string): void;
}

async function askUntilValid(question: Question, raw: RawAnswers, prompt: Prompt): Promise<string> {
  const fallback = question.fallback?.(raw) ?? '';
  const hint = fallback === '' ? '' : ` (${fallback})`;

  for (;;) {
    const typed = (await prompt.ask(`${question.text}${hint}: `)).trim();
    const value = typed === '' ? fallback : typed;
    const problem = checked(question, value, raw);

    if (problem === undefined) return value;

    prompt.say(`  ${question.flag} ${problem}`);
  }
}

/**
 * The answers from the flags, and from the prompt for every flag that is not
 * there. Without a prompt a missing flag is an error that names it.
 */
export async function collectAnswers(
  flags: Readonly<Record<string, string | undefined>>,
  prompt: Prompt | undefined,
): Promise<Answers> {
  const raw: Record<string, string> = {};
  const problems: string[] = [];

  // Every flag is checked before the first question is asked.
  for (const question of QUESTIONS) {
    const value = flags[question.flag]?.trim();

    if (value === undefined) {
      if (!prompt) problems.push(`--${question.flag} is missing (${question.text})`);

      continue;
    }

    const problem = checked(question, value, raw);

    if (problem !== undefined) problems.push(`--${question.flag} ${problem}`);

    raw[question.flag] = value;
  }

  if (problems.length > 0) throw new Error(problems.join('\n'));

  if (prompt)
    for (const question of QUESTIONS)
      raw[question.flag] ??= await askUntilValid(question, raw, prompt);

  return toAnswers(raw);
}
