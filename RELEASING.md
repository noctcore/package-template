# Releasing

Releases are driven by [changesets](https://github.com/changesets/changesets) and the `release`
workflow (`.github/workflows/release.yml`). All packages share one version.

1. A pull request that changes a published package adds a changeset (`bun run changeset`) in the
   entry format of [.changeset/README.md](.changeset/README.md). The `changeset` workflow fails a
   pull request that changes a package without one; a change that releases nothing adds
   `bun run changeset --empty`.
2. When changesets land on `main`, the release workflow opens or updates a **Version Packages** pull
   request, with no approval. Its diff shows the versions and the exact release notes.
3. That pull request is pushed with `GITHUB_TOKEN`, so GitHub starts no CI for it. Close and reopen
   it (or push an empty commit to its branch) so the required checks run, then merge it.
4. The merge, with no changesets pending and a version npm does not have, starts the `publish` job,
   which **waits for your approval**. Once approved it builds and tests, publishes to npm, pushes
   the `<name>@<version>` tags and creates one GitHub release, `v<version>`. Nothing else publishes.

Pending changesets combine: two minors waiting at once release as one minor.

## Before the first release

The workflow does nothing until you finish these. The order matters.

`bun scripts/setup-repo.ts` shows which repository settings below are still missing, and prints the
npm commands with your names in them. It only reads; `--apply` writes, after you type the repository
name. `--apply` never deletes and never loosens a setting: it prints how to turn on a merge method or
"Allow GitHub Actions to create and approve pull requests" (step 2) yourself, and it does not set the
variable or run npm. It requires a check only once a recent pull request has had it, so run it again
after your first pull request is green.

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
   without it. A private repository also needs GitHub code scanning: without it the `zizmor`,
   CodeQL and `dependency review` checks are red.
5. Remove `"private": true` from each package you want to publish, in a pull request with a
   changeset. A private package is never published, and its version is not raised.
6. Create each package name on npm with a placeholder publish (see [npm](#npm)).
7. Set the repository variable `RELEASES_ENABLED` to `true` (Settings, Secrets and variables,
   Actions, Variables). This also turns on the Scorecard workflow. Setting a variable starts
   nothing, so start the `release` workflow by hand from `main` (Actions, release, Run workflow).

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

Publishing uses npm trusted publishing (GitHub OIDC). There is no npm token in this repository, and
every version carries provenance.

A new package name has to exist on npm before a trusted publisher can be added to it, so create it
once with a placeholder, from an empty folder outside the repository, logged in with 2FA:

```sh
npm init --yes --scope=@tplscope
npm pkg set name=@tplscope/tplpkg version=0.0.1 repository.type=git repository.url=git+https://github.com/tplowner/tplpkg.git
npm publish --access public
```

### Bind each package to the `release` environment

Each package needs a trusted publisher that names the environment `release`. One that names no
environment accepts a `release.yml` on any branch that drops `environment:`, so the approval is not
enforced against someone who can push a branch. A connection cannot be edited, and a package can
hold several, so adding a bound one beside an unbound one is not enough.

1. **If a package already has a connection that names no environment, delete it first**, on every
   package at once (package, Settings, Trusted publishing). From then on CI cannot publish with it,
   so it fails closed. (Inferred: the npm docs do not say what a publish gets when no connection is
   left.)
2. **Add the bound connection only while a `publish` run is waiting for your approval**, then
   approve the run. An unused connection expires after 2 days. Add a GitHub Actions connection:
   owner `tplowner`, repository `tplpkg`, workflow `release.yml`, environment `release`, and allow
   `npm publish`. The packages are released together, so bind all of them while that one run waits.
3. **If a connection expired, delete it** before you add it again.

npm does not check the values when you save them (inferred: the docs do not say it does), so a typo
shows only when the publish fails. The same from a terminal (npm 11.15.0 or later, logged in with
2FA):

```sh
npm trust list @tplscope/tplpkg
npm trust revoke @tplscope/tplpkg --id=<id from the list>
npm trust github @tplscope/tplpkg --file release.yml --repository tplowner/tplpkg --environment release --allow-publish
```
<!-- tpl:if docs -->

## The docs site

The docs workflow is off too. Enable Pages (Settings, Pages, source GitHub Actions), then set the
repository variable `PAGES_ENABLED` to `true`.
<!-- tpl:end -->
