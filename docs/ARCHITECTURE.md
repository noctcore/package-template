# How the template is put together

The template is a real package: it installs, builds and tests under placeholder names. The init
script (`bun run init`) turns it into yours. This page is the contract between the two, and init
deletes it. `scripts/init/plan.test.ts` holds the real files to it.

## Placeholders

| Placeholder | Becomes | Example |
|---|---|---|
| `https://tplowner.github.io/tplpkg` | the docs URL, without a slash at the end. Asked on its own, so origin and base path are free; the default is this same address with the names filled in | `https://docs.acme.dev/limits` |
| `tplscope` | npm scope, without the `@` | `acme` |
| `tplpkg` | the package name, which is also the repository name and the folder in `packages/`: one value | `rate-limit` |
| `Tplpkg` | the same name in PascalCase, for titles and type names | `RateLimit` |
| `TPLPKG` | the same name in CONSTANT_CASE, for environment variables | `RATE_LIMIT` |
| `tplsuffix` | the last part of an extra package's name, in `template/package/` and in its two `bun.lock` entries | `testing` |
| `tplowner` | GitHub owner of the repository | `acme` |
| `tplmaintainer` | GitHub login that owns the code, reviews the `release` environment, and gets the Dependabot and Version Packages pull requests | `jane` |
| `tplholder` | licence holder | `Jane Doe` |
| `tplyear` | the year init runs in | `2027` |
| `Tpldescription.` | one-sentence description, with its full stop | |

- Replace all of them in one pass over file contents, `bun.lock` included, and over file and folder
  names. Match case and take the longest placeholder first, so an answer is never replaced again.
  `tplsuffix` is the exception: step 1 below replaces it in each copy, because every copy has its
  own value.
- `tplpkg` can become a name with a hyphen, so it never appears inside a code identifier or an SQL
  name. It starts with a letter and uses `a-z`, `0-9` and single hyphens. The scope, the suffixes
  and the logins may start with a digit. A login may have capitals and, for a managed account, end in `_`
  and a short code. So a name can be `null` or `123`: put it in quotes in YAML.
- The description and the holder are free text on one line. Escape them for the file: in JSON as a
  JSON string; in YAML inside single quotes, with each `'` doubled; in Markdown, and in the HTML
  inside it, write each of ``& < > " \ ` * _ [ ] { } | ~ # $`` as a numeric reference such as
  `&#42;`, and the first character too unless it is a letter (`- ` would start a list).
  `LICENSE` takes them as they are. They never appear in code, and in YAML, page frontmatter
  included, the quoted string is the whole value of its line. Init refuses any other place.
- Refuse free text with a line break, an invisible character or `${{`, which GitHub Actions would
  evaluate inside any quotes.
- Refuse an answer that contains a placeholder. After init, no path and no tracked file, `bun.lock`
  included, contains a placeholder of this table or `tpl:`, in upper or lower case.

## Markers

An optional block sits between two comment lines, each alone on its line, in the comment style of
the file (`#`, `//` or `<!-- -->`):

```yaml
# tpl:if redis postgres
...kept when at least one listed option is on...
# tpl:end
```

Blocks do not nest and have no "else". A kept block loses only its two marker lines. JSON has no
comments, so JSON files are edited as data; a dependency object left empty is removed.
Any other line with `tpl:` in it is an error.

## Options

`src`, `tests` and `package.json` are those of `packages/tplpkg` unless a path says otherwise.

| Option | On when | Off removes these files | Off removes these JSON keys |
|---|---|---|---|
| `redis` | services include Redis | `src/redis.ts`, `tests/integration/redis.int.test.ts` | `exports["./redis"]`, `ioredis` in `peerDependencies`, `peerDependenciesMeta`, `devDependencies` and `scripts/runtime-dependencies.json` |
| `postgres` | services include Postgres | `src/postgres.ts`, `tests/integration/postgres.int.test.ts` | `exports["./postgres"]`, `pg` and `@types/pg` in `devDependencies` |
| `docs` | a docs site is wanted | `site/`, `.github/workflows/docs.yml`, `scripts/docs-workflow.test.ts` | the `site` workspace and the `docs:*` scripts in the root `package.json` |
| `no-docs` | `docs` is off | | |
| `noctcore` | the profile is `noctcore`, not `neutral` | `site/src/styles/tokens.noctcore.css` | `@fontsource-variable/manrope` and `@fontsource/dm-mono` in `dependencies` of `site/package.json` |

**No service at all** also removes `docker-compose.yml`, `.env.example`,
`vitest.integration.config.ts`, `tests/integration/`, `tests/support/services.ts`, the
`test:integration` script in both `package.json` files and the `services:*` scripts. The root `gate`
script loses every `bun run` step whose script is gone. Every workflow step that needs a service
sits in a `tpl:if redis postgres` block.

**Docs on or off** changes these values:

| Where | Docs on | Docs off |
|---|---|---|
| `homepage` in every package's `package.json` | the docs URL and `/` | `https://github.com/tplowner/tplpkg#readme` |
| `site` in `.noctcore/release-notes.json` | the docs URL | `https://github.com/tplowner/tplpkg/tree/main` |
| the `// Learn:` line in `tests/traps/T*.test.ts` | the docs URL and `/learn/traps/#t<n>` | `https://github.com/tplowner/tplpkg/blob/main/packages/tplpkg/tests/traps/TRAPS.md` |

