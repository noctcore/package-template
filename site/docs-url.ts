// Where the site is served. The one source is `site` in .noctcore/release-notes.json, the
// address the release notes link to, so the Astro config, the link check and the build check
// can never disagree with it or with each other.
import releaseNotes from '../.noctcore/release-notes.json' with { type: 'json' };

export interface DocsUrl {
  /** Scheme and host, such as `https://acme.github.io`. */
  readonly origin: string;
  /** The path under it without a slash at the end: `/limits`, or `` at the root of a domain. */
  readonly base: string;
}

export function splitDocsUrl(url: string): DocsUrl {
  const { origin, pathname } = new URL(url);

  return { origin, base: pathname.replace(/\/+$/u, '') };
}

export const DOCS_URL: DocsUrl = splitDocsUrl(releaseNotes.site);
