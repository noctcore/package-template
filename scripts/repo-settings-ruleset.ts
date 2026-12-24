/** The ruleset on the default branch: GitHub's and the file's, merged to the stricter of the two. */
import {
  collector,
  type Out,
  show,
  KEPT,
  type Result,
  type RulesetRule,
  type Settings,
} from './repo-settings';
import type { Heads, Live, LiveRuleset } from './repo-settings-live';

interface Check {
  context: string;
  integration_id?: number;
}

// GitHub ignores the case of a check's name.
const sameContext = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Says why this check may not be required, when no pull request has had it from that app. */
function neverRuns(check: Check, heads: Heads, out: Out): boolean {
  const app = check.integration_id;

  const produced = heads.checks.some(
    (one) => sameContext(one.context, check.context) && (app === undefined || one.app === app),
  );

  if (produced) return false;

  const what = `required check \`${check.context}\` is not added`;

  if (heads.failed === undefined)
    out.add(
      'different',
      `${what}: no recent pull request head has it${app === undefined ? '' : ` from app ${app}`}, ` +
        'so every pull request would block. Open a first pull request, wait for it to go green, ' +
        'then run this again',
    );
  else out.add('unknown', `${what}: the pull request heads could not be read (${heads.failed})`);

  return true;
}

/** A rule that is new on GitHub, without the checks it may not require yet. */
function newRule(rule: RulesetRule, heads: Heads, out: Out): RulesetRule | undefined {
  if (rule.type !== 'required_status_checks') return rule;

  const checks = (rule.parameters?.['required_status_checks'] ?? []) as Check[];
  const usable = checks.filter((check) => !neverRuns(check, heads, out));

  // GitHub refuses the rule without a check.
  return usable.length === 0
    ? undefined
    : { ...rule, parameters: { ...rule.parameters, required_status_checks: usable } };
}

function mergeChecks(
  wanted: RulesetRule,
  current: RulesetRule,
  heads: Heads,
  out: Out,
): RulesetRule {
  const want = (wanted.parameters?.['required_status_checks'] ?? []) as Check[];
  const have = (current.parameters?.['required_status_checks'] ?? []) as Check[];
  const merged = have.map((check) => ({ ...check }));

  for (const check of want) {
    const found = merged.find((one) => sameContext(one.context, check.context));

    if (!found) {
      if (neverRuns(check, heads, out)) continue;

      out.add('different', `required check \`${check.context}\` is missing`);
      merged.push(check);
    } else if (found.integration_id === undefined && check.integration_id !== undefined) {
      out.add('different', `required check \`${check.context}\` accepts a status from any app`);

      if (!neverRuns(check, heads, out)) found.integration_id = check.integration_id;
    } else if (check.integration_id !== found.integration_id)
      out.add('different', `required check \`${check.context}\` is pinned to another app, kept`);
  }

  for (const check of have.filter((one) => !want.some((w) => sameContext(w.context, one.context))))
    out.add('different', `required check \`${check.context}\`: ${KEPT}`);

  return {
    ...current,
    parameters: {
      ...current.parameters,
      ...strictFlags(wanted, current, out),
      required_status_checks: merged,
    },
  };
}

/** The flags that protect more when they are off. */
const OFF_IS_STRICT = new Set(['do_not_enforce_on_create']);

/** A flag moves to its stricter value only; one that is stricter already stays. */
function strictFlags(wanted: RulesetRule, current: RulesetRule, out: Out): Record<string, boolean> {
  const flags: Record<string, boolean> = {};

  for (const [key, value] of Object.entries(wanted.parameters ?? {})) {
    if (typeof value !== 'boolean') continue;

    const has = current.parameters?.[key] === true;

    if (value === has) continue;

    const strict = !OFF_IS_STRICT.has(key);

    out.add(
      'different',
      `${wanted.type}.${key} is ${has}, the file says ${value}` +
        (has === strict ? ', not loosened by --apply' : ''),
    );

    flags[key] = strict;
  }

  return flags;
}

