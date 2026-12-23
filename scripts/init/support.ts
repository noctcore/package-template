/** Shared by the tests of init. */
import { fileURLToPath } from 'node:url';

import type { Answers } from './answers.js';
import { readTree } from './tree.js';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** The template as it is now, so a file another change adds is tested the day it lands. */
export const template = readTree(ROOT);

export const ANSWERS: Answers = {
  scope: 'acme',
  name: 'rate-limit',
  description: 'Counts calls.',
  owner: 'Acme-Inc',
  maintainer: 'jane',
  holder: 'Jane Doe',
  extras: [],
  services: [],
  docs: 'https://docs.acme.dev/limits',
  profile: 'neutral',
};

/** The same answers as flags. */
export const FLAGS = {
  scope: 'acme',
  name: 'rate-limit',
  description: 'Counts calls',
  owner: 'Acme-Inc',
  maintainer: 'jane',
  holder: 'Jane Doe',
  extras: 'none',
  services: 'none',
  docs: 'https://docs.acme.dev/limits',
  profile: 'neutral',
};
