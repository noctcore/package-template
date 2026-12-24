/**
 * The difference between the settings files and GitHub, and the writes that would
 * close it. `--apply` never deletes and never loosens a setting; what would do
 * either is printed for a person.
 */
import {
  collector,
  type Out,
  show,
  unfilled,
  KEPT,
  type Result,
  type Settings,
} from './repo-settings';
import type { Write } from './repo-settings';
import { compareEnvironments } from './repo-settings-environment';
import type { Live } from './repo-settings-live';
import { compareRuleset } from './repo-settings-ruleset';

/** Where each setting that --apply never turns on is, for the person who does. */
const NEVER_ON: Record<string, string> = {
  allow_merge_commit: 'Pull Requests',
  allow_squash_merge: 'Pull Requests',
  allow_rebase_merge: 'Pull Requests',
  delete_branch_on_merge: 'Pull Requests',
  has_issues: 'Features',
  has_wiki: 'Features',
};

const METHODS = ['allow_merge_commit', 'allow_squash_merge', 'allow_rebase_merge'];

/** The two ways for a person to turn it on. */
const byHand = (key: string, repository: string): string =>
  `. Turn it on under Settings, General, ${NEVER_ON[key]}, or run ` +
  `\`gh api -X PATCH repos/${repository} -F ${key}=true\``;

/** GitHub refuses a repository without a merge method, so the last one stays on. */
function keepOneMethod(patch: Record<string, unknown>, live: Live, out: Out): void {
  const left = METHODS.filter((key) => (patch[key] ?? live.repository[key]) !== false);

  if (left.length > 0) return;

  for (const key of METHODS.filter((one) => patch[one] === false)) {
    delete patch[key];
    out.add('different', `${key} stays on until another merge method is on`);
  }
}

/**
 * A release needs a public repository: GitHub Free, Pro and Team have required reviewers
 * only there, and npm takes provenance from nowhere else.
 */
function compareVisibility(live: Live): Result {
  const out = collector('repository');
  const isPrivate = live.repository['private'];

  if (isPrivate === false) return out;

  if (isPrivate === true)
    out.add(
      'different',
      'it is private, and a release needs a public one: GitHub Free, Pro and Team have required ' +
        'reviewers only there, and npm provenance does not work from a private one. Make it ' +
        'public first, under Settings, General, Danger Zone',
    );
  else out.add('unknown', "private: not in GitHub's answer, and a release needs a public one");

  return { ...out, hold: ['make the repository public'] };
}

/**
 * Every workflow, and the branch limit of the `release` environment, name `main`. The ruleset
 * covers the default branch, so written now it would protect the wrong one.
 */
function compareDefaultBranch(live: Live): Result {
  const out = collector('repository');
  const branch = live.repository['default_branch'];

  if (branch === 'main') return out;

  if (typeof branch === 'string')
    out.add(
      'different',
      `the default branch is ${show(branch)}, and the workflows and the release run only for ` +
        `\`main\`. ${mainByHand(live, branch)}`,
    );
  else out.add('unknown', "default_branch: not in GitHub's answer, and a release needs `main`");

  return { ...out, hold: ['make `main` the default branch'] };
}

/** GitHub refuses to rename a branch to a name that is taken. */
function mainByHand({ name, main }: Live, branch: string): string {
  const rename =
    `\`gh api -X POST repos/${name}/branches/${encodeURIComponent(branch)}/rename ` +
    '-f new_name=main`';

  const choose = `\`gh api -X PATCH repos/${name} -f default_branch=main\``;

  if (!main.ok)
    return `Rename it with ${rename}, or, if there is a \`main\` already, choose that: ${choose}`;

  return main.value
    ? `There is a \`main\` already. Make it the default one with ${choose}`
    : `Rename it with ${rename}`;
}

