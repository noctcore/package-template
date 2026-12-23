# How the template is put together

The template is a real package: it installs, builds and tests under placeholder names. The init
script turns it into yours. This page is the contract between the two, and init deletes it.

## Placeholders

Plain words, replaced everywhere in file contents and in file and folder names. Matching is
case-sensitive, so the three spellings of the package name are three rows.

| Placeholder | Becomes | Example |
|---|---|---|
| `tplscope` | npm scope, without the `@` | `@acme/rate-limit` |
| `tplpkg` | package name, repository name, docs base path, folder in `packages/`, report names in `api/` | `rate-limit` |
| `Tplpkg` | the same name in PascalCase, for titles and type names | `RateLimit` |
| `TPLPKG` | the same name in CONSTANT_CASE, for environment variables | `RATE_LIMIT_REQUIRE_SERVICES` |
| `tplowner` | GitHub owner of the repository and of the docs origin `tplowner.github.io` | `acme` |
| `tplmaintainer` | GitHub login for CODEOWNERS and Dependabot | `jane` |
| `tplholder` | licence holder | `Jane Doe` |
| `Tpldescription.` | one-sentence description, with its full stop | |

`tplpkg` can become a name with a hyphen, so never use it inside a code identifier or an SQL name.
After init, nothing may match `tpl` followed by a word above, or `tpl:`, in any case.

## Markers

An optional block sits between two comment lines, each alone on its line, in the comment style of
the file (`#`, `//` or `<!-- -->`):

```yaml
# tpl:if redis postgres
...kept when at least one listed option is on...
# tpl:end
```

Blocks do not nest and have no "else". A kept block loses only its two marker lines. JSON has no
comments, so JSON files are edited as data.

## Options

| Option | On when | Whole files | JSON keys |
|---|---|---|---|
| `redis` | services include Redis | `src/redis.ts`, `tests/integration/redis.int.test.ts`, `api/tplpkg.redis.api.txt` | `exports["./redis"]`, `ioredis` in `peerDependencies`, `peerDependenciesMeta`, `devDependencies` and `scripts/runtime-dependencies.json` |
| `postgres` | services include Postgres | `src/postgres.ts`, `tests/integration/postgres.int.test.ts`, `api/tplpkg.postgres.api.txt` | `exports["./postgres"]`, `pg` and `@types/pg` in `devDependencies` |
| `docs` | a docs site is wanted | `site/` | the `site` workspace and the `docs:*` scripts |
| `noctcore` | the profile is `noctcore`, not `neutral` | | |

`src`, `tests` and the dependency keys are those of `packages/tplpkg`. With no service at all,
`docker-compose.yml`, `.env.example`, `tests/support/services.ts` and the `services:*` scripts go too.

## Files that init moves or rebuilds

- `template/README.md` and `template/LICENSE` replace the files of the same name at the root.
- `CHANGELOG.md`, `bun.lock` and `api/` are generated: run `harness release-notes changelog`,
  `bun install`, then `bun run build && bun run api:update`.
- `packages/tplpkg` stays `"private": true` until its first release, so nothing can publish it early.
