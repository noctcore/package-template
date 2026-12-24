// RELEASING.md lists the files a package added later has to go into. This searches a planned
// package for them, so a file that starts to name the packages cannot be missing from that list.
import { expect, test } from 'bun:test';

import { isListed, OWN_FILES } from './manifest.js';
import { planTree } from './plan.js';
import { ANSWERS, template } from './support.js';
import { textOf } from './tree.js';

const tree = planTree(
  template,
  { ...ANSWERS, extras: ['testing'], services: ['redis', 'postgres'] },
  2030,
);

/** They name the first package and need nothing for another one. */
const FIRST_ONLY: Readonly<Record<string, string>> = {
  '.github/dependabot.yml': 'has a pattern for the others',
  '.github/workflows/changeset.yml': 'needs any one package for a trial entry',
  'scripts/docs-workflow.test.ts': 'has some paths as examples',
  'site/astro.config.ts': 'the site is about the first package',
};

/** Config and code that a person edits. Text only tells about a package, and tools write the rest. */
const edited = [...tree.keys()].filter(
  (path) =>
    !/^(?:packages|api)\/|\.mdx?$|^bun\.lock$/u.test(path) &&
    !isListed(path, OWN_FILES) &&
    typeof tree.get(path) === 'string',
);

const naming = (name: string) => {
  const pattern = new RegExp(`(?:@acme/|packages/|pkg: )${name}(?![\\w-])`, 'u');

  return edited.filter((path) => pattern.test(textOf(tree, path))).sort();
};

const section =
  /^### A package you add later\n[\s\S]*?(?=^2\. )/mu.exec(textOf(tree, 'RELEASING.md'))?.[0] ?? '';

const listed = [...section.matchAll(/`([^`\s]+\.(?:json|yml))`/gu)].map(([, path = '']) => path);

test('every file that names the first package is listed, or needs nothing', () => {
  expect(naming('rate-limit')).toEqual([...listed, ...Object.keys(FIRST_ONLY)].sort());
});

test('init puts an extra package into the same files', () => {
  expect(naming('rate-limit-testing')).toEqual([...listed].sort());
});
