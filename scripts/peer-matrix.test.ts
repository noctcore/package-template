import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, test } from 'bun:test';

import { applyTarget, checkInstalled, lowerBound } from './peer-matrix.js';

const quiet = (): void => {};

const trees: string[] = [];

afterEach(() => {
  for (const tree of trees.splice(0)) rmSync(tree, { recursive: true, force: true });
});

interface Manifest {
  name: string;
  peerDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const core: Manifest = {
  name: '@acme/limits',
  peerDependencies: { ioredis: '>=5.4.0 <7' },
  devDependencies: { ioredis: '6.2.0', pg: '^8.16.0' },
};

const adapter: Manifest = {
  name: '@acme/limits-adapter',
  peerDependencies: { '@acme/limits': 'workspace:*' },
  devDependencies: { '@acme/limits': 'workspace:*', ioredis: '6.2.0' },
};

/** A repo with the given packages and a lockfile. */
function tree(manifests: Manifest[]): string {
  const root = mkdtempSync(join(tmpdir(), 'peer-matrix-'));

  trees.push(root);
  writeFileSync(join(root, 'bun.lock'), '');

  manifests.forEach((manifest, index) => {
    mkdirSync(join(root, 'packages', `p${index}`), { recursive: true });
    writeFileSync(join(root, 'packages', `p${index}`, 'package.json'), JSON.stringify(manifest));
  });

  return root;
}

function devDependencies(root: string, index: number): Record<string, string> | undefined {
  const file = join(root, 'packages', `p${index}`, 'package.json');

  return (JSON.parse(readFileSync(file, 'utf8')) as Manifest).devDependencies;
}

function install(root: string, base: string, name: string, version: string): void {
  const dir = join(root, base, 'node_modules', name);

  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ version }));
}

describe('lowerBound', () => {
  test('reads the first full version of a range', () => {
    expect(lowerBound('a', '>=5.4.0 <7')).toBe('5.4.0');
    expect(lowerBound('a', '^5.4.1')).toBe('5.4.1');
  });

  test('refuses a range with no full lower bound', () => {
    for (const range of ['>=11 <13', '*', '<7', '5.x'])
      expect(() => lowerBound('a', range)).toThrow('cannot read a lower bound');
  });
});

describe('applyTarget', () => {
  test('floor pins every peer to its lower bound and keeps the lockfile', () => {
    const root = tree([core, adapter]);

    applyTarget(root, 'floor', quiet);

    expect(devDependencies(root, 0)).toEqual({ ioredis: '5.4.0', pg: '^8.16.0' });
    // The sibling package stays at its workspace version.
    expect(devDependencies(root, 1)).toEqual({ '@acme/limits': 'workspace:*', ioredis: '5.4.0' });
    expect(existsSync(join(root, 'bun.lock'))).toBe(true);
  });

  test('latest writes the range, then updates the peers and nothing else', () => {
    const root = tree([core, adapter]);
    const calls: string[] = [];

    applyTarget(root, 'latest', quiet, (cwd, args) =>
      calls.push(`${cwd.slice(root.length)}: ${args.join(' ')}`),
    );

    expect(devDependencies(root, 0)).toEqual({ ioredis: '>=5.4.0 <7', pg: '^8.16.0' });

    expect(calls).toEqual([
      ': install',
      `${join(sep, 'packages', 'p0')}: update ioredis`,
      `${join(sep, 'packages', 'p1')}: update ioredis`,
    ]);

    expect(existsSync(join(root, 'bun.lock'))).toBe(true);
  });

  test('two floors for one peer are an error', () => {
    const other = { name: '@acme/other', peerDependencies: { ioredis: '>=5.0.0 <7' } };

    expect(() => applyTarget(tree([core, other]), 'floor', quiet)).toThrow('different ranges');
  });
});

describe('checkInstalled', () => {
  test('passes a floor run that resolved the floor, from the package or the root', () => {
    const root = tree([core, adapter]);

    install(root, 'packages/p0', 'ioredis', '5.4.0');
    install(root, '.', 'ioredis', '5.4.0');

    expect(checkInstalled(root, 'floor', quiet)).toEqual([]);
  });

  test('fails a floor run that resolved something newer', () => {
    const root = tree([core]);

    install(root, '.', 'ioredis', '6.2.0');

    expect(checkInstalled(root, 'floor', quiet)).toEqual([
      '@acme/limits: ioredis resolved 6.2.0, not the floor of ">=5.4.0 <7"',
    ]);

    expect(checkInstalled(root, 'latest', quiet)).toEqual([]);
  });

  test('fails a peer that is not installed', () => {
    expect(checkInstalled(tree([core]), 'latest', quiet)).toEqual([
      '@acme/limits: ioredis is not installed; add it to devDependencies',
    ]);
  });
});

/** The file run as the workflow runs it: a copy in a scratch repo. */
describe('peer-matrix.ts run by the workflow', () => {
  function run(root: string, ...args: string[]): number | null {
    mkdirSync(join(root, 'scripts'), { recursive: true });

    const script = join(root, 'scripts', 'peer-matrix.ts');

    copyFileSync(fileURLToPath(new URL('./peer-matrix.ts', import.meta.url)), script);

    return Bun.spawnSync([process.execPath, script, ...args], {
      stdout: 'ignore',
      stderr: 'ignore',
    }).exitCode;
  }

  test('rewrites, then fails show until the floor is installed', () => {
    const root = tree([core]);

    install(root, '.', 'ioredis', '6.2.0');

    expect(run(root, 'floor')).toBe(0);
    expect(devDependencies(root, 0)?.['ioredis']).toBe('5.4.0');
    expect(run(root, 'show', 'floor')).toBe(1);

    install(root, '.', 'ioredis', '5.4.0');

    expect(run(root, 'show', 'floor')).toBe(0);
  });

  test('refuses an unknown command', () => {
    expect(run(tree([core]), 'newest')).toBe(2);
    expect(run(tree([core]), 'show')).toBe(2);
  });
});
