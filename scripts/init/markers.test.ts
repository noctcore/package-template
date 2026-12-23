import { describe, expect, test } from 'bun:test';

import { stripBlocks, type Option } from './markers.js';

const strip = (text: string, ...on: Option[]) => stripBlocks('a.yml', text, new Set(on));

describe('marked blocks', () => {
  const block = 'a\n  # tpl:if redis postgres\n  b\n  # tpl:end\nc\n';

  test('a block stays when one of its options is on, without the marker lines', () => {
    expect(strip(block, 'postgres')).toBe('a\n  b\nc\n');
    expect(strip(block, 'docs')).toBe('a\nc\n');
  });

  test('every comment style works', () => {
    expect(strip('// tpl:if docs\nb\n// tpl:end')).toBe('');
    expect(strip('<!-- tpl:if docs -->\nb\n<!-- tpl:end -->', 'docs')).toBe('b');
  });

  test.each([
    ['an unknown option', '# tpl:if mysql\n# tpl:end', 'a.yml:1'],
    ['no option', '# tpl:if\n# tpl:end', 'a.yml:1'],
    ['a typo', '# tpl:fi docs', 'a.yml:1'],
    ['another letter case', '# TPL:if docs\n# tpl:end', 'a.yml:1'],
    ['a marker after code', 'x: 1 # tpl:if docs\n# tpl:end', 'a.yml:1'],
    ['a block in a block', '# tpl:if docs\n# tpl:if redis\n# tpl:end', 'a.yml:2'],
    ['an end alone', 'a\n# tpl:end', 'a.yml:2'],
    ['no end', 'a\n# tpl:if docs', 'a.yml:2'],
  ])('%s is an error with its line', (_case, text, at) => {
    expect(() => strip(text)).toThrow(at);
  });
});
