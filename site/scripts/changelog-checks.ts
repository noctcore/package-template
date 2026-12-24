// What the changelog page must hold, shared by changelog.test.ts (against the view the page
// renders) and check-build.ts (against the built HTML).
import { join } from 'node:path';
import {
  idsIn,
  loadReleaseNotesConfig,
  pageProblems,
  publishedVersions,
  requiredAnchors,
} from '@noctcore/harness/release-notes';

export const REPO = join(import.meta.dir, '..', '..');
export const config = loadReleaseNotesConfig(REPO);

/** The version in package.json until the first release. It was never published. */
const UNRELEASED = '0.0.0';

/** The anchors the page must define: a section and an upgrading note per released version. */
export function requiredIds(published = publishedVersions(REPO, config)): string[] {
  const released = new Map(
    [...published].map(([name, versions]) => [name, versions.filter((v) => v !== UNRELEASED)]),
  );

  return requiredAnchors(released, config);
}

/** What is wrong with a built changelog page: a released version missing, or an id used twice. */
export function changelogProblems(html: string, required = requiredIds()): string[] {
  return pageProblems(idsIn(html), required);
}
