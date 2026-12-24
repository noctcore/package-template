/**
 * actionlint and zizmor for the workflows of a generated package. The workflows lint
 * workflow runs both on the template itself, with zizmor's online checks too. Here
 * zizmor is offline: the actions are the same, only the text around them changed.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { run } from './sandbox.js';

interface Download {
  readonly file: string;
  readonly sha256: string;
}

export interface Tool {
  readonly name: string;
  readonly version: string;
  /** The folder of the release on github.com. */
  readonly release: string;
  /** By `process.platform`. The hosted runners are all x64. */
  readonly downloads: Readonly<Record<string, Download>>;
  readonly args: readonly string[];
}

const ACTIONLINT_VERSION = '1.7.12';
const ZIZMOR_VERSION = '1.30.1';

export const TOOLS: readonly Tool[] = [
  {
    name: 'actionlint',
    version: ACTIONLINT_VERSION,
    release: `rhysd/actionlint/releases/download/v${ACTIONLINT_VERSION}`,
    downloads: {
      linux: {
        file: `actionlint_${ACTIONLINT_VERSION}_linux_amd64.tar.gz`,
        sha256: '8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8',
      },
      win32: {
        file: `actionlint_${ACTIONLINT_VERSION}_windows_amd64.zip`,
        sha256: '6e7241b51e6817ea6a047693d8e6fed13b31819c9a0dd6c5a726e1592d22f6e9',
      },
    },
    args: [],
  },
  {
    name: 'zizmor',
    version: ZIZMOR_VERSION,
    release: `zizmorcore/zizmor/releases/download/v${ZIZMOR_VERSION}`,
    downloads: {
      linux: {
        file: 'zizmor-x86_64-unknown-linux-gnu.tar.gz',
        sha256: 'e65324f4430c2717591937edcec90ccbefaf14c174f8ec9415e03ca875b46e1a',
      },
      win32: {
        file: 'zizmor-x86_64-pc-windows-msvc.zip',
        sha256: 'b183b1e996eddfab9659f1e9b46e059f1ef1cf984a1f14e5da09f7876a4b3a1c',
      },
    },
    args: ['--offline', '--no-progress', '--persona', 'pedantic', '--min-severity', 'low', '.'],
  },
];

const ATTEMPTS = 3;
const TIMEOUT_MS = 60_000;

async function download(path: string): Promise<Buffer> {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(`https://github.com/${path}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch((error: unknown) => String(error));

    if (typeof response !== 'string' && response.ok)
      return Buffer.from(await response.arrayBuffer());

    if (attempt === ATTEMPTS)
      throw new Error(`${path}: ${typeof response === 'string' ? response : response.status}`);
  }
}

/** Fetches one tool, refuses it unless it is the file named here, and returns its path. */
async function install({ name, release, downloads }: Tool, folder: string): Promise<string> {
  const wanted = downloads[process.platform];

  // On a machine that is not one of the runners: the one that is installed there.
  if (!wanted) return name;

  const bytes = await download(`${release}/${wanted.file}`);
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  if (sha256 !== wanted.sha256) throw new Error(`${wanted.file} has the wrong sha256: ${sha256}`);

  mkdirSync(folder);
  writeFileSync(join(folder, wanted.file), bytes);

  // The tar of Windows itself reads zip files; the one of Git for Windows does not.
  const tar =
    process.platform === 'win32'
      ? join(process.env['SystemRoot'] ?? String.raw`C:\Windows`, 'System32', 'tar.exe')
      : 'tar';

  run(folder, tar, ['-xf', wanted.file]);

  const program = readdirSync(folder).find((file) => file === name || file === `${name}.exe`);

  if (program === undefined) throw new Error(`${wanted.file} has no ${name} in it`);

  return join(folder, program);
}

/** Lints the workflows of the repository in `root` with every tool. */
export async function lintWorkflows(root: string, scratch: string): Promise<void> {
  for (const tool of TOOLS) run(root, await install(tool, join(scratch, tool.name)), tool.args);
}
