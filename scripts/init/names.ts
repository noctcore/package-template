/**
 * The rules an answer has to pass. Names and the description end up in JSON,
 * YAML, Markdown, TypeScript and workflow files, so names keep to a small
 * character set and free text is refused where no escape could make it safe.
 *
 * Each check returns what is wrong, or undefined.
 */
import { leftoversIn, pascalCase } from './placeholders.js';

type Problem = string | undefined;

const PACKAGE_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const SCOPE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
// A managed account ends in an underscore and the short code of its enterprise.
const LOGIN = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:_[a-z0-9]+)?$/iu;
const HOST = /^[a-z0-9]+(?:[.-][a-z0-9]+)*(?::\d{1,5})?$/iu;
const URL_SEGMENT = /^[\w~-][\w.~-]*$/u;

// Windows cannot create a folder with one of these names.
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)$/u;

// packages/<name>/ would match a line of .gitignore or .prettierignore.
const IGNORED_FOLDERS = new Set(['api', 'coverage', 'dist', 'site']);

const NAME_LIMIT = 60;
const LOGIN_LIMIT = 39;
const TEXT_LIMIT = 200;

/** An answer that looks like a placeholder or a marker would fail the leftover scan. */
function placeholderProblem(value: string): Problem {
  const [found] = leftoversIn(value);

  if (found !== undefined) return `contains "${found}", which the template reserves`;

  return undefined;
}

function shapeProblem(value: string, pattern: RegExp, limit: number, shape: string): Problem {
  if (value.length > limit) return `is longer than ${limit} characters`;
  if (!pattern.test(value)) return shape;
  // `tplpkg:` and the like would turn into the marker prefix.
  if (/tpl$/iu.test(value)) return 'ends in "tpl", which the template reserves';

  return placeholderProblem(value);
}

export function packageNameProblem(name: string): Problem {
  if (WINDOWS_DEVICE.test(name)) return 'is a device name on Windows';
  if (IGNORED_FOLDERS.has(name)) return 'is a folder name the repository ignores';

  return (
    shapeProblem(
      name,
      PACKAGE_NAME,
      NAME_LIMIT,
      'must start with a letter and use a-z, 0-9 and single hyphens',
    ) ?? placeholderProblem(pascalCase(name))
  );
}

export function suffixProblem(suffix: string): Problem {
  // The root package.json already has the name `<name>-repo`.
  if (suffix === 'repo') return 'is taken by the root package';

  return shapeProblem(suffix, SCOPE, NAME_LIMIT, 'must use a-z, 0-9 and single hyphens');
}

export function scopeProblem(scope: string): Problem {
  return shapeProblem(
    scope,
    SCOPE,
    NAME_LIMIT,
    'must use a-z, 0-9 and single hyphens, without the @',
  );
}

export function loginProblem(login: string): Problem {
  return shapeProblem(
    login,
    LOGIN,
    LOGIN_LIMIT,
    'must be a GitHub login: letters, digits and single hyphens, without the @',
  );
}

export function freeTextProblem(text: string): Problem {
  if (text.length > TEXT_LIMIT) return `is longer than ${TEXT_LIMIT} characters`;
  if (/[\p{C}\p{Zl}\p{Zp}]/u.test(text)) return 'must be one line without invisible characters';
  // No YAML quoting stops GitHub Actions from evaluating an expression.
  if (text.includes('${{')) return 'contains "${{", which starts a GitHub Actions expression';

  return placeholderProblem(text);
}

export function docsUrlProblem(url: string): Problem {
  const shape = 'must be an https address without a slash, query or fragment at the end';

  if (!url.startsWith('https://')) return shape;

  const [host = '', ...segments] = url.slice('https://'.length).split('/');

  if (!HOST.test(host) || !segments.every((segment) => URL_SEGMENT.test(segment))) return shape;

  return placeholderProblem(url);
}