function mergeReviews(wanted: RulesetRule, current: RulesetRule, out: Out): RulesetRule {
  const count = 'required_approving_review_count';
  const methods = 'allowed_merge_methods';
  const want = Number(wanted.parameters?.[count] ?? 0);
  const have = Number(current.parameters?.[count] ?? 0);

  if (want !== have)
    out.add(
      'different',
      `approving reviews: ${have}, the file says ${want}` +
        (have > want ? ', not lowered by --apply' : ''),
    );

  const allowed = (wanted.parameters?.[methods] ?? []) as string[];
  const open = (current.parameters?.[methods] ?? ['merge', 'squash', 'rebase']) as string[];
  const both = open.filter((method) => allowed.includes(method));
  const same = both.length === allowed.length && both.length === open.length;

  if (!same)
    out.add(
      'different',
      `merge methods are ${open.join(', ')}, the file says ${allowed.join(', ')}`,
    );

  return {
    ...current,
    parameters: {
      ...current.parameters,
      ...strictFlags(wanted, current, out),
      [count]: Math.max(want, have),
      // An empty list would not be a rule GitHub takes, so it stays as it is.
      [methods]: both.length > 0 ? both : open,
    },
  };
}

function mergeRules(
  wanted: RulesetRule[],
  current: RulesetRule[],
  heads: Heads,
  out: Out,
): RulesetRule[] {
  const rules = current.map((rule) => {
    const want = wanted.find((one) => one.type === rule.type);

    if (!want) {
      out.add('different', `rule \`${rule.type}\`: ${KEPT}`);

      return rule;
    }

    if (rule.type === 'required_status_checks') return mergeChecks(want, rule, heads, out);

    return rule.type === 'pull_request' ? mergeReviews(want, rule, out) : rule;
  });

  for (const rule of wanted.filter((one) => !current.some((c) => c.type === one.type))) {
    out.add('different', `rule \`${rule.type}\` is missing`);

    const usable = newRule(rule, heads, out);

    if (usable) rules.push(usable);
  }

  return rules;
}

/** What `GET .../rulesets/{id}` returns today. */
const KNOWN = [
  '_links',
  'bypass_actors',
  'conditions',
  'created_at',
  'current_user_can_bypass',
  'enforcement',
  'id',
  'name',
  'node_id',
  'rules',
  'source',
  'source_type',
  'target',
  'updated_at',
];

/** GitHub's name for each merge method among the repository's settings. */
const ALLOW: Record<string, string> = {
  merge: 'allow_merge_commit',
  squash: 'allow_squash_merge',
  rebase: 'allow_rebase_merge',
};

/**
 * A rule that allows only methods the repository has off would leave nothing able to
 * merge. --apply turns no method on, so the ruleset waits.
 */
function holdsBack(rules: readonly RulesetRule[], live: Live, out: Out): boolean {
  const rule = rules.find((one) => one.type === 'pull_request');
  const methods = (rule?.parameters?.['allowed_merge_methods'] ?? []) as string[];

  if (methods.length === 0) return false;
  if (methods.some((method) => live.repository[ALLOW[method] ?? ''] === true)) return false;

  out.add(
    'different',
    `the ruleset is not written: it allows ${methods.join(', ')} only, and the repository has ` +
      'none of them on, so nothing could merge. Turn one on under Settings, General, ' +
      'Pull Requests, then run this again',
  );

  return true;
}

