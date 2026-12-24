import { expect, test } from 'bun:test';

import { leftovers } from './scan.js';

test('every hit is listed with file and line, in any letter case', () => {
  const tree = new Map<string, string | Uint8Array>([
    ['clean.md', 'nothing here'],
    ['a.md', 'one\ntwo TplPkg and TPLSCOPE\n'],
    ['src/tplPKG.ts', ''],
    ['b.yml', '# TPL:end'],
    ['c.json', '"Tpldescription"'],
    ['d.png', Buffer.from('\0\u0001tplowner tpl:')],
  ]);

  expect(leftovers(tree)).toEqual([
    'a.md:2: "TplPkg"',
    'a.md:2: "TPLSCOPE"',
    'src/tplPKG.ts: "tplPKG" in the path',
    'b.yml:1: "TPL:"',
    'c.json:1: "Tpldescription"',
    'd.png: "tplowner" in binary data',
  ]);
});

test('UTF-16 text is read, with and without a byte order mark', () => {
  const little = Buffer.from('one\nthe tplpkg', 'utf16le');
  const big = Buffer.from(little).swap16();
  const marked = (mark: number[], bytes: Buffer) => Buffer.concat([Buffer.from(mark), bytes]);

  const tree = new Map([
    ['a.txt', marked([0xff, 0xfe], little)],
    ['b.txt', marked([0xfe, 0xff], big)],
    ['c.txt', little],
    ['d.txt', big],
  ]);

  expect(leftovers(tree)).toEqual([
    'a.txt:2: "tplpkg"',
    'b.txt:2: "tplpkg"',
    'c.txt: "tplpkg" in binary data',
    'd.txt: "tplpkg" in binary data',
  ]);
});

test('the files of init itself are not part of the result', () => {
  expect(leftovers(new Map([['scripts/init/a.ts', 'tplpkg']]))).toEqual([]);
  expect(leftovers(new Map([['scripts/initial.ts', 'tplpkg']]))).toHaveLength(1);
});
