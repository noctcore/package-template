import { expect, test } from 'bun:test';

import { inBatches, quoted } from './commands.js';

test('a long list of files is split, and no file is lost or read as a flag', () => {
  const paths = ['--write.md', ...Array.from({ length: 1_500 }, (_, index) => `docs/${index}.md`)];
  const batches = inBatches(paths);

  expect(batches.flat()).toEqual(paths.map((path) => `./${path}`));
  expect(batches.length).toBeGreaterThan(1);

  // Windows takes about 32,000 characters.
  for (const batch of batches) expect(batch.join(' ').length).toBeLessThan(30_000);

  expect(inBatches([])).toEqual([]);
});

test.each([
  ["a b's $HOME", false, String.raw`'a b'\''s $HOME'`],
  ["a b's & c", true, `"a b's & c"`],
  // PowerShell would fill in both of these inside double quotes.
  ["it's $HOME", true, "'it''s $HOME'"],
  ['a `n b', true, "'a `n b'"],
  // It takes curly quotes for straight ones.
  ['a \u201cb\u201d \u2019', true, "'a \u201cb\u201d \u2019\u2019'"],
])('%s is quoted for the shell (Windows: %p)', (word, windows, expected) => {
  expect(quoted(word, windows)).toBe(expected);
});
