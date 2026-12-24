/**
 * The difference between the settings files and GitHub, and the writes that would
 * close it. A write never deletes and never loosens: what would do either is
 * printed with the reason and left to a person.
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

/** The value a setting may move to on its own: moving away from it is a loosening. */
const STRICT: Record<string, boolean> = { allow_merge_commit: false, has_wiki: false };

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
    else if (STRICT[key] !== undefined && current === STRICT[key])
      out.add('different', `${key} is ${show(current)}, not turned on by --apply`);
    else {
      out.add('different', `${key} is ${show(current)}, the file says ${show(value)}`);
      patch[key] = value;
    }
  }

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
  const missing = topics.filter((topic) => !current.includes(topic));
  const extra = current.filter((topic) => !topics.includes(topic));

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
  const body = { ...current };
  const token = settings.actions.default_workflow_permissions;
  const approve = settings.actions.can_approve_pull_request_reviews;

  if (current.default_workflow_permissions !== token) {
    const loosens = current.default_workflow_permissions === 'read';

    out.add(
      'different',
      `default workflow token is ${current.default_workflow_permissions}, the file says ${token}` +
        (loosens ? ', not widened by --apply' : ''),
    );

    if (!loosens) body.default_workflow_permissions = token;
  }

  if (current.can_approve_pull_request_reviews !== approve) {
    out.add(
      'different',
      `Actions may create pull requests: ${current.can_approve_pull_request_reviews}, ` +
        `the file says ${approve}`,
    );

    body.can_approve_pull_request_reviews = approve;
  }

  if (show(body) !== show(current))
    out.writes.push({
      method: 'PUT',
      path: '/actions/permissions/workflow',
      body,
      says: `set the workflow token to ${show(body)}`,
    });

  return out;
}

/** Never written: setting one turns publishing or deploying on. */
function compareVariables(settings: Settings, live: Live): Result {
  const out = collector('variables');

  if (!live.variables.ok) {
    out.add('unknown', `the variables could not be read (${live.variables.why})`);

    return out;
  }

  const current = new Map(live.variables.value.map((one) => [one.name, one.value]));

  for (const [name, value] of Object.entries(settings.variables)) {
    const found = current.get(name);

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

  const extra = live.labels.value.filter((label) => !wanted.has(label.name.toLowerCase()));

  if (extra.length > 0)
    out.add('note', `left alone: ${extra.map((label) => `\`${label.name}\``).join(', ')}`);

  return out;
}

/** In the order the writes are made: the ruleset last, when the rest is in place. */
export function compare(settings: Settings, live: Live): Result {
  const results = [
    compareRepository,
    compareSecurity,
    compareActions,
    compareVariables,
    compareLabels,
    compareEnvironments,
    compareRuleset,
  ].map((one) => one(settings, live));

  return {
    items: results.flatMap((result) => result.items),
    writes: results.flatMap((result) => result.writes),
  };
}
