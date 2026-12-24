/** The deployment environments: who has to approve, and which branches may use them. */
import {
  collector,
  type Out,
  KEPT,
  unfilled,
  type EnvironmentSetting,
  type Result,
} from './repo-settings';
import type { Settings } from './repo-settings';
import type { Live, LiveEnvironment } from './repo-settings-live';

interface Reviewer {
  type: string;
  id: number;
}

const CUSTOM = { protected_branches: false, custom_branch_policies: true };

/** The reviewers to have after the write: the live ones, or else the file's. */
function reviewersFor(
  wanted: EnvironmentSetting,
  current: LiveEnvironment | undefined,
  users: Live['users'],
  out: Out,
): { reviewers: Reviewer[]; added: boolean } {
  const rule = current?.protection_rules?.find((one) => one.type === 'required_reviewers');
  const have = rule?.reviewers ?? [];
  const reviewers = have.map((one) => ({ type: one.type, id: one.reviewer.id }));
  const names = have.map((one) => one.reviewer.login ?? one.reviewer.slug ?? '?');
  const filled = wanted.reviewers.filter((login) => !unfilled(login));
  const at = `\`${wanted.name}\``;

  if (filled.length < wanted.reviewers.length)
    out.add('skipped', `${at} reviewer: still the template's placeholder`);

  for (const login of filled.filter((one) => users[one] === undefined))
    out.add('unknown', `${at}: the reviewer ${login} could not be looked up`);

  if (have.length === 0) {
    // A missing environment is already said to be missing.
    if (current) out.add('different', `${at} has no required reviewer`);

    const added = filled.flatMap((login) =>
      users[login] === undefined ? [] : [{ type: 'User', id: users[login] }],
    );

    return { reviewers: added, added: added.length > 0 };
  }

  // GitHub ignores the case of logins.
  const lower = names.map((name) => name.toLowerCase());
  const absent = filled.filter((login) => !lower.includes(login.toLowerCase()));

  const extra = names.filter(
    (name) => !filled.some((login) => login.toLowerCase() === name.toLowerCase()),
  );

  if (absent.length > 0)
    out.add(
      'different',
      `${at} is not reviewed by ${absent.join(', ')}: not added by --apply, because ` +
        'one more reviewer is one more person who can approve alone',
    );
  if (filled.length > 0 && extra.length > 0)
    out.add('different', `${at} reviewer ${extra.join(', ')}: ${KEPT}`);

  return { reviewers, added: false };
}

/**
 * What to do about the branches. Only a limit that is new is written: adding to one that
 * is there, or replacing "protected branches", could let a branch deploy that may not now.
 */
function branchesFor(
  wanted: EnvironmentSetting,
  current: LiveEnvironment | undefined,
  branches: Live['environments'],
  out: Out,
): { limit: boolean; add: string[] } {
  const at = `\`${wanted.name}\``;
  const policy = current?.deployment_branch_policy;
  const only = wanted.branches.join(', ');
  const byHand = `under Settings, Environments, ${at}, deployment branches and tags`;

  if (!policy) {
    if (current) out.add('different', `${at} accepts every branch, not ${only} alone`);

    return { limit: true, add: wanted.branches };
  }

  const none = { limit: false, add: [] };

  if (!policy.custom_branch_policies) {
    out.add(
      'different',
      `${at} accepts every protected branch, not ${only} alone: not changed by --apply. ` +
        `Select the branches by hand ${byHand}`,
    );

    return none;
  }

  const read = branches.ok ? branches.value.branches[wanted.name] : undefined;

  if (!read?.ok) {
    out.add('unknown', `${at}: its branch list could not be read (${read?.why ?? 'not asked'})`);

    return none;
  }

  // Branch names are git refs, so their case counts.
  const have = read.value.map((one) => (one.type === 'tag' ? `tag ${one.name}` : one.name));
  const missing = wanted.branches.filter((name) => !have.includes(name));
  const extra = have.filter((name) => !wanted.branches.includes(name));

  if (extra.length > 0)
    out.add('different', `${at} also accepts ${extra.join(', ')}: ${KEPT}; remove it ${byHand}`);
  if (missing.length > 0)
    out.add(
      'different',
      `${at} does not accept ${missing.join(', ')}: not added by --apply. Add it by hand ${byHand}`,
    );

  return none;
}

function environmentWrites(
  wanted: EnvironmentSetting,
  live: Live,
  environments: Live['environments'],
  out: Out,
): void {
  if (!environments.ok) return;

  const spelled = environments.value.spelled[wanted.name];
  const read = environments.value.found[wanted.name];
  const exists = spelled !== undefined;

  if (exists && !read?.ok) {
    out.add('unknown', `\`${wanted.name}\` could not be read (${read?.why ?? 'not asked'})`);

    return;
  }

  const current = read?.ok ? read.value : undefined;

  if (!exists) out.add('different', `\`${wanted.name}\` is missing`);

  const { reviewers, added } = reviewersFor(wanted, current, live.users, out);
  const { limit, add } = branchesFor(wanted, current, environments, out);
  const name = spelled ?? wanted.name;
  const path = `/environments/${encodeURIComponent(name)}`;

  // An environment without a reviewer is what the release workflow refuses.
  if (!exists && reviewers.length === 0) return;

  const rules = current?.protection_rules ?? [];
  const wait = rules.find((one) => one.type === 'wait_timer')?.wait_timer;
  const self = rules.find((one) => one.type === 'required_reviewers')?.prevent_self_review;

  // A PUT replaces the protection, so it repeats everything that is there.
  if (added || limit)
    out.writes.push({
      method: 'PUT',
      path,
      body: {
        ...(wait === undefined ? {} : { wait_timer: wait }),
        prevent_self_review: self ?? false,
        reviewers: reviewers.length > 0 ? reviewers : null,
        deployment_branch_policy: limit ? CUSTOM : (current?.deployment_branch_policy ?? null),
      },
      says: `protect the environment \`${name}\``,
      ...(exists
        ? {
            then:
              `check Settings, Environments, \`${name}\`, "Allow administrators to bypass": ` +
              'the API has no field for it',
          }
        : {}),
    });

  for (const branch of add)
    out.writes.push({
      method: 'POST',
      path: `${path}/deployment-branch-policies`,
      body: { name: branch, type: 'branch' },
      says: `let \`${branch}\` use the environment \`${name}\``,
    });
}

export function compareEnvironments(settings: Settings, live: Live): Result {
  const out = collector('environments');
  const { environments } = live;

  if (!environments.ok) {
    out.add('unknown', `the environments could not be read (${environments.why})`);

    return out;
  }

  for (const wanted of settings.environments) environmentWrites(wanted, live, environments, out);

  const known = Object.values(environments.value.spelled);

  for (const name of environments.value.names.filter((one) => !known.includes(one)))
    out.add('note', `environment \`${name}\` left alone`);

  return out;
}
