# Changesets

This folder holds [changesets](https://github.com/changesets/changesets): one Markdown file per pending
change, recording how `@tplscope/tplpkg` bumps and why. Add one with `bun run changeset` and commit it with
the change. A change that releases nothing (tests or docs inside the package) adds an empty one with
`bun run changeset --empty`.

During 0.x, a change that weakens a default or removes a check, or one that changes behaviour a running
app would notice (a call that worked before is now refused, a stored key gets a new name), is `minor` with a
"Behaviour change" paragraph. New features are `minor`. Fixes are `patch`. From 1.0, breaking changes are
`major`. See `SECURITY.md`.

## The entry format

The text of a changeset is one entry of the release notes (the GitHub release, the root CHANGELOG.md and
the docs changelog page, if there is a docs site, are all rendered from it):

```md
---
'@tplscope/tplpkg': minor
---

Add `example()`, which refuses a key that was used in the last minute.

Behaviour change: a second call with the same key inside a minute is now refused.

Action needed: pass `{ window: 0 }` to keep the old behaviour.

<!-- tpl:if docs -->
Docs: /build/getting-started/
<!-- tpl:end -->
<!-- tpl:if no-docs -->
Docs: /README.md
<!-- tpl:end -->

Any further paragraph is the entry's full text.
```

- The first paragraph is a one-line summary of at most 200 characters.
- `Behaviour change:` what a running app would notice or what can break on upgrade.
- `Action needed:` what a user has to do.
<!-- tpl:if docs -->
- `Docs:` one path on the docs site.
<!-- tpl:end -->
<!-- tpl:if no-docs -->
- `Docs:` one file in this repository, as a path that starts with `/`.
<!-- tpl:end -->

Each label starts its paragraph, written exactly as above, with the text on the same line. All three are
optional. `bun run check:changesets` checks every pending changeset, and the `changeset` workflow runs it
on every pull request. See the
[release notes guide](https://noctcore.github.io/harness/guides/release-notes/).