function updateRuleset(
  wanted: Settings['ruleset'],
  current: LiveRuleset,
  live: Live,
  out: Out,
): void {
  const { include, exclude } = current.conditions.ref_name;
  const missing = wanted.conditions.ref_name.include.filter((ref) => !include.includes(ref));

  if (current.enforcement !== wanted.enforcement)
    out.add('different', `\`${wanted.name}\` is ${current.enforcement}, not ${wanted.enforcement}`);
  if (missing.length > 0)
    out.add('different', `\`${wanted.name}\` does not cover ${missing.join(', ')}`);
  if (exclude.length > 0) out.add('different', `\`${wanted.name}\` excludes ${exclude.join(', ')}`);
  // GitHub leaves the list out for a token that may not write the ruleset.
  if (current.bypass_actors === undefined)
    out.add('unknown', `\`${wanted.name}\`: its bypass actors could not be read`);
  else if (current.bypass_actors.length > 0)
    out.add('different', `\`${wanted.name}\` has bypass actors: ${KEPT}`);

  const body = {
    name: current.name,
    target: current.target,
    // An active ruleset stays active, whatever the file says.
    enforcement: current.enforcement === 'active' ? 'active' : wanted.enforcement,
    conditions: {
      ...current.conditions,
      ref_name: { ...current.conditions.ref_name, include: [...include, ...missing] },
    },
    ...(current.bypass_actors ? { bypass_actors: current.bypass_actors } : {}),
    rules: mergeRules(wanted.rules, current.rules, live.heads, out),
  };

  const before = {
    name: current.name,
    target: current.target,
    enforcement: current.enforcement,
    conditions: current.conditions,
    ...(current.bypass_actors ? { bypass_actors: current.bypass_actors } : {}),
    rules: current.rules,
  };

  // Only when something tightens: what is kept as it is needs no write. And never a PUT
  // of a ruleset that was not read whole.
  if (current.bypass_actors === undefined || stable(body) === stable(before)) return;

  const lost = Object.keys(current).filter((key) => !KNOWN.includes(key));

  if (lost.length > 0)
    out.add(
      'unknown',
      `\`${wanted.name}\` is not written: GitHub returns ${lost.join(', ')}, which a write ` +
        'might reset',
    );
  else if (!holdsBack(body.rules, live, out))
    out.writes.push({
      method: 'PUT',
      path: `/rulesets/${current.id}`,
      body,
      says: tightening(current.name, current.rules, body.rules),
    });
}

const contexts = (rules: readonly RulesetRule[]): string[] =>
  rules.flatMap((rule) =>
    ((rule.parameters?.['required_status_checks'] ?? []) as Check[]).map((check) => check.context),
  );

/** Names the checks it adds: one the repository never runs would block every pull request. */
function tightening(name: string, before: RulesetRule[], after: RulesetRule[]): string {
  const added = contexts(after).filter(
    (context) => !contexts(before).some((one) => sameContext(one, context)),
  );

  const checks = added.length === 0 ? '' : `, requiring ${added.join(', ')}`;

  return `tighten the ruleset \`${name}\`${checks}`;
}

/** JSON with sorted keys and sorted lists, to compare what GitHub may reorder. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).sort().join(',')}]`;
  if (value === null || typeof value !== 'object') return show(value);

  return `{${Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, one]) => `${key}:${stable(one)}`)
    .join(',')}}`;
}

export function compareRuleset(settings: Settings, live: Live): Result {
  const out = collector('ruleset');
  const wanted = settings.ruleset;

  if (!live.rulesets.ok) {
    out.add('unknown', `the rulesets could not be read (${live.rulesets.why})`);

    return out;
  }

  const { names, managed } = live.rulesets.value;

  for (const name of names.filter((one) => one !== (managed?.name ?? wanted.name)))
    out.add('note', `ruleset \`${name}\` left alone`);

  if (managed) updateRuleset(wanted, managed, live, out);
  else {
    out.add('different', `ruleset \`${wanted.name}\` is missing`);

    const rules = wanted.rules.flatMap((rule) => newRule(rule, live.heads, out) ?? []);
    const checks = contexts(rules);

    if (holdsBack(rules, live, out)) return out;

    out.writes.push({
      method: 'POST',
      path: '/rulesets',
      body: { ...wanted, rules },
      says:
        `create the ruleset \`${wanted.name}\`` +
        (checks.length === 0 ? ' without a required check' : `, requiring ${checks.join(', ')}`),
    });
  }

  return out;
}
