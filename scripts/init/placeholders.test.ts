import { describe, expect, test } from 'bun:test';

import { replaceInPath, replaceInText, replacementsFor } from './placeholders.js';
import { ANSWERS } from './support.js';

const HOSTILE = `1. "Q" 'q' \\ [x](https://evil.example) <b> *a* _b_ \`c\` {d} | ~ # & $e$.`;

const hostile = replacementsFor({ ...ANSWERS, description: HOSTILE, holder: "O'Neil # x" }, 2030);
const replace = (path: string, text: string) => replaceInText(path, text, hostile);

describe('names', () => {
  test('each form becomes its own case, and the docs address goes first', () => {
    expect(
      replace(
        'a.ts',
        '@tplscope/tplpkg Tplpkg TPLPKG_X https://tplowner.github.io/tplpkg/changelog/',
      ),
    ).toBe('@acme/rate-limit RateLimit RATE_LIMIT_X https://docs.acme.dev/limits/changelog/');

    expect(replaceInPath('packages/tplpkg/src/tplpkg.ts', hostile)).toBe(
      'packages/rate-limit/src/rate-limit.ts',
    );
  });

  test('an answer is never replaced again', () => {
    const { names, freeText } = replacementsFor(ANSWERS, 2030);
    const chained = { names: new Map([...names, ['tplscope', 'tplpkg']]), freeText };

    expect(replaceInText('a.ts', 'tplscope', chained)).toBe('tplpkg');
  });
});

describe('a hostile description', () => {
  test('stays one string in JSON', () => {
    const text = replace('a/package.json', '{ "description": "Tpldescription.", "x": 1 }');

    expect(JSON.parse(text)).toEqual({ description: HOSTILE, x: 1 });
  });

  test('stays one string in YAML, and in the frontmatter of a page', () => {
    const line = "description: 'Tpldescription.'";
    const quoted = `description: '${HOSTILE.replaceAll("'", "''")}'`;

    expect(replace('a.yml', line)).toBe(quoted);
    expect(Bun.YAML.parse(replace('a.yml', line))).toEqual({ description: HOSTILE });
    expect(replace('a.mdx', `---\n${line}\n---`)).toBe(`---\n${quoted}\n---`);
  });

  test('has no Markdown or HTML left in Markdown', () => {
    const text = replace('README.md', 'Tpldescription.');
    const withoutReferences = text.replace(/&#\d+;/gu, '');
    const decoded = text.replace(/&#(\d+);/gu, (_, code) => String.fromCodePoint(Number(code)));

    expect(withoutReferences).not.toMatch(/[&<>"\\`*_[\]{}|~#$]/u);
    expect(text).toStartWith('&#49;. ');
    expect(decoded).toBe(HOSTILE);
  });

  test('the licence takes the holder as it is', () => {
    expect(replace('LICENSE', '(c) tplyear tplholder')).toBe("(c) 2030 O'Neil # x");
  });

  test.each([
    ['code', 'a.ts', "const a = 'Tpldescription.';"],
    ['an unquoted YAML value', 'a.yml', 'description: Tpldescription.'],
    ['a YAML comment', 'a.yml', "a: 1 # 'Tpldescription.'"],
    ['a shell line in YAML', 'a.yml', "run: echo 'tplholder'"],
    ['unquoted frontmatter', 'a.md', '---\ntitle: Tpldescription.\n---'],
    ['a file kind without a rule', 'a.toml', 'a = "Tpldescription."'],
  ])('is refused in %s', (_case, path, text) => {
    expect(() => replace(path, text)).toThrow(`${path}:`);
  });
});
