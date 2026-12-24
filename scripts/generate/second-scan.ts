/**
 * A second look for leftovers of the template, on a finished package. It is written
 * apart from the scan in init and has to stay so: nothing is imported from
 * scripts/init, not even the words, or one mistake there would hide a leftover twice.
 *
 * Init reads the files git knows, as text. This one walks the folder with the build
 * output in it, looks at bytes, reads every package.json as data, and opens the
 * tarballs a consumer would download.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/** Names of the template, in lower case. */
const NAMES = [
  'tplpkg',
  'tplscope',
  'tplowner',
  'tplsuffix',
  'tplmaintainer',
  'tplholder',
  'tplyear',
  'tpldescription',
  'tpl:if',
  'tpl:end',
];

/** What only the template has, so nothing in a package may speak of it. */
const TRACES = [
  'scripts/init',
  'scripts/generate',
  'template/package',
  'template-init',
  'template-generate',
  'docs/architecture.md',
  'init-started',
];

/** Any other word with the prefix: a placeholder not in the list yet, or a marker with a typo. */
const UNKNOWN = /(?<![a-z0-9])tpl(?::|_?[a-z])\w*/gu;

const SKIPPED = new Set(['.git', 'node_modules']);
const NUL = 0;

/** Every file below `root`, with forward slashes. */
function filesIn(root: string, folder = root): readonly string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);

    if (SKIPPED.has(entry.name)) return [];
    if (entry.isDirectory()) return filesIn(root, path);

    return [relative(root, path).replaceAll('\\', '/')];
  });
}

function wordsIn(text: string): readonly string[] {
  const lower = text.toLowerCase();

  return [...NAMES, ...TRACES].filter((word) => lower.includes(word));
}

/**
 * The words are plain ASCII, so in UTF-16 they are the same bytes with zeros between
 * them. Without the zeros both byte orders read alike, with or without a mark.
 */
function inBytes(bytes: Buffer): readonly string[] {
  const text = Buffer.from(bytes.filter((byte) => byte !== NUL)).toString('latin1');
  const known = wordsIn(text);

  // Four letters turn up by chance in compressed data, so only text is searched for them.
  const others = bytes.includes(NUL) ? [] : (text.toLowerCase().match(UNKNOWN) ?? []);

  return [
    ...known,
    ...new Set(others.filter((word) => !known.some((name) => word.startsWith(name)))),
  ];
}

/** Every key and string of parsed JSON. An escaped letter (`\u0074`) is a letter again here. */
function stringsIn(value: unknown): readonly string[] {
  if (typeof value === 'string') return [value];
  if (typeof value !== 'object' || value === null) return [];

  return Object.entries(value).flatMap(([key, item]) => [key, ...stringsIn(item)]);
}

/** What the packages have to say about themselves. */
export interface Identity {
  /** The npm name of each package, by its folder in `packages/`. */
  readonly packages: Readonly<Record<string, string>>;
  readonly description: string;
  /** Who the licence names. */
  readonly holder: string;
  /** `owner/name` on GitHub. */
  readonly repository: string;
  readonly homepage: string;
}

interface Manifest {
  readonly name?: unknown;
  readonly description?: unknown;
  readonly homepage?: unknown;
  readonly bugs?: unknown;
  readonly repository?: { readonly url?: unknown; readonly directory?: unknown };
}

/** The fields npm shows, when they are not those of the package in that folder. */
function wrongFields(manifest: Manifest, folder: string, identity: Identity): readonly string[] {
  const github = `https://github.com/${identity.repository}`;

  const fields: Readonly<Record<string, readonly [actual: unknown, expected: unknown]>> = {
    name: [manifest.name, identity.packages[folder]],
    description: [manifest.description, identity.description],
    homepage: [manifest.homepage, identity.homepage],
    bugs: [manifest.bugs, `${github}/issues`],
    'repository.url': [manifest.repository?.url, `git+${github}.git`],
    'repository.directory': [manifest.repository?.directory, `packages/${folder}`],
  };

  return Object.entries(fields).flatMap(([field, [actual, expected]]) =>
    actual === expected
      ? []
      : [`${field} is ${JSON.stringify(actual)}, not ${JSON.stringify(expected)}`],
  );
}

/** The licence of the template is not the one of a package. */
function wrongLicence(folder: string, { holder }: Identity): readonly string[] {
  const [title = '', , copyright = ''] = readFileSync(join(folder, 'LICENSE'), 'utf8').split('\n');

  const right = title === 'MIT License' && /^Copyright \(c\) \d{4} (.*)$/u.exec(copyright)?.[1];

  return right === holder ? [] : [`LICENSE is "${title}, ${copyright}", not MIT for ${holder}`];
}

/** One line per leftover in the names, the bytes and the package.json files below `root`. */
export function scanFolder(root: string): readonly string[] {
  const files = filesIn(root);

  if (files.length === 0) throw new Error(`${root} has no files to scan`);

  return files.flatMap((path) => {
    const bytes = readFileSync(join(root, path));
    const manifest = /(?:^|\/)package\.json$/u.test(path);
    const metadata = manifest ? stringsIn(JSON.parse(bytes.toString('utf8'))) : [];

    return [
      ...wordsIn(path).map((word) => `${path}: ${word} in the name`),
      ...inBytes(bytes).map((word) => `${path}: ${word} in the content`),
      ...wordsIn(metadata.join('\n')).map((word) => `${path}: ${word} in the metadata`),
    ];
  });
}

function command(cwd: string, program: string, args: readonly string[]): void {
  const { status } = spawnSync(program, args, { cwd, stdio: ['ignore', 'ignore', 'inherit'] });

  if (status !== 0) throw new Error(`${program} ${args.join(' ')} failed in ${cwd}`);
}

/**
 * Packs every package into `scratch`, which has to be outside the repository, and
 * scans what is inside. The licence of the repository itself is looked at too.
 */
export function scanTarballs(root: string, scratch: string, identity: Identity): readonly string[] {
  const folders = readdirSync(join(root, 'packages')).sort();
  const expected = Object.keys(identity.packages).sort();

  if (folders.join() !== expected.join())
    return [`packages/ has ${folders.join(', ')}, not ${expected.join(', ')}`];

  const packed = folders.flatMap((folder) => {
    const destination = join(scratch, folder);

    mkdirSync(destination);

    command(join(root, 'packages', folder), process.execPath, [
      'pm',
      'pack',
      '--destination',
      destination,
    ]);

    const [tarball = '', ...more] = readdirSync(destination);

    if (!tarball.endsWith('.tgz') || more.length > 0)
      throw new Error(`packing ${folder} did not make one tarball`);

    // By its name alone: a tar for Unix takes the colon of a Windows path for a host.
    command(destination, 'tar', ['-xzf', tarball]);

    const manifest = JSON.parse(
      readFileSync(join(destination, 'package/package.json'), 'utf8'),
    ) as Manifest;

    const problems = [
      ...wordsIn(tarball).map((word) => `${word} in the file name`),
      ...scanFolder(join(destination, 'package')),
      ...wrongFields(manifest, folder, identity),
      ...wrongLicence(join(destination, 'package'), identity),
    ];

    return problems.map((problem) => `${tarball}: ${problem}`);
  });

  return [...wrongLicence(root, identity), ...packed];
}
