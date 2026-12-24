/**
 * What each settings file may hold. A misspelled key would otherwise be read as
 * "not managed", and GitHub would look equal to a file that was never applied.
 */

/** A key ending in `?` may be left out. */
export type Shape =
  'string' | 'boolean' | 'number' | readonly [Shape] | { readonly [key: string]: Shape };

const REPOSITORY = {
  description: 'string',
  topics: ['string'],
  'has_issues?': 'boolean',
  'has_wiki?': 'boolean',
  'delete_branch_on_merge?': 'boolean',
  'allow_merge_commit?': 'boolean',
  'allow_squash_merge?': 'boolean',
  'allow_rebase_merge?': 'boolean',
} as const;

const RULE_PARAMETERS = {
  'allowed_merge_methods?': ['string'],
  'dismiss_stale_reviews_on_push?': 'boolean',
  'require_code_owner_review?': 'boolean',
  'require_last_push_approval?': 'boolean',
  'required_approving_review_count?': 'number',
  'required_review_thread_resolution?': 'boolean',
  'strict_required_status_checks_policy?': 'boolean',
  'do_not_enforce_on_create?': 'boolean',
  'required_status_checks?': [{ context: 'string', 'integration_id?': 'number' }],
} as const;

export const SHAPES: Record<string, Shape> = {
  'repo.json': {
    repository: REPOSITORY,
    actions: {
      default_workflow_permissions: 'string',
      can_approve_pull_request_reviews: 'boolean',
    },
    security: {
      'dependency_graph?': 'boolean',
      'dependabot_alerts?': 'boolean',
      'secret_scanning?': 'boolean',
      'secret_scanning_push_protection?': 'boolean',
      'private_vulnerability_reporting?': 'boolean',
    },
    variables: { 'RELEASES_ENABLED?': 'string', 'PAGES_ENABLED?': 'string' },
  },
  'ruleset.json': {
    name: 'string',
    target: 'string',
    enforcement: 'string',
    conditions: { ref_name: { include: ['string'], exclude: ['string'] } },
    rules: [{ type: 'string', 'parameters?': RULE_PARAMETERS }],
  },
  'labels.json': {
    labels: [{ name: 'string', color: 'string', description: 'string' }],
    package: { color: 'string', description: 'string' },
  },
  'environments.json': {
    environments: [{ name: 'string', reviewers: ['string'], branches: ['string'] }],
  },
};

/** The rule types the compare knows: a misspelled one would be sent as a new rule. */
const RULES = [
  'creation',
  'deletion',
  'non_fast_forward',
  'pull_request',
  'required_linear_history',
  'required_signatures',
  'required_status_checks',
];

function problems(value: unknown, shape: Shape, at: string): string[] {
  if (typeof shape === 'string')
    return typeof value === shape ? [] : [`${at} has to be a ${shape}`];

  if (Array.isArray(shape)) {
    const [item] = shape as readonly [Shape];

    if (!Array.isArray(value)) return [`${at} has to be a list`];

    return value.flatMap((one, index) => problems(one, item, `${at}[${index}]`));
  }

  if (value === null || typeof value !== 'object') return [`${at} has to be an object`];

  const keys = new Map(
    Object.entries(shape).map(([key, one]) => [
      key.replace(/\?$/u, ''),
      { shape: one, optional: key.endsWith('?') },
    ]),
  );

  const found = value as Record<string, unknown>;

  return [
    ...Object.keys(found)
      .filter((key) => !keys.has(key))
      .map((key) => `${at}.${key} is not a setting`),
    ...[...keys].flatMap(([key, one]) => {
      if (Object.hasOwn(found, key)) return problems(found[key], one.shape, `${at}.${key}`);

      return one.optional ? [] : [`${at}.${key} is missing`];
    }),
  ];
}

/** Throws, naming every key of the file that is not one of the settings. */
export function checkShape(file: string, value: unknown): void {
  const shape = SHAPES[file];
  const found = shape ? problems(value, shape, file) : [`${file} is not a settings file`];

  if (file === 'ruleset.json' && found.length === 0)
    for (const { type } of (value as { rules: { type: string }[] }).rules)
      if (!RULES.includes(type)) found.push(`${file}: \`${type}\` is not a rule`);

  if (found.length > 0) throw new Error(found.join('; '));
}
