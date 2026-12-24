/** What a generated package is held to, by the case runner and by the planted failures. */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { PACKAGE, type Case } from './cases.js';
import { scanFolder, scanTarballs, type Identity } from './second-scan.js';

function identityOf({ docs, extras }: Case): Identity {
  const { scope, name, owner, description, holder } = PACKAGE;
  const folders = [name, ...extras.map((suffix) => `${name}-${suffix}`)];

  const homepages: Readonly<Record<string, string>> = {
    pages: `https://${owner}.github.io/${name}/`,
    none: `https://github.com/${owner}/${name}#readme`,
  };

  return {
    packages: Object.fromEntries(folders.map((folder) => [folder, `@${scope}/${folder}`])),
    description,
    holder,
    repository: `${owner}/${name}`,
    homepage: homepages[docs] ?? `${docs}/`,
  };
}

/** The second leftover scan: the folder as it is, and the tarballs. One line per leftover. */
export function leftoversIn(root: string, scratch: string, one: Case): readonly string[] {
  const tarballs = join(scratch, 'tarballs');

  mkdirSync(tarballs, { recursive: true });

  return [...scanFolder(root), ...scanTarballs(root, tarballs, identityOf(one))];
}
