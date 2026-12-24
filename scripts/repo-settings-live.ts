/**
 * Reads what GitHub has, through `gh api`. Every value is either read or marked
 * unreadable: a refused or failed request never counts as "nothing there".
 */
import type { Ruleset, Settings, Write } from './repo-settings';

export interface GhResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** `gh` with these arguments, and this on its standard input. */
export type Gh = (args: readonly string[], input?: string) => GhResult;

/** No shell, so it behaves the same on Windows. */
export const realGh: Gh = (args, input) => {
  const run = Bun.spawnSync(['gh', ...args], {
    ...(input === undefined ? {} : { stdin: Buffer.from(input) }),
  });

  return {
    exitCode: run.exitCode ?? 1,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
};

export interface Answer {
  /** The HTTP status, or 0 when there was no answer. */
  status: number;
  body: unknown;
  why: string;
}

export type Read<T> = { ok: true; value: T } | { ok: false; why: string };

export function call(gh: Gh, method: string, path: string, body?: unknown): Answer {
  const input = body === undefined ? undefined : JSON.stringify(body);
  const args = ['api', '-i', '--method', method, path];
  let run: GhResult;

  try {
    run = gh(input === undefined ? args : [...args, '--input', '-'], input);
  } catch (error) {
    return { status: 0, body: undefined, why: `gh could not be run: ${String(error)}` };
  }

  const status = Number(/^HTTP\/[\d.]+ (\d{3})/u.exec(run.stdout)?.[1] ?? 0);
  const gap = /\r?\n\r?\n/u.exec(run.stdout);
  const text = gap ? run.stdout.slice(gap.index + gap[0].length).trim() : '';
  let parsed: unknown;

  try {
    parsed = text === '' ? undefined : JSON.parse(text);
  } catch {
    return { status: 0, body: undefined, why: 'GitHub answered with something that is not JSON' };
  }

  const reason =
    status === 0 ? run.stderr.trim().replace(/\s+/gu, ' ') || 'no answer' : `HTTP ${status}`;

  return { status, body: parsed, why: reason };
}

function get<T>(gh: Gh, path: string): Read<T> {
  const answer = call(gh, 'GET', path);

  return answer.status === 200
    ? { ok: true, value: answer.body as T }
    : { ok: false, why: answer.why };
}

/** Every page of a list, `pick` taking the entries out of one answer. */
function list<T>(gh: Gh, path: string, size: number, pick: (body: unknown) => T[]): Read<T[]> {
  const all: T[] = [];

  for (let page = 1; ; page++) {
    const separator = path.includes('?') ? '&' : '?';
    const read = get<unknown>(gh, `${path}${separator}per_page=${size}&page=${page}`);

    if (!read.ok) return read;

    const entries = pick(read.value);

    all.push(...entries);

    if (entries.length < size) return { ok: true, value: all };
  }
}

/** An on or off setting answered with 204 and 404. */
function presence(gh: Gh, path: string, admin: boolean): Read<boolean> {
  const answer = call(gh, 'GET', path);

  if (answer.status === 204) return { ok: true, value: true };
  // Without admin rights GitHub also answers 404 to hide the setting.
  if (answer.status === 404 && admin) return { ok: true, value: false };

  return { ok: false, why: answer.why };
}

export interface LiveRepository extends Record<string, unknown> {
  permissions?: { admin?: boolean };
  security_and_analysis?: Record<string, { status?: string } | undefined>;
}

export interface LiveRuleset extends Ruleset {
  id: number;
}

export interface LiveEnvironment {
  protection_rules?: {
    type: string;
    wait_timer?: number;
    prevent_self_review?: boolean;
    reviewers?: { type: string; reviewer: { id: number; login?: string; slug?: string } }[];
  }[];
  deployment_branch_policy?: {
    protected_branches: boolean;
    custom_branch_policies: boolean;
  } | null;
}

export interface Environments {
  names: string[];
  found: Record<string, Read<LiveEnvironment>>;
  branches: Record<string, Read<{ name: string; type?: string }[]>>;
}

export interface Live {
  repository: LiveRepository;
  workflow: Read<{
    default_workflow_permissions: string;
    can_approve_pull_request_reviews: boolean;
  }>;
  alerts: Read<boolean>;
  graph: Read<boolean>;
  reporting: Read<{ enabled: boolean }>;
  variables: Read<{ name: string; value: string }[]>;
  labels: Read<{ name: string }[]>;
  rulesets: Read<{ names: string[]; managed: LiveRuleset | undefined }>;
  environments: Read<Environments>;
  /** The id of each reviewer the files name, when GitHub knows the login. */
  users: Record<string, number>;
}

function readRuleset(gh: Gh, base: string, wanted: Ruleset): Live['rulesets'] {
  const all = list(
    gh,
    `${base}/rulesets?includes_parents=false`,
    100,
    (body) => body as { id: number; name: string; target?: string }[],
  );

  if (!all.ok) return all;

  const names = all.value.map((ruleset) => ruleset.name);

  // A tag ruleset may carry the same name; its target is not in every answer.
  const id = all.value.find(
    (ruleset) =>
      ruleset.name === wanted.name && (ruleset.target ?? wanted.target) === wanted.target,
  )?.id;

  if (id === undefined) return { ok: true, value: { names, managed: undefined } };

  const managed = get<LiveRuleset>(gh, `${base}/rulesets/${id}`);

  return managed.ok ? { ok: true, value: { names, managed: managed.value } } : managed;
}

function readEnvironments(gh: Gh, base: string, wanted: readonly string[]): Live['environments'] {
  const all = list(
    gh,
    `${base}/environments`,
    100,
    (body) => (body as { environments: { name: string }[] }).environments,
  );

  if (!all.ok) return all;

  const names = all.value.map((environment) => environment.name);
  const environments: Environments = { names, found: {}, branches: {} };

  for (const name of wanted.filter((one) => names.includes(one))) {
    const at = `${base}/environments/${encodeURIComponent(name)}`;
    const found = get<LiveEnvironment>(gh, at);

    environments.found[name] = found;

    if (found.ok && found.value.deployment_branch_policy?.custom_branch_policies)
      environments.branches[name] = list(
        gh,
        `${at}/deployment-branch-policies`,
        100,
        (body) => (body as { branch_policies: { name: string; type?: string }[] }).branch_policies,
      );
  }

  return { ok: true, value: environments };
}

/** Everything the compare needs, or the reason the repository itself cannot be read. */
export function readLive(gh: Gh, repository: string, settings: Settings): Read<Live> {
  const base = `repos/${repository}`;
  const repo = get<LiveRepository>(gh, base);

  if (!repo.ok) return repo;

  const admin = repo.value.permissions?.admin === true;
  const sbom = get<unknown>(gh, `${base}/dependency-graph/sbom`);
  const users: Record<string, number> = {};

  for (const login of settings.environments.flatMap((environment) => environment.reviewers)) {
    const user = get<{ id: number }>(gh, `users/${encodeURIComponent(login)}`);

    if (user.ok) users[login] = user.value.id;
  }

  return {
    ok: true,
    value: {
      repository: repo.value,
      workflow: get(gh, `${base}/actions/permissions/workflow`),
      alerts: presence(gh, `${base}/vulnerability-alerts`, admin),
      // GitHub does not say whether the graph is off or the token may not see it.
      graph: sbom.ok ? { ok: true, value: true } : sbom,
      reporting: get(gh, `${base}/private-vulnerability-reporting`),
      variables: list(
        gh,
        `${base}/actions/variables`,
        30,
        (body) => (body as { variables: { name: string; value: string }[] }).variables,
      ),
      labels: list(gh, `${base}/labels`, 100, (body) => body as { name: string }[]),
      rulesets: readRuleset(gh, base, settings.ruleset),
      environments: readEnvironments(
        gh,
        base,
        settings.environments.map((environment) => environment.name),
      ),
      users,
    },
  };
}

export function send(gh: Gh, repository: string, write: Write): Answer {
  return call(gh, write.method, `repos/${repository}${write.path}`, write.body);
}
