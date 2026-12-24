// These run on the real files of the template, so a file that breaks the
// contract in docs/ARCHITECTURE.md fails here, in the pull request that adds it.
import { describe, expect, test } from 'bun:test';

import type { Answers } from './answers.js';
import { parseObject } from './json.js';
import { isListed, OWN_FILES } from './manifest.js';
import { compareTrees, planTree } from './plan.js';
import { leftovers } from './scan.js';
import { ANSWERS, template } from './support.js';
import { textOf as text, type ReadonlyTree } from './tree.js';

const YEAR = 2030;
const MANIFEST = 'packages/rate-limit/package.json';

const plan = (answers: Partial<Answers> = {}, from: ReadonlyTree = template) =>
  planTree(from, { ...ANSWERS, ...answers }, YEAR);

const json = (tree: ReadonlyTree, path: string) => parseObject(path, text(tree, path));

const LOOK = {
  '@fontsource-variable/manrope': '^5.0.0',
  '@fontsource/dm-mono': '^5.0.0',
};

/** The template with a site: the real one, or a small one when there is none. */
const withSite: ReadonlyTree = template.has('site/package.json')
  ? template
  : new Map([
      ...template,
      ['package.json', siteRoot()],
      [
        'site/package.json',
        JSON.stringify({ name: 'site', dependencies: { astro: '1', ...LOOK } }),
      ],
      ['site/src/styles/tokens.noctcore.css', "@import '@fontsource/dm-mono/400.css';"],
      [
        'site/astro.config.ts',
        "// tpl:if noctcore\n'./src/styles/tokens.noctcore.css',\n// tpl:end",
      ],
    ]);

function siteRoot(): string {
  const root = json(template, 'package.json');

  return JSON.stringify({
    ...root,
    workspaces: [...(root['workspaces'] as string[]), 'site'],
    scripts: { ...(root['scripts'] as object), 'docs:build': 'bun run --filter site docs:build' },
  });
}

const SETS: readonly [string, Partial<Answers>][] = [
  ['no services', {}],
  ['redis', { services: ['redis'] }],
  ['postgres', { services: ['postgres'], docs: null }],
  [
    'everything, no docs, two extras',
    {
      services: ['redis', 'postgres'],
      docs: null,
      profile: 'noctcore',
      extras: ['testing', 'cli'],
    },
  ],
];

describe.each(SETS)('%s', (_name, answers) => {
  const tree = plan(answers);
  const own = (path: string) => isListed(path, OWN_FILES);
  const generated = [...tree].filter(([path]) => !own(path));

  test('nothing of the template is left', () => {
    expect(leftovers(tree)).toEqual([]);

    // A placeholder the script does not know, and a link to the removed contract.
    const strays = generated.filter(
      ([, content]) =>
        typeof content === 'string' && /\btpl[a-z]|docs\/ARCHITECTURE/iu.test(content),
    );

    expect(strays.map(([path]) => path)).toEqual([]);
  });

  test('every script of the root and every entry of the package exists', () => {
    const { scripts } = json(tree, 'package.json') as { scripts: Record<string, string> };

    const called = Object.values(scripts).flatMap((script) =>
      [...script.matchAll(/bun run (?!--)([\w:-]+)/gu)].map((match) => match[1] ?? ''),
    );

    expect(called.filter((script) => !(script in scripts))).toEqual([]);

    const { exports } = json(tree, MANIFEST) as { exports: Record<string, unknown> };

    const missing = Object.keys(exports).filter((entry) => {
      const name = entry === '.' ? 'index' : entry.slice('./'.length);

      return name !== 'package.json' && !tree.has(`packages/rate-limit/src/${name}.ts`);
    });

    expect(missing).toEqual([]);
  });

  test('no address of the default docs site is left', () => {
    const wrong = generated.filter(
      ([, content]) => typeof content === 'string' && content.includes('acme-inc.github'),
    );

    expect(wrong.map(([path]) => path)).toEqual([]);
  });
});

