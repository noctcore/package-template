/**
 * Runs the rebuild commands so that an interrupt stops them and nothing else:
 * init has to live on, to clean up and to say how to undo the run.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { setImmediate, setTimeout } from 'node:timers/promises';

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
const WINDOWS = process.platform === 'win32';

/** How long a stopped command may take to end before it is killed. */
const GRACE_MS = 3_000;
const POLL_MS = 20;

/** Longest list of files for one command. Windows takes about 32,000 characters in all. */
const BATCH_CHARACTERS = 20_000;

/** One word of a printed command, so that no character in it means anything to the shell. */
export function quoted(word: string, windows = WINDOWS): string {
  if (!windows) return `'${word.replaceAll("'", String.raw`'\''`)}'`;

  // Double quotes work in cmd and in PowerShell, and Windows allows none in a file name. But
  // PowerShell expands `$` and a backtick in them and ends them at a curly quote. Those names
  // get single quotes, which cmd does not know: there is no spelling for both.
  return /[$`\u201c-\u201e]/u.test(word)
    ? `'${word.replace(/['\u2018-\u201b]/gu, '$&$&')}'`
    : `"${word}"`;
}

/** The paths as arguments, split so that each list fits in one command. */
export function inBatches(paths: readonly string[]): readonly (readonly string[])[] {
  const batches: string[][] = [];
  let room = 0;

  for (const path of paths) {
    // A name that starts with a dash would be read as a flag.
    const argument = `./${path}`;

    if (argument.length > room) {
      batches.push([]);
      room = BATCH_CHARACTERS;
    }

    batches.at(-1)?.push(argument);
    room -= argument.length + 1;
  }

  return batches;
}

/** Sends a signal to every process of the command. Returns false when none is left. */
function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pid, signal);

    return true;
  } catch {
    return false;
  }
}

async function groupEnds(pid: number): Promise<boolean> {
  for (let waited = 0; waited < GRACE_MS; waited += POLL_MS) {
    if (!signalGroup(pid, 0)) return true;

    await setTimeout(POLL_MS);
  }

  return false;
}

/** Ends the command with everything it started, so nothing writes behind the cleanup. */
async function stopTree({ pid }: ChildProcess): Promise<void> {
  if (pid === undefined) return;

  if (WINDOWS) {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

    return;
  }

  signalGroup(pid, 'SIGTERM');

  if (await groupEnds(pid)) return;

  signalGroup(pid, 'SIGKILL');
  await groupEnds(pid);
}

export interface Commands {
  /** Runs `bun <args>`, printed as `shown`. Throws when it fails, and when init was told to stop. */
  bun(args: readonly string[], shown?: string): Promise<void>;
  /** Throws when init was told to stop. */
  checkStopped(): Promise<void>;
  /** Gives the signals back their usual meaning. */
  release(): void;
}

/** From here on SIGINT, SIGTERM and SIGHUP end the running command instead of init. */
export function takeSignals(cwd: string): Commands {
  let stoppedBy: string | undefined;
  let stop: (() => void) | undefined;

  const onSignal = (signal: string) => {
    stoppedBy ??= signal;
    stop?.();
  };

  for (const signal of SIGNALS) process.on(signal, onSignal);

  const checkStopped = async () => {
    // A signal that came during synchronous work is delivered on the next turn.
    await setImmediate();

    if (stoppedBy !== undefined) throw new Error(`stopped by ${stoppedBy}`);
  };

  return {
    checkStopped,

    async bun(args, shown = args.join(' ')) {
      await checkStopped();
      console.log(`\n$ bun ${shown}`);

      const stopped = new Promise<'stopped'>((resolve) => {
        stop = () => resolve('stopped');
      });

      // Its own process group, so that one signal reaches all of it. Windows has
      // no groups, and `detached` would open a second console there.
      const child = spawn(process.execPath, args, {
        cwd,
        stdio: ['ignore', 'inherit', 'inherit'],
        detached: !WINDOWS,
      });

      const exit = once(child, 'exit') as Promise<[number | null]>;

      if ((await Promise.race([exit, stopped])) === 'stopped') await stopTree(child);

      const [code] = await exit;

      stop = undefined;
      await checkStopped();

      if (code !== 0) throw new Error(`bun ${shown} failed`);
    },

    release() {
      for (const signal of SIGNALS) process.off(signal, onSignal);
    },
  };
}