function compareRepository(settings: Settings, live: Live): Result {
  const out = collector('repository');
  const patch: Record<string, unknown> = {};
  const { topics, ...wanted } = settings.repository;

  for (const [key, value] of Object.entries(wanted)) {
    const current = live.repository[key];

    if (typeof value === 'string' && unfilled(value))
      out.add('skipped', `${key}: still the template's placeholder`);
    else if (current === undefined) out.add('unknown', `${key}: not in GitHub's answer`);
    else if ((current ?? '') === value) continue;
    else if (NEVER_ON[key] !== undefined && value === true)
      out.add(
        'different',
        `${key} is ${show(current)}, not turned on by --apply${byHand(key, live.name)}`,
      );
    else {
      out.add('different', `${key} is ${show(current)}, the file says ${show(value)}`);
      patch[key] = value;
    }
  }

  keepOneMethod(patch, live, out);

  if (Object.keys(patch).length > 0)
    out.writes.push({
      method: 'PATCH',
      path: '',
      body: patch,
      says: `set ${Object.keys(patch).join(', ')}`,
    });

  compareTopics(topics, live, out);

  return out;
}

function compareTopics(topics: readonly string[], live: Live, out: Out): void {
  if (topics.length === 0) return;

  const current = (live.repository['topics'] ?? []) as string[];
  // GitHub stores topics in lower case.
  const wanted = topics.map((topic) => topic.toLowerCase());
  const missing = wanted.filter((topic) => !current.includes(topic));
  const extra = current.filter((topic) => !wanted.includes(topic));

  if (extra.length > 0) out.add('note', `topics ${extra.join(', ')}: ${KEPT}`);
  if (missing.length === 0) return;

  out.add('different', `topics ${missing.join(', ')} are missing`);

  out.writes.push({
    method: 'PUT',
    path: '/topics',
    body: { names: [...current, ...missing] },
    says: `add topics ${missing.join(', ')}`,
  });
}

interface Toggle {
  key: string;
  current: boolean | undefined;
  why: string;
}

function securityState(live: Live): Toggle[] {
  const analysis = (key: string): Toggle => {
    const status = live.repository.security_and_analysis?.[key]?.status;

    return {
      key,
      current: status === undefined ? undefined : status === 'enabled',
      why: 'GitHub shows it to an admin only',
    };
  };

  const read = (key: string, value: Live['alerts']): Toggle => ({
    key,
    current: value.ok ? value.value : undefined,
    why: value.ok ? '' : value.why,
  });

  const { reporting } = live;

  return [
    read('dependency_graph', live.graph),
    read('dependabot_alerts', live.alerts),
    analysis('secret_scanning'),
    analysis('secret_scanning_push_protection'),
    read(
      'private_vulnerability_reporting',
      reporting.ok ? { ok: true, value: reporting.value.enabled } : reporting,
    ),
  ];
}

function securityWrites(enable: readonly string[]): Write[] {
  const writes: Write[] = [];
  const scanning = enable.filter((key) => key.startsWith('secret_scanning'));

  // Turning on the alerts turns on the dependency graph as well.
  if (enable.some((key) => key === 'dependency_graph' || key === 'dependabot_alerts'))
    writes.push({
      method: 'PUT',
      path: '/vulnerability-alerts',
      says: 'turn on Dependabot alerts and the dependency graph',
    });
  if (scanning.length > 0)
    writes.push({
      method: 'PATCH',
      path: '',
      body: {
        security_and_analysis: Object.fromEntries(
          scanning.map((key) => [key, { status: 'enabled' }]),
        ),
      },
      says: `turn on ${scanning.join(', ')}`,
    });
  if (enable.includes('private_vulnerability_reporting'))
    writes.push({
      method: 'PUT',
      path: '/private-vulnerability-reporting',
      says: 'turn on private vulnerability reporting',
    });

  return writes;
}

function compareSecurity(settings: Settings, live: Live): Result {
  const out = collector('security');
  const enable: string[] = [];

  for (const { key, current, why } of securityState(live)) {
    const wanted = settings.security[key];

    if (wanted === undefined) continue;

    if (current === undefined) out.add('unknown', `${key}: could not be read (${why})`);
    else if (current && !wanted) out.add('different', `${key} is on, not turned off by --apply`);
    else if (!current && wanted) {
      out.add('different', `${key} is off`);
      enable.push(key);
    }
  }

  out.writes.push(...securityWrites(enable));

  return out;
}