describe('services', () => {
  test('none removes everything a service needs', () => {
    const tree = plan();
    const root = json(tree, 'package.json') as { scripts: Record<string, string> };
    const manifest = json(tree, MANIFEST);

    expect([...tree.keys()].filter((path) => /compose|\.env|integration/u.test(path))).toEqual([]);

    expect(Object.keys(root.scripts).filter((name) => /services|integration/u.test(name))).toEqual(
      [],
    );

    expect(root.scripts['gate']).toEndWith('bun run test');
    expect(manifest).not.toHaveProperty('peerDependencies');
    expect(manifest).not.toHaveProperty('peerDependenciesMeta');
    expect(text(tree, '.github/workflows/ci.yml')).not.toMatch(/services|REQUIRE/u);
  });

  test('one keeps its own part only', () => {
    const tree = plan({ services: ['postgres'] });
    const { devDependencies } = json(tree, MANIFEST);

    expect(tree.has('packages/rate-limit/src/postgres.ts')).toBe(true);
    expect(tree.has('packages/rate-limit/src/redis.ts')).toBe(false);
    expect(devDependencies).toHaveProperty('pg');
    expect(devDependencies).not.toHaveProperty('ioredis');
    expect(text(tree, 'docker-compose.yml')).not.toMatch(/redis:/u);
  });
});

describe('docs', () => {
  const TRAP = 'packages/rate-limit/tests/traps/T01-check-then-write.test.ts';

  test('on points at the address that was given', () => {
    const tree = plan();

    expect(json(tree, MANIFEST)['homepage']).toBe('https://docs.acme.dev/limits/');

    expect(json(tree, '.noctcore/release-notes.json')['site']).toBe('https://docs.acme.dev/limits');
    expect(text(tree, TRAP)).toContain('// Learn: https://docs.acme.dev/limits/learn/traps/#t1\n');
  });

  test('off points at the repository, and removes the site with all that serves it', () => {
    const tree = plan({ docs: null, extras: ['cli'] }, withSite);
    const root = json(tree, 'package.json');
    const home = 'https://github.com/Acme-Inc/rate-limit';

    expect(
      [...tree.keys()].filter((path) =>
        /^(?:site\/|\.github\/workflows\/docs|scripts\/docs-)/u.test(path),
      ),
    ).toEqual([]);

    expect(root['workspaces']).toEqual(['packages/*']);
    expect(Object.keys(root['scripts'] as object).filter((n) => n.startsWith('docs:'))).toEqual([]);
    expect(json(tree, MANIFEST)['homepage']).toBe(`${home}#readme`);
    expect(json(tree, 'packages/rate-limit-cli/package.json')['homepage']).toBe(`${home}#readme`);
    expect(json(tree, '.noctcore/release-notes.json')['site']).toBe(`${home}/tree/main`);

    expect(text(tree, TRAP)).toContain(
      `// Learn: ${home}/blob/main/packages/rate-limit/tests/traps/TRAPS.md\n`,
    );
  });

  test('a neutral site has nothing of the noctcore look', () => {
    const look = (tree: ReadonlyTree) =>
      [...tree]
        .filter(([path]) => path.startsWith('site/'))
        .filter(([path, content]) =>
          /tokens\.noctcore|manrope|dm.mono/iu.test(`${path}\n${String(content)}`),
        )
        .map(([path]) => path);

    expect(look(plan({}, withSite))).toEqual([]);
    expect(look(plan({ profile: 'noctcore' }, withSite))).toContain('site/package.json');
    expect([...plan({}, withSite).keys()]).toContain('site/package.json');
  });

  test('off refuses a link to the site outside a marked block', () => {
    const linked = new Map([
      ...template,
      ['a.md', 'x\nhttps://tplowner.github.io/tplpkg/changelog/'],
    ]);

    expect(() => plan({ docs: null }, linked)).toThrow('a.md:2');
    expect(() => plan({}, linked)).not.toThrow();
  });
});

