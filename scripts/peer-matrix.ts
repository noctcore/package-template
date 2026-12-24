/**
 * Moves the dev dependencies to the oldest or the newest version every peer range
 * allows, so CI can prove the ranges the packages publish.
 *
 *   bun scripts/peer-matrix.ts floor        # each peer at the lower bound of its range
 *   bun scripts/peer-matrix.ts latest       # each peer at the newest version its range allows
 *   bun scripts/peer-matrix.ts show floor   # what is installed; fails when it is not the floor
 *   bun scripts/peer-matrix.ts show latest  # what is installed
 *
 * The peers are read from `packages/*`, so there is no list to keep. A peer that
 * is another package of this repository is left alone.
 *
 * `floor` and `latest` edit package.json files. Run them in a checkout that is
 * thrown away, then `bun install` without a frozen lockfile.
 *
 * `latest` writes the peer range itself and runs `bun update` for the peers only,
 * because a lockfile that satisfies the range would keep the pinned version. Every
 * other dependency stays as bun.lock has it. bun picks the newest release that is
 * at least `minimumReleaseAge` old.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Target = 'floor' | 'latest';

interface Manifest {
  name: string;
  peerDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

interface Package {
  dir: string;
  manifest: Manifest;
}

function packages(root: string): Package[] {
  return readdirSync(join(root, 'packages'))
    .sort()
    .map((folder) => {
      const dir = join(root, 'packages', folder);
      const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest;

      return { dir, manifest };
    });
}

/** The lower bound of a range such as `>=5.4.0 <7` or `^5.4.0`. */
export function lowerBound(name: string, range: string): string {
  const match = /^(?:>=\s*|\^|~)?(\d+\.\d+\.\d+)(?:\s|$)/u.exec(range);

  if (!match?.[1]) throw new Error(`${name}: cannot read a lower bound from "${range}"`);

  return match[1];
}

/** The peer ranges one package declares, without the repository's own packages. */
function peersOf({ manifest }: Package, all: readonly Package[]): [string, string][] {
  const own = new Set(all.map((entry) => entry.manifest.name));

  return Object.entries(manifest.peerDependencies ?? {}).filter(([name]) => !own.has(name));
}

/** Runs bun with `args` in `cwd`, and throws when it fails. */
export type RunBun = (cwd: string, args: string[]) => void;

const runBun: RunBun = (cwd, args) => {
  const result = spawnSync(process.execPath, args, { cwd, stdio: 'inherit' });

  if (result.status !== 0) throw new Error(`bun ${args.join(' ')} failed in ${cwd}`);
};

/** Rewrites the manifests under `root` for one target. */
export function applyTarget(
  root: string,
  target: Target,
  log: (line: string) => void = console.log,
  bun: RunBun = runBun,
): void {
  const all = packages(root);
  const wanted = new Map<string, string>();

  for (const entry of all) {
    for (const [name, range] of peersOf(entry, all)) {
      const spec = target === 'floor' ? lowerBound(name, range) : range;
      const other = wanted.get(name);

      // One install cannot hold two floors, and a silent pick would leave one untested.
      if (other !== undefined && other !== spec)
        throw new Error(`${name}: packages declare different ranges ("${other}" and "${spec}")`);

      wanted.set(name, spec);
    }
  }

  for (const { dir, manifest } of all) {
    for (const section of ['dependencies', 'devDependencies'] as const) {
      const deps = manifest[section] ?? {};

      for (const [name, spec] of wanted) {
        if (!(name in deps)) continue;

        log(`${manifest.name}: ${name} ${deps[name]} -> ${spec}`);
        deps[name] = spec;
      }
    }

    writeFileSync(join(dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  }

  if (target === 'floor') return;

  bun(root, ['install']);

  for (const { dir, manifest } of all) {
    const declared = { ...manifest.dependencies, ...manifest.devDependencies };
    const peers = [...wanted.keys()].filter((name) => name in declared);

    if (peers.length > 0) bun(dir, ['update', ...peers]);
  }
}

/** The version of `name` a package in `dir` resolves. */
function installed(root: string, dir: string, name: string): string | undefined {
  const file = [dir, root]
    .map((base) => join(base, 'node_modules', name, 'package.json'))
    .find((path) => existsSync(path));

  return file ? (JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version : undefined;
}

/**
 * Prints what every package resolves for each of its peers, and returns what is
 * wrong: a peer that is not installed, or one above the floor in a floor run.
 */
export function checkInstalled(
  root: string,
  target: Target,
  log: (line: string) => void = console.log,
): string[] {
  const all = packages(root);
  const problems: string[] = [];

  for (const entry of all) {
    for (const [name, range] of peersOf(entry, all)) {
      const who = `${entry.manifest.name}: ${name}`;
      const version = installed(root, entry.dir, name);

      if (version === undefined) {
        problems.push(`${who} is not installed; add it to devDependencies`);
        continue;
      }

      log(`${who}@${version}`);

      if (target === 'floor' && version !== lowerBound(name, range))
        problems.push(`${who} resolved ${version}, not the floor of "${range}"`);
    }
  }

  return problems;
}

function isTarget(value: string | undefined): value is Target {
  return value === 'floor' || value === 'latest';
}

function main([command, argument]: string[]): number {
  const root = fileURLToPath(new URL('../', import.meta.url));

  if (isTarget(command)) {
    applyTarget(root, command);

    return 0;
  }

  if (command !== 'show' || !isTarget(argument)) {
    console.error('usage: bun scripts/peer-matrix.ts <floor|latest|show floor|show latest>');

    return 2;
  }

  const problems = checkInstalled(root, argument);

  for (const problem of problems) console.error(problem);

  return problems.length > 0 ? 1 : 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