With docs off, a link to the docs site anywhere else has to sit in a `tpl:if docs` block, or init
stops.

The release notes tool adds `/changelog/` and the `Docs:` paths to `site`. Under `tree/main` both
open files of the repository; under the plain repository URL they would be dead links.

## Extra packages

Any number of packages named `tplpkg-<suffix>`. Each is a copy of `template/package/` in
`packages/tplpkg-<suffix>/`, private like the first. Each one also gets a line in:

| File | Line |
|---|---|
| `.changeset/config.json` | its npm name in the one `fixed` group |
| `.noctcore/release-notes.json` | its npm name in `packages`; `label` becomes `` `@tplscope/tplpkg*` `` |
| `scripts/runtime-dependencies.json` | its npm name with three empty lists |
| `.github/ISSUE_TEMPLATE/bug_report.yml` | its npm name in the `package` options, under the first one |
| `.github/labeler.yml` | a `pkg: tplpkg-<suffix>` label for its folder |
| `api/` | nothing by hand, `api:update` writes the report |
| `bun.lock` | the two entries of `template/package`, once per copy, so the versions stay locked |
| `bunfig.toml` | nothing, a workspace package is linked and never waits for a release age |

## Repository settings

`scripts/setup-repo.ts` compares GitHub with `.github/settings/`. Init keeps the four files and the
`scripts/repo-settings*.ts` and `scripts/setup-repo*.ts` files, renames none of them, and only
replaces the placeholders in them: the description in `repo.json` (escaped as a JSON string) and the
reviewer in `environments.json`.

Nothing else needs an edit. The `pkg:` labels come from the folders of `packages/`, so extra
packages get theirs, and `PAGES_ENABLED` is ignored once `docs.yml` is gone. The required checks in
`ruleset.json` do not depend on the options.

## Order of work

1. Drop files, blocks and JSON keys, set the docs values, and copy the extra packages with their
   suffix filled in.
2. Move `template/README.md` and `template/LICENSE` over the files of the same name at the root.
   Remove `template/`, its `template/package` workspace, `docs/ARCHITECTURE.md` and the reports in
   `api/`.
3. Replace the placeholders, in `bun.lock` as plain text too. Only then run `bun install`, which
   keeps the locked versions and drops what is no longer used, and `bun install --lockfile-only`,
   which sorts the new names.
4. Rebuild what is generated: `bun run release-notes changelog`, `bun run build`,
   `bun run api:update`, and last format every file git knows, because a name changes line lengths.
5. Scan every path and file. Only when nothing is left: delete `scripts/init.ts`, `scripts/init/`,
   `scripts/generate/`, `.github/workflows/template-generate.yml` and the `init` script, and write
   `.noctcore/template.json` with the version of the template and the answers.

Steps 1 to 3 are worked out in memory first, so `--dry-run` and a refused answer write nothing. A run
that fails later prints the commands that undo it: `git restore --staged --worktree .` and
`git clean -fd`, both at the root, then `bun install`. They also drop every change a person made since init started writing.

- **Only on `main`:** the workflows and the `release` environment name that branch, and a git without
  settings makes `master`. Init refuses any other branch and prints the command that leads to `main`.
  It renames nothing itself. A dry run works on every branch.
- **Before it writes:** init refuses a tree with changes, with files hidden by `git update-index`, or
  with a person's ignored file in a folder it moves or deletes, or where it wants to create a file. It
  looks before the questions, after them, and once more right before the first write.
- **Finished or not:** a finished run is known by `.noctcore/template.json`, not by the name in
  `package.json`, because `bun create` puts the name of the new folder there. Init sets that name
  itself. `.noctcore/init-started` is there from the first write to the last. While it is, init refuses
  to start and asks to undo that run first.
- **Interrupted:** Ctrl+C, SIGTERM and SIGHUP stop the running command with everything it started.
  Init then removes the build output in the folders it touched, which `git clean` would keep, and
  prints the undo. On Windows this holds for Ctrl+C. Closing the window or ending the task there gives
  a program no time to clean up.
- **Killed at once** (SIGKILL, a power cut, a closed window on Windows): nothing cleans up or prints.
  Undo as above and delete every folder in `packages/` except `tplpkg`, or the gate fails on a package
  without a manifest.

Packages stay `"private": true` until their first release, so nothing can publish them early.

## Tested on real packages

`.github/workflows/template-generate.yml` makes a package for each case in `scripts/generate/cases.ts`
on every pull request and once a week. They run without any git settings, so the first branch is
`master` until the commands of the README are followed. Each one is committed, cloned, installed from
the lockfile and held to its own gate, its docs build, actionlint, zizmor and a second leftover scan. That scan shares
no code with the one in init, and it reads the packed tarballs too. The `no-docs` case ends by
removing the ESLint plugins as the README says, and runs the gate again. Another job plants what
init has to refuse, and one gives the commands of the guides to bash, zsh and PowerShell. To run one case here,
stage your changes and run `bun scripts/generate/package.ts two-packages`.