function compareActions(settings: Settings, live: Live): Result {
  const out = collector('actions');

  if (!live.workflow.ok) {
    out.add('unknown', `workflow permissions: could not be read (${live.workflow.why})`);

    return out;
  }

  const current = live.workflow.value;
  const token = settings.actions.default_workflow_permissions;
  const approve = settings.actions.can_approve_pull_request_reviews;
  const has = current.can_approve_pull_request_reviews;
  const body = { ...current };

  if (current.default_workflow_permissions !== token) {
    const loosens = current.default_workflow_permissions === 'read';

    out.add(
      'different',
      `default workflow token is ${current.default_workflow_permissions}, the file says ${token}` +
        (loosens ? ', not widened by --apply' : ''),
    );

    if (!loosens) body.default_workflow_permissions = token;
  }

  if (has !== approve) {
    if (approve) out.add('different', approveByHand(live.name, body.default_workflow_permissions));
    else {
      out.add('different', 'Actions may create and approve pull requests, the file says no');
      body.can_approve_pull_request_reviews = false;
    }
  }

  if (show(body) !== show(current))
    out.writes.push({
      method: 'PUT',
      path: '/actions/permissions/workflow',
      body,
      says: `set the workflow permissions to ${show(body)}`,
    });

  return out;
}

/** GitHub ties creating pull requests to approving them, so a person turns it on. */
function approveByHand(repository: string, token: string): string {
  return (
    'Actions may not create pull requests, which the release workflow needs: --apply never ' +
    'turns it on. Tick "Allow GitHub Actions to create and approve pull requests" under ' +
    'Settings, Actions, General, Workflow permissions, or run ' +
    `\`gh api -X PUT repos/${repository}/actions/permissions/workflow ` +
    `-f default_workflow_permissions=${token} -F can_approve_pull_request_reviews=true\``
  );
}

/** Never written: setting one turns publishing or deploying on. */
function compareVariables(settings: Settings, live: Live): Result {
  const out = collector('variables');

  if (!live.variables.ok) {
    out.add('unknown', `the variables could not be read (${live.variables.why})`);

    return out;
  }

  // GitHub ignores the case of variable names and stores them in upper case.
  const current = new Map(live.variables.value.map((one) => [one.name.toUpperCase(), one.value]));

  for (const [name, value] of Object.entries(settings.variables)) {
    const found = current.get(name.toUpperCase());

    if (found !== value)
      out.add(
        'different',
        `${name} is ${found === undefined ? 'not set' : show(found)}, ${show(value)} turns it on: ` +
          'set it by hand when that step is due',
      );
  }

  return out;
}

function compareLabels(settings: Settings, live: Live): Result {
  const out = collector('labels');

  if (!live.labels.ok) {
    out.add('unknown', `the labels could not be read (${live.labels.why})`);

    return out;
  }

  // GitHub treats label names without regard to case.
  const current = new Set(live.labels.value.map((label) => label.name.toLowerCase()));
  const wanted = new Set(settings.labels.map((label) => label.name.toLowerCase()));

  for (const label of settings.labels.filter((one) => !current.has(one.name.toLowerCase()))) {
    out.add('different', `\`${label.name}\` is missing`);

    out.writes.push({
      method: 'POST',
      path: '/labels',
      body: label,
      says: `create the label \`${label.name}\``,
    });
  }

  for (const label of settings.labels) {
    const found = live.labels.value.find(
      (one) => one.name.toLowerCase() === label.name.toLowerCase(),
    );

    if (!found) continue;

    const colour = (found.color ?? label.color).toLowerCase() !== label.color.toLowerCase();
    const text = (found.description ?? '') !== label.description;

    if (colour || text)
      out.add(
        'note',
        `\`${found.name}\` has another ${[colour && 'colour', text && 'description']
          .filter(Boolean)
          .join(' and ')}, left as it is`,
      );
  }

  const extra = live.labels.value.filter((label) => !wanted.has(label.name.toLowerCase()));

  if (extra.length > 0)
    out.add('note', `left alone: ${extra.map((label) => `\`${label.name}\``).join(', ')}`);

  return out;
}

/** In the order the writes are made: the ruleset last, when the rest is in place. */
export function compare(settings: Settings, live: Live): Result {
  const compared = [
    compareRepository,
    compareSecurity,
    compareActions,
    compareVariables,
    compareLabels,
    compareEnvironments,
    compareRuleset,
  ].map((one) => one(settings, live));

  const results = [compareVisibility(live), compareDefaultBranch(live), ...compared];
  const hold = results.flatMap((result) => result.hold ?? []);

  return {
    items: results.flatMap((result) => result.items),
    writes: results.flatMap((result) => result.writes),
    ...(hold.length > 0 ? { hold } : {}),
  };
}
