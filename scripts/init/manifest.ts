/**
 * What each choice removes besides the marked blocks: whole files and JSON
 * keys. One list, so an option is described in one place.
 */
import type { Answers } from './answers.js';
import type { JsonPath } from './json.js';
import type { Option } from './markers.js';

const PACKAGE = 'packages/tplpkg';
const MANIFEST = `${PACKAGE}/package.json`;

/** The folder every extra package is copied from. */
export const EXTRA_SOURCE = 'template/package/';

/** Removed at the very end, after a clean scan. Never renamed and never scanned. */
export const OWN_FILES = [
  'scripts/init.ts',
  'scripts/init/',
  'scripts/generate/',
  '.github/workflows/template-generate.yml',
] as const;

/** Written again by the rebuild commands. */
export const REBUILT_FILES = ['CHANGELOG.md'] as const;

/** Whether `path` is one of `entries`. An entry with a slash at the end is a folder. */
export const isListed = (path: string, entries: readonly string[]) =>
  entries.some((entry) => (entry.endsWith('/') ? path.startsWith(entry) : path === entry));

export interface Removal {
  /** Files, and folders with a slash at the end. */
  readonly files: readonly string[];
  readonly json: readonly (readonly [file: string, path: JsonPath])[];
  /** Skipped when the template has no file in this folder. Everything else has to be there. */
  readonly partOf?: string;
}

const ALWAYS: Removal = {
  files: ['template/', 'docs/ARCHITECTURE.md', 'api/'],
  json: [['package.json', ['workspaces', 'template/package']]],
};

const NO_REDIS: Removal = {
  files: [`${PACKAGE}/src/redis.ts`, `${PACKAGE}/tests/integration/redis.int.test.ts`],
  json: [
    [MANIFEST, ['exports', './redis']],
    [MANIFEST, ['peerDependencies', 'ioredis']],
    [MANIFEST, ['peerDependenciesMeta', 'ioredis']],
    [MANIFEST, ['devDependencies', 'ioredis']],
    ['scripts/runtime-dependencies.json', ['@tplscope/tplpkg', 'peerDependencies', 'ioredis']],
  ],
};

const NO_POSTGRES: Removal = {
  files: [`${PACKAGE}/src/postgres.ts`, `${PACKAGE}/tests/integration/postgres.int.test.ts`],
  json: [
    [MANIFEST, ['exports', './postgres']],
    [MANIFEST, ['devDependencies', 'pg']],
    [MANIFEST, ['devDependencies', '@types/pg']],
  ],
};

const NO_SERVICES: Removal = {
  files: [
    'docker-compose.yml',
    '.env.example',
    `${PACKAGE}/vitest.integration.config.ts`,
    `${PACKAGE}/tests/integration/`,
    `${PACKAGE}/tests/support/services.ts`,
  ],
  json: [
    ['package.json', ['scripts', 'test:integration']],
    ['package.json', ['scripts', 'services:*']],
    [MANIFEST, ['scripts', 'test:integration']],
  ],
};

const NO_DOCS: Removal = {
  files: ['.github/workflows/docs.yml', 'scripts/docs-workflow.test.ts'],
  json: [],
};

const NO_SITE: Removal = {
  files: ['site/'],
  json: [
    ['package.json', ['workspaces', 'site']],
    ['package.json', ['scripts', 'docs:*']],
  ],
  partOf: 'site/',
};

const NO_NOCTCORE_LOOK: Removal = {
  files: ['site/src/styles/tokens.noctcore.css'],
  json: [
    ['site/package.json', ['dependencies', '@fontsource-variable/manrope']],
    ['site/package.json', ['dependencies', '@fontsource/dm-mono']],
  ],
  partOf: 'site/',
};

export function removalsFor({ services, docs, profile }: Answers): readonly Removal[] {
  return [
    ALWAYS,
    ...(services.includes('redis') ? [] : [NO_REDIS]),
    ...(services.includes('postgres') ? [] : [NO_POSTGRES]),
    ...(services.length === 0 ? [NO_SERVICES] : []),
    ...(docs === null ? [NO_DOCS, NO_SITE] : []),
    ...(profile === 'neutral' ? [NO_NOCTCORE_LOOK] : []),
  ];
}

/** The options that are on, for the marked blocks. */
export function optionsFor({ services, docs, profile }: Answers): ReadonlySet<Option> {
  return new Set<Option>([
    ...services,
    docs === null ? 'no-docs' : 'docs',
    ...(profile === 'noctcore' ? (['noctcore'] as const) : []),
  ]);
}
