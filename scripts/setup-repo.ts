/**
 * Compares the repository on GitHub with the files in `.github/settings/` and
 * prints the difference. It reads only, unless `--apply` is given and the
 * repository name is typed back. `--apply` never deletes and never loosens a
 * setting; what would do either is printed for a person, as are the npm commands.
 *
 *   bun scripts/setup-repo.ts [--repo owner/name] [--package @scope/name]... [--apply]
 *
 * Exits 0 when GitHub matches, 1 when it differs, 2 when something could not be
 * read or written. `--package` names the packages of a repository that is not
 * this checkout. An empty `topics` list in `repo.json` leaves the topics alone.
 */
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { namedPackage, readPackages, readSettings } from './repo-settings';
import type { Package, Result, Settings, Status } from './repo-settings';
import { compare } from './repo-settings-compare';
import { readLive, realGh, send, type Gh } from './repo-settings-live';

const MARK: Record<Status, string> = {
  different: 'differs',
  unknown: 'unknown',
  note: 'note   ',
  skipped: 'skipped',
};

export interface Io {
  gh: Gh;
  log: (line: string) => void;
  /** Asks a question and gives back the line typed, or null without one. */
  ask: (question: string) => string | null;
  root: string;
}

export function exitCode({ items }: Result): number {
  if (items.some((item) => item.status === 'unknown')) return 2;

  return items.some((item) => item.status === 'different') ? 1 : 0;
}

/** The commands of RELEASING.md that need a person, in its order. */
export function npmSteps(repository: string, packages: readonly Package[]): string[] {
  const placeholder = packages.flatMap(({ name }) => [
    '',
    `   npm init --yes --scope=${name.split('/')[0]}`,
    `   npm pkg set name=${name} version=0.0.1 repository.type=git ` +
      `repository.url=git+https://github.com/${repository}.git`,
    '   npm publish --access public',
  ]);

  const bind = packages.flatMap(({ name }) => [
    '',
    `   npm trust list ${name}`,
    `   npm trust revoke ${name} --id=<id from the list>   # only a connection without \`release\``,
    `   npm trust github ${name} --file release.yml --repository ${repository} ` +
      '--environment release --allow-publish',
  ]);

  return [
    'The first release needs a person. Nothing below is run by this script; see RELEASING.md.',
    '',
    '1. In a pull request with a changeset, remove `"private": true` from:',
    ...packages.map(({ folder }) => `   packages/${folder}/package.json`),
    '',
    '2. Create each name on npm, from an empty folder of its own outside the repository (2FA):',
    ...placeholder,
    '',
    '3. Turn releases on and start the release workflow, which opens the Version Packages',
    '   pull request:',
    '',
    `   gh variable set RELEASES_ENABLED --body true --repo ${repository}`,
    `   gh workflow run release.yml --ref main --repo ${repository}`,
    '',
    '4. Close and reopen the Version Packages pull request so its checks run, then merge it.',
    '   The merge starts the `publish` job.',
    '',
    '5. While `publish` waits for approval, delete any connection that names no environment, on',
    '   every package, then bind each one and approve the run (npm 11.15.0 or later, 2FA):',
    ...bind,
  ];
}

function print(result: Result, log: Io['log']): void {
  for (const { status, area, text } of result.items) log(`${MARK[status]}  ${area}: ${text}`);

  const code = exitCode(result);

  log(
    [
      'GitHub matches the settings files',
      'GitHub differs from the settings files',
      'Some settings could not be read',
    ][code] ?? '',
  );
}

function check(io: Io, repository: string, settings: Settings): Result | undefined {
  const live = readLive(io.gh, repository, settings);

  if (!live.ok) {
    io.log(`unknown  ${repository} could not be read (${live.why})`);

    return undefined;
  }

  const result = compare(settings, live.value);

  print(result, io.log);

  return result;
}

/** Makes the writes, then reads again, so the exit code says what GitHub has now. */
function apply(io: Io, repository: string, settings: Settings, result: Result): number {
  if (result.writes.length === 0) {
    io.log('Nothing for --apply to write');

    return exitCode(result);
  }

  io.log(`\n--apply would write to ${repository}:`);

  for (const write of result.writes) io.log(`  ${write.says}`);

  if (io.ask(`Type ${repository} to write these:`)?.trim() !== repository) {
    io.log('That is not the repository name. Nothing was written.');

    return 2;
  }

  for (const write of result.writes) {
    const answer = send(io.gh, repository, write);

    if (answer.status < 200 || answer.status >= 300) {
      const message = (answer.body as { message?: string } | undefined)?.message;

      io.log(`failed  ${write.says} (${answer.why}${message ? `: ${message}` : ''})`);
      io.log('Stopped. What is listed above this one is written.');

      return 2;
    }

    io.log(`wrote   ${write.says}`);

    if (write.then) io.log(`now     ${write.then}`);
  }

  io.log('\nReading again:');

  const after = check(io, repository, settings);

  return after ? exitCode(after) : 2;
}

function ownRepository(gh: Gh): string {
  return gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).stdout.trim();
}

export function main(argv: readonly string[], io: Io): number {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      repo: { type: 'string' },
      package: { type: 'string', multiple: true },
      apply: { type: 'boolean', default: false },
    },
  });

  const repository = values.repo ?? ownRepository(io.gh);

  const parts = repository.split('/');
  const named = /^[\w.-]+\/[\w.-]+$/u.test(repository);

  // `.` and `..` would walk to another address of the API.
  if (!named || parts.some((part) => part === '.' || part === '..')) {
    io.log('unknown  no repository: give one with --repo owner/name, or check `gh auth status`');

    return 2;
  }

  const packages = values.package?.map(namedPackage) ?? readPackages(io.root);
  let settings: Settings;

  try {
    settings = readSettings(io.root, packages);
  } catch (error) {
    io.log(`unknown  the settings files cannot be used: ${String(error)}`);

    return 2;
  }

  io.log(`Settings of ${repository}\n`);

  const result = check(io, repository, settings);

  if (!result) return 2;

  const code = values.apply ? apply(io, repository, settings, result) : exitCode(result);

  io.log('');

  for (const line of npmSteps(repository, packages)) io.log(line);

  return code;
}

if (import.meta.main) {
  // Exit 1 means "different", so a failure to compare has to be 2.
  try {
    process.exitCode = main(process.argv.slice(2), {
      gh: realGh,
      log: console.log,
      ask: (question) => prompt(question),
      root: fileURLToPath(new URL('..', import.meta.url)),
    });
  } catch (error) {
    console.error('unknown  the settings could not be compared', error);
    process.exitCode = 2;
  }
}
