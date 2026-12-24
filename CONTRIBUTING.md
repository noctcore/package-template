# Contributing

## Before you start

- Open an issue with one of the forms first for anything larger than a small fix, so we agree on
  the shape before you write code. A stricter default or a trap the package should prevent goes in
  the "Feature or safer default" form.
- A vulnerability never goes in a public issue: see [SECURITY.md](SECURITY.md).
- Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Layout

```text
packages/tplpkg/src            the package, one file per entry in its `exports`
packages/tplpkg/tests          unit tests
packages/tplpkg/tests/traps    one numbered test per trap, listed in TRAPS.md
<!-- tpl:if redis postgres -->
packages/tplpkg/tests/integration   *.int.test.ts against real services
<!-- tpl:end -->
api/                           the public API as a report, one file per entry point
scripts/                       the checks of `bun run gate`, the release steps, the repository settings
```

## Checks

```sh
bun install
bun run gate
```

<!-- tpl:if redis postgres -->
The integration tests need Docker. Copy the service URLs, start the services before the gate, and stop
them after it:

```sh
cp .env.example .env
bun run services:up
bun run gate
bun run services:down
```

<!-- tpl:end -->

`bun run gate` runs `format:check`, `build`, `typecheck`, `lint`, `check:api`, `check:deps`,
`check:workflows`, `check:package`, `check:changesets` and `test`.

<!-- tpl:if redis postgres -->
- The gate ends with `test:integration`, which reads the service URLs from the environment or from `.env`. A suite whose URL
  is missing is skipped locally; CI sets `TPLPKG_REQUIRE_SERVICES=1`, which makes that a failure.
<!-- tpl:end -->
- `bun run format` rewrites every file with Prettier; `format:check` only reports.
- `bun run lint` uses type information, so never run it with `--cache`. `bunx eslint . --fix`
  applies the blank-line rules.
- `bun run check:api` compares the public API (runtime export names and the emitted declarations)
  of every entry in the package's `exports` with its report in `api/`. A new entry without a report
  fails. When a change to the API is intended, run `bun run api:update` after
  the build and commit the new report with the change.
- `bun run check:deps` fails when the package gains a runtime dependency that is not in
  `scripts/runtime-dependencies.json`. Adding one needs a reason.

## Conventions

- Commits are `type(scope): lowercase summary`, one logical change each.
- Every source module starts with a comment that says which trap or mistake it exists for.
- A default that prevents a trap gets a row in `packages/tplpkg/tests/traps/TRAPS.md` and a test that
  shows the trap: an integration test when the behaviour lives in a service, a type test
  (`@ts-expect-error`) when the protection is a type.
- An interface that others implement gets one shared test suite that runs against every
  implementation, like `packages/tplpkg/tests/support/claim-store-contract.ts`.
- Library code never writes to the `console`.
<!-- tpl:if noctcore -->
- No em or en dashes in code, comments or docs.
<!-- tpl:end -->
- One blank line between logical steps: lint asks for one before a `return`, after a run of
  declarations, and around blocks and multi-line statements.
- A lint exception goes in a scoped `files` override in `eslint.config.js` with the reason, never
  in an inline disable comment.

## Changesets

A pull request that changes the published package carries a changeset (`bun run changeset`)
written for someone reading the changelog, in the entry format of
[.changeset/README.md](.changeset/README.md): a one-line summary, then the optional
`Behaviour change:`, `Action needed:` and `Docs:` paragraphs. `bun run check:changesets` checks it.
Changes that release nothing opt out with `bun run changeset --empty`.
