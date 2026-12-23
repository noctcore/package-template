// TRAPS.md and the files in this folder agree: every numbered file is in
// the table, every row has its file, every file has the header the table
// promises, and the numbers have no gaps.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const DIR = fileURLToPath(new URL('./', import.meta.url));

const files = readdirSync(DIR)
  .filter((name) => /^T\d{2}-.+\.test\.ts$/u.test(name))
  .sort();

const table = readFileSync(`${DIR}TRAPS.md`, 'utf8');

const rows = [...table.matchAll(/^\| T(\d+) \|.*\[(T\d{2}-[^\]]+)\]\(\2\.test\.ts\)/gmu)].map(
  (match) => ({
    id: Number(match[1]),
    file: `${match[2] ?? ''}.test.ts`,
  }),
);

describe('trap table', () => {
  it('lists every file once, in order, with no gaps', () => {
    expect(rows.map((row) => row.file)).toEqual(files);
    expect(rows.map((row) => row.id)).toEqual(files.map((_, index) => index + 1));
  });

  it('every file is headed with its trap, what stops it and its Learn page', () => {
    for (const row of rows) {
      const head = readFileSync(`${DIR}${row.file}`, 'utf8').split('\n').slice(0, 20).join('\n');

      expect(head, row.file).toMatch(new RegExp(`^// T${row.id}: `, 'u'));
      expect(head, row.file).toMatch(/\/\/ Stopped by: /u);
      expect(head, row.file).toMatch(new RegExp(`^// Learn: .*#t${row.id}$`, 'mu'));
    }
  });
});
