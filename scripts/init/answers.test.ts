import { describe, expect, test } from 'bun:test';

import { collectAnswers, QUESTIONS, type Prompt } from './answers.js';
import { ANSWERS, FLAGS } from './support.js';

function typing(...lines: string[]): Prompt & { readonly said: string[] } {
  const said: string[] = [];

  return {
    said,
    ask: () => Promise.resolve(lines.shift() ?? ''),
    say: (text) => said.push(text),
  };
}

/** The message of the error, or nothing when the answers were accepted. */
async function refusal(flags: Readonly<Record<string, string>>): Promise<string> {
  try {
    await collectAnswers({ ...FLAGS, ...flags }, undefined);

    return '';
  } catch (error) {
    return (error as Error).message;
  }
}

describe('flags and prompts', () => {
  test('give the same answers', async () => {
    const typed = QUESTIONS.map(({ flag }) => FLAGS[flag]);

    expect(await collectAnswers(FLAGS, undefined)).toEqual(ANSWERS);
    expect(await collectAnswers({}, typing(...typed))).toEqual(ANSWERS);
  });

  test('an empty line takes the offered answer', async () => {
    const answers = await collectAnswers({}, typing('acme', 'rate-limit', 'Counts calls.'));

    expect(answers).toEqual({
      ...ANSWERS,
      owner: 'acme',
      maintainer: 'acme',
      holder: 'acme',
      docs: 'https://acme.github.io/rate-limit',
    });
  });

  test('only what has no flag is asked, and a bad answer is asked again', async () => {
    const { name: _name, ...flags } = FLAGS;
    const prompt = typing('Rate Limit', 'rate-limit');

    expect(await collectAnswers(flags, prompt)).toEqual(ANSWERS);
    expect(prompt.said.join()).toContain('name must start with a letter');
  });

  test.each(QUESTIONS.map(({ flag }) => flag))(
    'without a prompt, a missing --%s is named',
    async (flag) => {
      const { [flag]: _missing, ...flags } = FLAGS;

      await expect(collectAnswers(flags, undefined)).rejects.toThrow(`--${flag} is missing`);
    },
  );

  test('lists and the docs address are read the same however they are written', async () => {
    const answers = await collectAnswers(
      { ...FLAGS, services: 'postgres, redis', extras: 'cli,testing', docs: 'pages' },
      undefined,
    );

    expect(answers.services).toEqual(['redis', 'postgres']);
    expect(answers.extras).toEqual(['cli', 'testing']);
    expect(answers.docs).toBe('https://acme-inc.github.io/rate-limit');
    expect((await collectAnswers({ ...FLAGS, docs: 'none' }, undefined)).docs).toBeNull();
  });

  test('a managed login has a short code after an underscore', async () => {
    const answers = await collectAnswers({ ...FLAGS, maintainer: 'jane_acme' }, undefined);

    expect(answers.maintainer).toBe('jane_acme');
    expect(await refusal({ maintainer: 'jane_acme_x' })).toStartWith('--maintainer ');
    expect(await refusal({ maintainer: '_acme' })).toStartWith('--maintainer ');
  });
});

describe('refused answers', () => {
  test.each([
    ['name', 'Rate-Limit'],
    ['name', 'rate--limit'],
    ['name', '2fa'],
    ['name', '../evil'],
    ['name', 'a b'],
    ['name', 'x"y'],
    ['name', 'con'],
    ['name', 'dist'],
    ['name', 'my-tplpkg'],
    ['name', 't-plpkg'],
    ['name', 'handlebars-tpl'],
    ['name', 'a'.repeat(61)],
    ['name', ''],
    ['scope', '@acme'],
    ['scope', 'acme/x'],
    ['owner', 'acme/x'],
    ['owner', '-acme'],
    ['maintainer', '@jane'],
    ['maintainer', "jane'"],
    ['extras', 'testing,testing'],
    ['extras', 'testing,'],
    ['extras', 'repo'],
    ['extras', '../x'],
    ['services', 'mysql'],
    ['services', 'none,redis'],
    ['docs', 'http://docs.acme.dev'],
    ['docs', 'https://docs.acme.dev/'],
    ['docs', 'https://docs.acme.dev/a?b'],
    ['docs', 'https://docs.acme.dev/../a'],
    ['docs', 'https://docs.acme.dev/a"b'],
    ['docs', 'https://jane@acme.dev'],
    ['docs', 'https://tplowner.github.io/x'],
    ['profile', 'other'],
    ['description', 'one\ntwo'],
    ['description', 'one\u2028two'],
    ['description', 'a \u202Etxt'],
    ['description', 'runs ${{ secrets.TOKEN }}'],
    ['description', '# tpl:end'],
    ['description', 'the TPLSCOPE package'],
    ['holder', 'Jane\r\nDoe'],
    ['holder', 'tplholder'],
  ])('--%s %j', async (flag, value) => {
    expect(await refusal({ [flag]: value })).toStartWith(`--${flag} `);
  });

  test('every bad flag is named at once', async () => {
    expect(await refusal({ name: 'A', scope: 'B' })).toMatch(/--scope .*\n--name /u);
  });
});
