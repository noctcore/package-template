// The entry points the API pages are generated from: every export of every package, read from
// the same list the API reports use, so a new export gets a page without a second list.
//
// TypeDoc names a page after its module. Each entry is therefore a small generated file that
// carries the import specifier as its `@module` name and re-exports the package's source, so
// the site builds without building the packages first.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allApiEntries } from '../scripts/api-entries';
import { workspacePackages } from '../scripts/package-tarballs';

const ENTRIES = fileURLToPath(new URL('./.astro/typedoc/', import.meta.url));

function slashed(path: string): string {
  return path.split(sep).join('/');
}

/** Writes the entry files and returns their paths, with `/` on Windows too: TypeDoc reads globs. */
export function writeApiEntries(): string[] {
  const packages = workspacePackages();

  rmSync(ENTRIES, { recursive: true, force: true });
  mkdirSync(ENTRIES, { recursive: true });

  return allApiEntries(packages).map((entry) => {
    const pkg = packages.find(({ manifest }) => manifest.name === entry.npmName);

    if (!pkg) throw new Error(`no workspace package is named ${entry.npmName}`);

    const source = join(pkg.dir, 'src', basename(entry.esm, '.js'));
    const file = join(ENTRIES, `${entry.pkg}.${entry.name}.ts`);
    const specifier = slashed(relative(ENTRIES, source));

    writeFileSync(
      file,
      `/** @module ${entry.npmName}${entry.key.slice(1)} */\nexport * from '${specifier}';\n`,
    );

    return slashed(file);
  });
}
