/**
 * Makes one package from the template and holds it to everything its own CI would:
 *
 *   bun scripts/generate/package.ts two-packages
 *
 * It works in a folder of its own and needs nothing installed in this repository. A
 * case with services starts them, and stops them at the end.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { caseNamed, flagsOf } from './cases.js';
import { leftoversIn } from './generated.js';
import { lintWorkflows } from './linters.js';
import {
  assertCommitted,
  bun,
  capture,
  commitAll,
  exportTemplate,
  git,
  main,
  type Variables,
} from './sandbox.js';
import { startServices } from './services.js';
import { removePlugins } from './without-plugins.js';

const one = caseNamed(process.argv[2]);

await main(`generate ${one.id}`, async (folder, step) => {
  const made = join(folder, 'made');
  const clone = join(folder, 'clone');
  let services: Variables = {};

  await step('init', () => {
    exportTemplate(made);
    bun(made, ['run', 'init', ...flagsOf(one)]);
    commitAll(made, 'chore(repo): run init');
  });

  // From here on only what was committed counts, as for everybody who clones it.
  await step('fresh clone, frozen install, lockfile drift', () => {
    git(folder, 'clone', '--quiet', made, clone);
    bun(clone, ['install', '--frozen-lockfile']);
    bun(clone, ['install', '--lockfile-only']);
    assertCommitted(clone, 'bun install --lockfile-only');
  });

  await step('actionlint and zizmor', () => lintWorkflows(clone, folder));

  try {
    if (one.services.length > 0)
      await step('services', () => {
        services = startServices(clone, folder);
      });

    await step('gate', () => {
      bun(clone, ['run', 'gate'], services);
      assertCommitted(clone, 'the gate');
    });
  } finally {
    // Never throws, which would hide why the gate failed.
    if (one.services.length > 0)
      capture(clone, process.execPath, ['run', 'services:down', '--volumes']);
  }

  await step('docs', () => {
    const wanted = one.docs !== 'none';

    if (existsSync(join(clone, 'site')) !== wanted)
      throw new Error(`there should be ${wanted ? 'a' : 'no'} docs site`);

    if (!wanted) return console.log('no docs site, as asked');

    bun(clone, ['run', 'docs:build']);
    assertCommitted(clone, 'docs:build');
  });

  await step('second leftover scan', () => {
    const leftovers = leftoversIn(clone, folder, one);

    if (leftovers.length > 0)
      throw new Error(`${leftovers.length} leftover(s) of the template:\n${leftovers.join('\n')}`);

    console.log('nothing of the template is left');
  });

  if (one.dropPlugins)
    await step('gate without the ESLint plugins, as the README says', () => {
      removePlugins(clone);
      bun(clone, ['run', 'gate']);
    });
});
