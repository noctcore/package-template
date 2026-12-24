// TRAPS.md and the files in this folder agree (see tests/support/trap-table.ts).
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { trapTableProblems } from '../support/trap-table.js';

const DIR = fileURLToPath(new URL('./', import.meta.url));

describe('trap table', () => {
  it('matches the files in this folder', () => {
    const files = new Map(
      readdirSync(DIR)
        .filter((name) => name !== 'TRAPS.md' && name !== 'index.test.ts')
        .map((name) => [name, readFileSync(`${DIR}${name}`, 'utf8')]),
    );

    expect(trapTableProblems(readFileSync(`${DIR}TRAPS.md`, 'utf8'), files)).toEqual([]);
  });
});

describe('trap table check', () => {
  const HEAD = '| ID | Trap | Stopped by | Test | Also covered by |\n|---|---|---|---|---|\n';
  const ROW = '| T1 | It breaks | `a.ts` | [T01-breaks](T01-breaks.test.ts) | |';
  const NAME = 'T01-breaks.test.ts';
  const ONLINE = 'https://example.com/learn/traps/#t1';
  const IN_REPO = 'https://example.com/blob/main/tests/traps/TRAPS.md';

  const text = (learn = ONLINE) =>
    `// T1: It breaks\n// Stopped by: \`a.ts\`\n// Learn: ${learn}\n`;

  const check = (rows: string, ...files: [string, string][]) =>
    trapTableProblems(HEAD + rows, new Map(files)).join('\n');

  it.each([ONLINE, IN_REPO])('accepts a trap explained at %s', (learn) => {
    expect(check(ROW, [NAME, text(learn)])).toBe('');
  });

  it.each([
    ['a row with a typo', ROW.replace('| T1 |', '| T1|'), NAME, text(), "not in the table's form"],
    ['a row with another prefix', ROW.replace('T1', 'X1'), NAME, text(), "not in the table's form"],
    ['a row without its first pipe', ROW.slice(2), NAME, text(), "not in the table's form"],
    [
      'a row that repeats the header',
      `${ROW}\n| ID | x |`,
      NAME,
      text(),
      "not in the table's form",
    ],
    ['a row that starts like the header', ROW.replace('T1', 'ID'), NAME, text(), 'form'],
    ['a row without a file', ROW, 'T01-other.test.ts', text(), 'no file T01-breaks.test.ts'],
    ['a file without a row', '', NAME, text(), '0 rows'],
    ['a file listed twice', `${ROW}\n${ROW}`, NAME, text(), '2 rows'],
    ['a file with a loose name', ROW, 'T1-breaks.test.ts', text(), 'not named like'],
    ['a gap in the numbers', ROW.replace('T1 ', 'T2 '), NAME, text(), 'expected T1 here'],
    ['a different trap text', ROW.replace('It breaks', 'It bends'), NAME, text(), 'line 1'],
    ['a different stopped by', ROW.replace('a.ts', 'b.ts'), NAME, text(), 'line 2'],
    ['the page of another trap', ROW, NAME, text(ONLINE.replace('#t1', '#t2')), 'line 3'],
    ['no page', ROW, NAME, text(''), 'line 3'],
  ])('refuses %s', (_case, rows, name, content, problem) => {
    expect(check(rows, [name, content])).toContain(problem);
  });

  it('refuses a row in place of the line under the header', () => {
    const [header = ''] = HEAD.split('\n');

    expect(trapTableProblems(`${header}\n${ROW}`, new Map([[NAME, text()]]))).toEqual([
      'the line under the header is not |---|---|---|---|---|',
    ]);
  });

  it.each([ROW, ROW.slice(2)])('refuses the row %s above the header', (row) => {
    expect(trapTableProblems(`${row}\n${HEAD}${ROW}`, new Map([[NAME, text()]]))).toEqual([
      `row above the table's header: ${row}`,
    ]);
  });

  it('refuses a table without its header', () => {
    expect(trapTableProblems(ROW, new Map([[NAME, text()]]))).toHaveLength(1);
  });
});
