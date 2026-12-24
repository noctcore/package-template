# Releasing

Releases are driven by [changesets](https://github.com/changesets/changesets) and the `release`
workflow (`.github/workflows/release.yml`). All packages share one version.

Each step below says who does it: **You**, or **Automatic** for GitHub Actions. A new repository
needs [the first day](#the-first-day) and [the first release](#the-first-release) once, in that
order. After that only [every release](#every-release) is left.

## Every release

1. **You:** add a changeset (`bun run changeset`) to each pull request that changes a published
   package, in the entry format of [.changeset/README.md](.changeset/README.md). The `changeset`
   workflow fails a pull request that changes a package without one. A change that releases nothing
   adds `bun run changeset --empty`.
2. **Automatic:** when changesets land on `main`, the release workflow opens or updates a **Version
   Packages** pull request, with no approval. Its diff shows the versions and the exact release notes.
3. **You:** close and reopen that pull request, or push an empty commit to its branch. It is pushed
   with `GITHUB_TOKEN`, so GitHub starts no CI for it on its own. Merge it when the checks are green.
4. **Automatic:** the merge starts the `publish` job when no changesets are pending and npm does not
   have the version yet. The job waits for your approval.
5. **You:** approve it: open the run under Actions, then "Review deployments".
6. **Automatic:** it builds and tests, publishes to npm, pushes the `<name>@<version>` tags and
   creates one GitHub release, `v<version>`. Nothing else publishes.

Pending changesets combine: two minors waiting at once release as one minor.

## The first day

Start when the code is on `main` on GitHub, in a **public** repository. A release needs both:

- The workflows and the `release` environment name `main`. If the default branch has another name,
  the script below writes nothing and prints the command that changes it.
- GitHub Free, Pro and Team have required reviewers only in public repositories, and npm provenance
  does not work from a private one. In a private repository the script below writes nothing, and
  the CodeQL, `dependency review` and `zizmor` checks are red without GitHub's paid code security.

You need admin rights on the repository, and `gh` logged in (`gh auth login`).

1. **Automatic:** the first push runs CI, CodeQL and the workflow linter. The release and Scorecard
   workflows skip their jobs until step 4 of the first release.
2. **You:** see which settings are missing. This only reads:

   ```sh
   bun scripts/setup-repo.ts
   ```

   It compares GitHub with `.github/settings/` and ends with the npm commands for the first release.
   Leave those for that day.
3. **You:** write the settings. It asks you to type the repository name first:

   ```sh
   bun scripts/setup-repo.ts --apply
   ```

   `--apply` writes only what is missing from this list:

   - the description, and the topics if `repo.json` has any
   - the wiki and merge commits, which it turns off
   - Dependabot alerts with the dependency graph, secret scanning with push protection, and private
     vulnerability reports, which it turns on
   - a read-only token as the default for workflows
   - the labels in `labels.json`, and one `pkg:` label per package
   - the `release` environment, with `tplmaintainer` as reviewer and `main` as the only branch
   - a rule set for `main`: pull requests only, no force push, no deletion, and the checks of step 7

   It never deletes and never loosens a setting. Do not change these settings on GitHub while
   `--apply` runs: a change made in the moment before a write can be lost.
4. **You:** do by hand what it prints and does not write. The release needs one of them: tick "Allow
   GitHub Actions to create and approve pull requests" (Settings, Actions, General). When an
   organisation owns the repository, its own setting can block that box: an owner allows it first in
   the settings of the organisation, under Actions, General. In a new repository it also lists
   "Automatically delete head branches" (Settings, General, Pull Requests), and the variables that
   turn on releases and the docs site. Leave the variables for later.
5. **You:** open a first pull request. A good one replaces the example code in `packages/tplpkg/src`
   and `packages/tplpkg/tests`, the trap `T01` with its row in `TRAPS.md`, and the text about claims
   in `README.md`, `CONTRIBUTING.md` and the docs. Fill in "What counts" in
   `SECURITY.md` as well. Run `bun run build` and `bun run api:update` when the public API changed,
   then `bun run gate`.
6. **Automatic:** the checks run. `ci ok`, `changeset status`, `codeql · javascript-typescript` and
   `dependency review` have to be green.
7. **You:** require those four checks, now that a pull request has had them. Run the same command
   again, then merge:

   ```sh
   bun scripts/setup-repo.ts --apply
   ```

   A check that never runs blocks every pull request, so the script does not require one it has not
   seen.

### Settings by hand

Without the script, set these yourself. The files in `.github/settings/` have every value.

1. Create the `release` environment (Settings, Environments): yourself as required reviewer,
   deployment branches limited to `main`. A job that names an environment that does not exist makes
   GitHub create it with no protection, so the `plan` job refuses to go on to `publish` when the
   environment is missing, has no required reviewer or accepts every branch. It does not check
   which branches or tags the limit names, so make sure that is `main` alone.
2. Allow GitHub Actions to create pull requests (Settings, Actions, General).
3. Create the labels the workflows, issue forms and Dependabot use, if they do not exist:
   `release`, `dependencies`, `ci`, `bug`, `enhancement`, `documentation`, `area: testing`,
   `area: docs` and one `pkg:` label per package (`pkg: tplpkg`, as in `.github/labeler.yml`).
4. Turn on the dependency graph (Settings, Code security). The `dependency review` check fails
   without it.
5. Add a rule set for `main` that requires a pull request and the four checks above.

## The first release

npm accepts a release from this repository only through a connection called a trusted publisher, and
it can be added only to a package that exists. So you create each name once by hand, with an empty
placeholder version. The real versions all come from the workflow.

1. **You:** open a pull request that removes `"private": true` from each `packages/*/package.json`
   you want to publish. In the same pull request, say in `.changeset/first-release.md` what the
   package does, in one sentence: it is the release note. Do not start it with "First release:",
   because a word or two with a colon is read as a label; `bun run check:changesets` tells you. The
   changed file also counts as the changeset of this pull request, and without one the
   `changeset status` check fails. Merge it when it is green. A private package is never published,
   and its version is not raised.
2. **You:** see what npm would get. This publishes nothing:

   ```sh
   bun run release:dry-run
   ```

3. **You:** create each package name on npm, logged in (`npm login`) with 2FA. `@tplscope` has to be
   your npm user name, or an npm organisation you may publish to. The repository has to be public by
   now. Use a new empty folder outside this repository for each one:

   ```sh
   npm init --yes --scope=@tplscope
   npm pkg set name=@tplscope/tplpkg version=0.0.1 repository.type=git repository.url=git+https://github.com/tplowner/tplpkg.git
   npm publish --access public
   ```

4. **You:** turn releases on, which also turns on the Scorecard workflow. Setting a variable starts
   nothing, so start the workflow as well:

   ```sh
   gh variable set RELEASES_ENABLED --body true --repo tplowner/tplpkg
   gh workflow run release.yml --ref main --repo tplowner/tplpkg
   ```

5. **Automatic:** the workflow opens the Version Packages pull request for `0.1.0`. The `plan` job
   warns that `0.0.0` is not on npm. That is expected here: `0.0.0` was never meant to be published.
6. **You:** close and reopen that pull request so its checks run, then merge it.
7. **Automatic:** the merge starts the workflow again, and the `publish` job waits for your approval.
   If `plan` fails instead, it says what is wrong with the `release` environment.
8. **You:** while `publish` waits, bind each package to the `release` environment, as described
   [below](#bind-each-package-to-the-release-environment). Not earlier: an unused connection expires
   after 2 days.
9. **You:** approve the run: Actions, the waiting run, "Review deployments".
10. **Automatic:** it publishes `0.1.0`, pushes the tags and creates the GitHub release `v0.1.0`.
11. **You:** check the version on npm, then mark the placeholder so nobody installs it:

    ```sh
    npm view @tplscope/tplpkg version
    npm deprecate @tplscope/tplpkg@0.0.1 "Empty placeholder, use a later version"
    ```

### A package you add later

1. **You:** add its name where the packages are listed: `fixed` in `.changeset/config.json`, so it gets
   the version of the others, `packages` in `.noctcore/release-notes.json`,
   `scripts/runtime-dependencies.json`, the `package` options in
   `.github/ISSUE_TEMPLATE/bug_report.yml`, and a `pkg:` label in `.github/labeler.yml`. Create that
   label with `bun scripts/setup-repo.ts --apply`.
2. **You:** do step 1 above for it, with a changeset of its own (`bun run changeset`).
   `.changeset/first-release.md` is used up by the first release.
3. **You:** create its name on npm (step 3), and merge the Version Packages pull request. While
   `publish` waits, bind the new package (step 8), then approve the run.
4. **You:** mark its placeholder as deprecated (step 11).

## The release approval

`publish` is the only job in `release.yml` with `id-token: write`, and the only one in the `release`
environment. It stops until the run is approved in the Actions UI, or a repository admin bypasses
the protection. A push with nothing to publish skips it, so nobody is asked to approve nothing.

A manual run from `main` reaches `publish`, and asks for the approval, only when no changesets are
pending and at least one package is public. With changesets pending it only updates the Version Packages pull request (with only empty
changesets pending it does nothing). A manual run from any other branch does nothing.

A `publish` run that waits for its approval holds the workflow's concurrency group, so a later push
to `main` queues behind it. Approve or reject it promptly.

npm shows a trusted publish a few minutes after the job ends, so `plan` also counts a version as
published when its `<name>@<version>` tag exists on origin. If a second approval request appears
right after a release, reject it.

## Recovery

- **A queued run was cancelled because a newer push replaced it** (GitHub keeps one waiting run per
  concurrency group), and it should have published: treat it as a rejected one, below.
- **A publish was rejected, or failed before any package was published, and nothing new is pending
  on `main`:** run the `release` workflow by hand from `main` and approve `publish`.
- **The same, but a new changeset has landed on `main` since:** a manual run no longer reaches
  `publish`. Re-run the original run from its page under Actions. A re-run plans at that run's own
  commit, where nothing was pending. The `plan` job of the newer run warns about the version it
  leaves unpublished.
- **Never re-run an old publish after a newer version of one of its packages is out:** it may move
  the `latest` tag back to the older version (inferred from `changeset publish` tagging what it
  publishes as `latest`; not tested).
- **A publish stopped part way:** re-run the original run from its page under Actions. Do not start
  a manual run: when `main` has moved, it would tag the remaining packages on another commit. The
  re-run publishes the rest and skips what is on npm. If the GitHub release is still missing
  afterwards, see the next item.
- **Everything is published but the GitHub release is missing:** run the workflow by hand from
  `main` and approve `publish`. It creates the missing release when the per-package tags exist, and
  does nothing when the release is already there. With a changeset pending on `main`, a manual run
  does not get there: on an up to date `main` with the tags fetched, run
  `bun run release-notes release --recover` (needs `gh auth login`).

GitHub re-runs a workflow run only up to
[30 days after its first run](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs);
after that, a manual run from `main` still publishes the version while no changesets are pending,
and otherwise it stays unpublished and its changes ship with that package's next version.

Never run `npm publish` by hand for a real version, and never push release tags by hand.

## npm

Publishing uses npm trusted publishing. There is no npm token in this repository.

- **OIDC** is how the job logs in: GitHub signs a short-lived identity for the run, and npm accepts it
  in place of a token.
- **Provenance** is a signed public record of the commit and the workflow that built a version. Every
  version carries it.

### Bind each package to the `release` environment

Each package needs a trusted publisher that names the environment `release`. One that names no
environment accepts a `release.yml` on any branch that drops `environment:`, so the approval is not
enforced against someone who can push a branch. A package can have up to 10 connections and one
cannot be edited, so adding a bound one beside an unbound one is not enough. **You** do all of this:

1. **If a package already has a connection that names no environment, delete it first**, on every
   package at once (package, Settings, Trusted publishing). From then on CI cannot publish with it,
   so it fails closed. (Inferred: the npm docs do not say what a publish gets when no connection is
   left.) A new package has none.
2. **Add the bound connection only while a `publish` run is waiting for your approval**, then
   approve the run. An unused connection expires after 2 days. Add a GitHub Actions connection:
   owner `tplowner`, repository `tplpkg`, workflow `release.yml`, environment `release`, and allow
   `npm publish`. The packages are released together, so bind all of them while that one run waits.
3. **If a connection expired, delete it** before you add it again.

npm does not check the values when you save them, so a typo shows only when the publish fails.

The same from a terminal, logged in with 2FA. `npm trust` needs npm 11.15.0 or later, which is newer
than the npm that comes with Node 22; `npm install --global npm@latest` updates it. List the
connections first:

```sh
npm trust list @tplscope/tplpkg
```

Delete one that names no environment, with its id in place of `ID_FROM_THE_LIST`:

```sh
npm trust revoke @tplscope/tplpkg --id=ID_FROM_THE_LIST
```

Add the bound one:

```sh
npm trust github @tplscope/tplpkg --file release.yml --repository tplowner/tplpkg --environment release --allow-publish
```
<!-- tpl:if docs -->

## The docs site

The docs workflow builds the site on every change to it, and does not deploy until you turn that on:

1. **You:** choose GitHub Actions as the source under Settings, Pages.
2. **You:** set the variable and start the first deploy:

   ```sh
   gh variable set PAGES_ENABLED --body true --repo tplowner/tplpkg
   gh workflow run docs.yml --ref main --repo tplowner/tplpkg
   ```

3. **Automatic:** the site is built and deployed, now and after every later change on `main`.
<!-- tpl:end -->
