/**
 * Starts the services with the step of the generated ci.yml itself, so that step is
 * tested too, and returns the variables it sets for the steps after it.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { run, type Variables } from './sandbox.js';

interface Step {
  readonly name?: string;
  readonly run?: string;
  readonly env?: Variables;
}

const STEP = 'Start the services';

export function startServices(root: string, scratch: string): Variables {
  const workflow = Bun.YAML.parse(readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')) as {
    jobs: { gate?: { steps: readonly Step[] } };
  };

  const step = workflow.jobs.gate?.steps.find(({ name }) => name === STEP);

  if (step?.run === undefined) throw new Error(`the gate job of ci.yml has no step "${STEP}"`);

  const file = join(scratch, 'variables');

  writeFileSync(file, '');
  run(root, 'bash', ['-e', '-c', step.run], { ...step.env, GITHUB_ENV: file });

  const variables = Object.fromEntries(
    readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line.includes('='))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );

  // Without it a suite whose service is missing is skipped, and the gate is green.
  if (!Object.keys(variables).some((name) => name.endsWith('_REQUIRE_SERVICES')))
    throw new Error(`"${STEP}" does not make the services required`);

  return variables;
}
