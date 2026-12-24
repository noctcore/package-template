import { expect, test } from 'bun:test';

import { inBatches } from './commands.js';

test('a long list of files is split, and no file is lost or read as a flag', () => {
  const paths = ['--write.md', ...Array.from({ length: 1_500 }, (_, index) => `docs/${index}.md`)];
  const batches = inBatches(paths);

  expect(batches.flat()).toEqual(paths.map((path) => `./${path}`));
  expect(batches.length).toBeGreaterThan(1);

  // Windows takes about 32,000 characters.
  for (const batch of batches) expect(batch.join(' ').length).toBeLessThan(30_000);

  expect(inBatches([])).toEqual([]);
});