describe('extra packages', () => {
  const labels =
    "'pkg: tplpkg':\n  - changed-files:\n      - any: ['packages/tplpkg/**']\n\nci: 1\n";

  const tree = plan(
    { extras: ['testing', 'cli'] },
    new Map([...template, ['.github/labeler.yml', labels]]),
  );

  const names = ['@acme/rate-limit', '@acme/rate-limit-testing', '@acme/rate-limit-cli'];

  test('each is a copy with its own name', () => {
    for (const suffix of ['testing', 'cli']) {
      const manifest = json(tree, `packages/rate-limit-${suffix}/package.json`);

      expect(manifest['name']).toBe(`@acme/rate-limit-${suffix}`);
      expect(manifest['private']).toBe(true);
      expect(tree.has(`packages/rate-limit-${suffix}/src/index.ts`)).toBe(true);
    }

    expect([...tree.keys()].filter((path) => path.startsWith('template/'))).toEqual([]);
  });

  test('each is in every list', () => {
    const notes = json(tree, '.noctcore/release-notes.json');

    expect(json(tree, '.changeset/config.json')['fixed']).toEqual([names]);
    expect(notes['packages']).toEqual(names);
    expect(notes['label']).toBe('`@acme/rate-limit*`');
    expect(Object.keys(json(tree, 'scripts/runtime-dependencies.json'))).toEqual(names);

    expect(text(tree, '.github/ISSUE_TEMPLATE/bug_report.yml')).toContain(
      names.map((name) => `        - '${name}'\n`).join(''),
    );

    expect(Object.keys(Bun.YAML.parse(text(tree, '.github/labeler.yml')) as object)).toEqual([
      'pkg: rate-limit',
      'pkg: rate-limit-testing',
      'pkg: rate-limit-cli',
      'ci',
    ]);

    expect(text(tree, '.github/labeler.yml')).toContain("['packages/rate-limit-cli/**']");
  });

  test('none leaves the lists alone', () => {
    expect(json(plan(), '.noctcore/release-notes.json')['label']).toBe('`@acme/rate-limit`');
  });
});

test('a name that YAML reads as something else stays a string', () => {
  const tree = plan({ scope: '123', name: 'null', owner: 'true', maintainer: '123' });

  const { updates } = Bun.YAML.parse(text(tree, '.github/dependabot.yml')) as {
    updates: { assignees: unknown }[];
  };

  expect(updates.map(({ assignees }) => assignees)).toEqual([['123'], ['123']]);
});

test('a part of the contract that is gone is an error, not a silent skip', () => {
  const missing = (path: string) => new Map([...template].filter(([other]) => other !== path));

  expect(() => plan({}, missing('packages/tplpkg/src/redis.ts'))).toThrow('redis.ts is missing');
  expect(() => plan({}, missing('template/LICENSE'))).toThrow('template/LICENSE');

  expect(() => plan({ extras: ['cli'] }, missing('.changeset/config.json'))).toThrow(
    '.changeset/config.json is missing',
  );
});

test('the licence and the readme are those of the new package', () => {
  const tree = plan();

  expect(text(tree, 'LICENSE')).toContain('Copyright (c) 2030 Jane Doe');
  expect(text(tree, 'README.md')).toContain('<h1>@acme/rate-limit</h1>');
});

test('the lockfile keeps every version, with an entry for each extra package', () => {
  const before = text(template, 'bun.lock');
  const lock = text(plan({ extras: ['testing', 'cli'] }), 'bun.lock');
  const versions = (from: string) => from.match(/"sha512-.*"/gu);

  expect(versions(lock)).toEqual(versions(before));
  expect(lock).toContain('"lockfileVersion": 2,');

  expect(lock.match(/@workspace:packages.*"/gu)).toEqual([
    '@workspace:packages/rate-limit"',
    '@workspace:packages/rate-limit-testing"',
    '@workspace:packages/rate-limit-cli"',
  ]);

  expect(lock).toContain('    "packages/rate-limit-cli": {\n      "name": "@acme/rate-limit-cli",');
});

test('changes are sorted into removed, created and changed', () => {
  const before = new Map([
    ['a', '1'],
    ['b', '1'],
    ['c', '1'],
  ]);

  const after = new Map([
    ['b', '2'],
    ['c', '1'],
    ['d', '1'],
  ]);

  expect(compareTrees(before, after)).toEqual({ removed: ['a'], created: ['d'], changed: ['b'] });
});
