/**
 * The settings in `.github/settings/`: how they are read, and what every compare
 * against GitHub returns. `repo-settings-compare.ts` compares them and
 * `setup-repo.ts` is the command.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { checkShape } from './repo-settings-shape';

export interface RulesetRule {
  type: string;
  parameters?: Record<string, unknown>;
}

export interface Ruleset {
  name: string;
  target: string;
  enforcement: string;
  conditions: { ref_name: { include: string[]; exclude: string[] } };
  bypass_actors?: unknown[];
  rules: RulesetRule[];
}

export interface Label {
  name: string;
  color: string;
  description: string;
}

export interface EnvironmentSetting {
  name: string;
  reviewers: string[];
  branches: string[];
}

export interface Settings {
  repository: Record<string, unknown> & { description: string; topics: string[] };
  actions: { default_workflow_permissions: string; can_approve_pull_request_reviews: boolean };
  security: Record<string, boolean>;
  variables: Record<string, string>;
  ruleset: Ruleset;
  labels: Label[];
  environments: EnvironmentSetting[];
}

export const KEPT = 'the files do not list it, and --apply never removes it';

export const show = (value: unknown): string => JSON.stringify(value) ?? 'nothing';

/** The items and writes of one area of the settings. */
export type Out = ReturnType<typeof collector>;

export function collector(area: string): Result & { add: (status: Status, text: string) => void } {
  const items: Item[] = [];
  const writes: Write[] = [];

  return { items, writes, add: (status, text) => items.push({ status, area, text }) };
}

export interface Package {
  /** The npm name, with its scope. */
  name: string;
  /** The folder in `packages/`, which is also its label. */
  folder: string;
}

/**
 * `different` and `unknown` decide the exit code. `note` is something on GitHub
 * that the files do not mention, and `skipped` a value that still has to be
 * filled in.
 */
export type Status = 'different' | 'unknown' | 'note' | 'skipped';

export interface Item {
  status: Status;
  area: string;
  text: string;
}

export interface Write {
  method: 'PATCH' | 'POST' | 'PUT';
  /** Below `repos/{owner}/{repo}`. */
  path: string;
  body?: unknown;
  says: string;
}

export interface Result {
  items: Item[];
  writes: Write[];
  /** What a person does first. Until then nothing is written and no npm command printed. */
  hold?: string[];
}

// Spelled in two parts, so that init, which replaces placeholders in every file,
// leaves this pattern as it is.
const UNFILLED = new RegExp(`${'tpl'}(?:owner|pkg|scope|maintainer|holder|description)`, 'iu');

export const unfilled = (value: string): boolean => UNFILLED.test(value);

function json(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function readPackages(root: string): Package[] {
  return readdirSync(join(root, 'packages'))
    .filter((folder) => existsSync(join(root, 'packages', folder, 'package.json')))
    .sort()
    .map((folder) => {
      const manifest = json(join(root, 'packages', folder, 'package.json')) as { name: string };

      return { name: manifest.name, folder };
    });
}

/** A package given on the command line, for a repository that is not this checkout. */
export function namedPackage(name: string): Package {
  return { name, folder: name.split('/').at(-1) ?? name };
}

export function readSettings(root: string, packages: readonly Package[]): Settings {
  const file = (name: string): unknown => {
    const value = json(join(root, '.github', 'settings', name));

    checkShape(name, value);

    return value;
  };

  const repo = file('repo.json') as Pick<
    Settings,
    'repository' | 'actions' | 'security' | 'variables'
  >;

  const labels = file('labels.json') as {
    labels: Label[];
    package: Omit<Label, 'name'>;
  };

  const variables = { ...repo.variables };

  // Without a docs workflow nothing reads this variable.
  if (!existsSync(join(root, '.github', 'workflows', 'docs.yml')))
    delete variables['PAGES_ENABLED'];

  return {
    ...repo,
    variables,
    ruleset: file('ruleset.json') as Ruleset,
    labels: [
      ...labels.labels,
      ...packages.map(({ folder }) => ({ name: `pkg: ${folder}`, ...labels.package })),
    ],
    environments: (file('environments.json') as { environments: EnvironmentSetting[] })
      .environments,
  };
}
