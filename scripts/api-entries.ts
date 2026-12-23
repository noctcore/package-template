/**
 * The entry points `api-snapshot.ts` reports on, read from the `exports` of
 * each package.
 *
 * A hand-written list is the trap: a new subpath export that nobody adds to it
 * ships with no snapshot, and nothing says so.
 */
import { basename, join } from 'node:path';

import type { WorkspacePackage } from './package-tarballs.js';

export interface ApiEntry {
  /** The package's folder name. */
  readonly pkg: string;
  readonly npmName: string;
  /** The key in `exports`, such as `./redis`. */
  readonly key: string;
  /** `index` for `.`, otherwise the subpath with its slashes as dots. */
  readonly name: string;
  readonly exports: unknown;
  /** Absolute paths of the built files. No `cjs` and `dcts` means ES module only. */
  readonly esm: string;
  readonly dts: string;
  readonly cjs: string | undefined;
  readonly dcts: string | undefined;
}

interface Condition {
  readonly types?: string;
  readonly default?: string;
}

/** The entry points of one package. Throws on an export it cannot report on. */
export function apiEntries({ dir, manifest }: WorkspacePackage): ApiEntry[] {
  const targets = Object.entries(manifest.exports ?? {}).filter(
    ([key]) => key !== './package.json',
  );

  if (targets.length === 0) throw new Error(`${manifest.name} exports no entry point`);

  return targets.map(([key, target]) => {
    const { import: esm, require: cjs } = target as {
      readonly import?: Condition;
      readonly require?: Condition;
    };

    const incomplete = cjs !== undefined && (!cjs.types || !cjs.default);

    // A pattern (`./*`) or a plain string has no declarations to report on, and
    // skipping it would hide exactly what this check exists for.
    if (key.includes('*') || !esm?.types || !esm.default || incomplete) {
      throw new Error(
        `${manifest.name}: export "${key}" needs "types" and "default" under each condition`,
      );
    }

    return {
      pkg: basename(dir),
      npmName: manifest.name,
      key,
      name: key === '.' ? 'index' : key.slice(2).replaceAll('/', '.'),
      exports: manifest.exports,
      esm: join(dir, esm.default),
      dts: join(dir, esm.types),
      cjs: cjs?.default === undefined ? undefined : join(dir, cjs.default),
      dcts: cjs?.types === undefined ? undefined : join(dir, cjs.types),
    };
  });
}

/** The report's file name in `api/`. */
export function reportFile(entry: Pick<ApiEntry, 'pkg' | 'name'>): string {
  return `${entry.pkg}.${entry.name}.api.txt`;
}

/**
 * Every entry point of every package. Two that share a report name throw: one
 * would overwrite the other, and its API would go unchecked. Case is ignored,
 * because the file systems of macOS and Windows ignore it.
 */
export function allApiEntries(packages: readonly WorkspacePackage[]): ApiEntry[] {
  const entries = packages.flatMap(apiEntries);
  const byReport = new Map<string, ApiEntry>();

  for (const entry of entries) {
    const report = reportFile(entry).toLowerCase();
    const other = byReport.get(report);

    if (other) {
      throw new Error(
        `${other.npmName} "${other.key}" and ${entry.npmName} "${entry.key}" both report to ` +
          `api/${reportFile(entry)}; rename one of the exports`,
      );
    }

    byReport.set(report, entry);
  }

  return entries;
}

/** Reports in `api/` that no entry point writes any more. */
export function staleReports(entries: readonly ApiEntry[], files: readonly string[]): string[] {
  const current = new Set(entries.map(reportFile));

  return files.filter((file) => file.endsWith('.api.txt') && !current.has(file));
}
