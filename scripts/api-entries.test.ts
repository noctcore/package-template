import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';

import { allApiEntries, apiEntries, reportFile, staleReports } from './api-entries.js';

const dir = join('packages', 'example');

const dual = (name: string) => ({
  import: { types: `./dist/${name}.d.ts`, default: `./dist/${name}.js` },
  require: { types: `./dist/${name}.d.cts`, default: `./dist/${name}.cjs` },
});

const entriesOf = (exports: Record<string, unknown>) =>
  apiEntries({ dir, manifest: { name: '@example/example', version: '0.0.0', exports } });

describe('api entries come from package.json exports', () => {
  test('every export but package.json is an entry', () => {
    const entries = entriesOf({
      '.': dual('index'),
      './a/b': dual('a/b'),
      './package.json': './package.json',
    });

    expect(entries.map(reportFile)).toEqual(['example.index.api.txt', 'example.a.b.api.txt']);
    expect(entries[1]?.cjs).toBe(join(dir, 'dist', 'a', 'b.cjs'));
  });

  test('no require condition means ES module only', () => {
    const [entry] = entriesOf({ '.': { import: dual('index').import } });

    expect(entry?.cjs).toBeUndefined();
    expect(entry?.dcts).toBeUndefined();
  });

  test('an export it cannot report on fails instead of being skipped', () => {
    expect(() => entriesOf({ './*': dual('*') })).toThrow('./*');
    expect(() => entriesOf({ '.': './dist/index.js' })).toThrow('"."');

    expect(() =>
      entriesOf({ '.': { ...dual('index'), require: { default: './dist/index.cjs' } } }),
    ).toThrow('"."');

    expect(() => entriesOf({ './package.json': './package.json' })).toThrow('no entry point');
  });

  test('two exports with one report name fail, naming both', () => {
    const both = (a: string, b: string) => () =>
      allApiEntries([
        {
          dir,
          manifest: {
            name: '@example/example',
            version: '0.0.0',
            exports: { [a]: dual('one'), [b]: dual('two') },
          },
        },
      ]);

    expect(both('./a/b', './a.b')).toThrow('"./a/b" and @example/example "./a.b"');
    expect(both('.', './index')).toThrow('"." and @example/example "./index"');
    expect(both('./redis', './Redis')).toThrow('"./redis" and @example/example "./Redis"');
    expect(both('./a', './b')).not.toThrow();
  });

  test('a report without an entry point is stale', () => {
    const entries = entriesOf({ '.': dual('index') });
    const files = ['example.index.api.txt', 'example.gone.api.txt', 'README.md'];

    expect(staleReports(entries, files)).toEqual(['example.gone.api.txt']);
  });
});
