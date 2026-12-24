import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { scanFolder, scanTarballs, type Identity } from './second-scan.js';

const BASE = realpathSync.native(mkdtempSync(join(tmpdir(), 'second-scan-')));

afterAll(() => rmSync(BASE, { recursive: true, force: true }));

function folder(files: Readonly<Record<string, string | Uint8Array>>): string {
  const root = mkdtempSync(join(BASE, 'case-'));

  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }

  return root;
}

const scan = (files: Readonly<Record<string, string | Uint8Array>>) => scanFolder(folder(files));

test('it shares nothing with the scan in init', () => {
  const source = readFileSync(new URL('./second-scan.ts', import.meta.url), 'utf8');

  const imported = [...source.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/gu)].map(
    ([, from]) => from,
  );

  expect(imported.length).toBeGreaterThan(0);
  expect(imported.filter((from) => !from?.startsWith('node:'))).toEqual([]);
});

describe('a folder', () => {
  test('a leftover in a name is found, in any letter case', () => {
    expect([...scan({ 'src/TplPkg.ts': '', 'tplscope/a.md': '' })].sort()).toEqual([
      'src/TplPkg.ts: tplpkg in the name',
      'tplscope/a.md: tplscope in the name',
    ]);
  });

  test.each([
    ['a placeholder', 'by TPLOWNER', 'tplowner'],
    ['a marker', '# tpl:end', 'tpl:end'],
    ['a placeholder nobody listed', 'const x = tplRegion;', 'tplregion'],
    ['a constant nobody listed', 'TPL_REGION=eu', 'tpl_region'],
    ['a marker with a typo', '# tpl:fi redis', 'tpl:fi'],
    ['a marker with a space in it', '# tpl: if redis', 'tpl:'],
    ['a path that only the template has', 'see docs/ARCHITECTURE.md', 'docs/architecture.md'],
  ])('%s is found in the content', (_name, content, word) => {
    expect(scan({ 'a.txt': content })).toEqual([`a.txt: ${word} in the content`]);
  });

  test('build output is read too, installed packages and git are not', () => {
    const files = { 'dist/a.js': 'tplpkg', 'node_modules/a.js': 'tplpkg', '.git/a': 'tplpkg' };

    expect(scan(files)).toEqual(['dist/a.js: tplpkg in the content']);
  });

  test('UTF-16 is read in both byte orders, with and without a mark', () => {
    const little = Buffer.from('the TplPkg', 'utf16le');
    const big = Buffer.from(little).swap16();

    const files = {
      'a.txt': little,
      'b.txt': big,
      'c.txt': Buffer.concat([Buffer.from([0xff, 0xfe]), little]),
      'd.txt': Buffer.concat([Buffer.from([0xfe, 0xff]), big]),
    };

    expect([...scan(files)].sort()).toEqual(
      Object.keys(files).map((path) => `${path}: tplpkg in the content`),
    );
  });

  test('an escaped letter in package.json does not hide a leftover', () => {
    const files = { 'packages/a/package.json': String.raw`{"keywords":["\u0074plpkg"]}` };

    expect(scan(files)).toEqual(['packages/a/package.json: tplpkg in the metadata']);
  });

  test('a clean folder passes, an empty one is an error', () => {
    expect(scan({ 'a.md': 'a template, simplpkg', 'b.bin': Buffer.from([0, 1, 2]) })).toEqual([]);
    expect(() => scan({})).toThrow('has no files to scan');
  });
});

describe('the tarballs', () => {
  const IDENTITY: Identity = {
    packages: { limit: '@acme/limit' },
    description: 'Counts.',
    holder: 'Jane Doe',
    repository: 'acme/limit',
    homepage: 'https://acme.dev/',
  };

  const LICENCE = 'MIT License\n\nCopyright (c) 2030 Jane Doe\n';

  const MANIFEST = {
    name: '@acme/limit',
    version: '0.0.0',
    description: 'Counts.',
    files: ['dist'],
    repository: { url: 'git+https://github.com/acme/limit.git', directory: 'packages/limit' },
    homepage: 'https://acme.dev/',
    bugs: 'https://github.com/acme/limit/issues',
  };

  function pack(manifest: object, files: Readonly<Record<string, string>> = {}) {
    const root = folder({
      LICENSE: LICENCE,
      'packages/limit/LICENSE': LICENCE,
      'packages/limit/package.json': JSON.stringify({ ...MANIFEST, ...manifest }),
      'packages/limit/dist/a.js': 'export {};',
      ...files,
    });

    return scanTarballs(root, folder({}), IDENTITY);
  }

  test('a clean one passes', () => {
    expect(pack({})).toEqual([]);
  });

  test('a leftover inside is found', () => {
    expect(pack({}, { 'packages/limit/dist/b.js': '// tplpkg' })).toEqual([
      'acme-limit-0.0.0.tgz: dist/b.js: tplpkg in the content',
    ]);
  });

  test('metadata of another package is found', () => {
    expect(pack({ homepage: 'https://acme.dev', description: 'Count.' })).toEqual([
      'acme-limit-0.0.0.tgz: description is "Count.", not "Counts."',
      'acme-limit-0.0.0.tgz: homepage is "https://acme.dev", not "https://acme.dev/"',
    ]);
  });

  test.each([
    ['the one of the template', 'MIT No Attribution\n\nCopyright (c) 2026 noctcore\n'],
    ['one for somebody else', LICENCE.replace('Jane', 'John')],
  ])('another licence is found: %s', (_name, licence) => {
    expect(pack({}, { LICENSE: licence })).toEqual([expect.stringMatching(/^LICENSE is/u)]);

    expect(pack({}, { 'packages/limit/LICENSE': licence })).toEqual([
      expect.stringMatching(/^acme-limit-0\.0\.0\.tgz: LICENSE is/u),
    ]);
  });

  test('a package too many is found', () => {
    expect(pack({}, { 'packages/other/package.json': '{}' })).toEqual([
      'packages/ has limit, other, not limit',
    ]);
  });
});
