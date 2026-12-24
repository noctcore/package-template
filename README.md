# package-template

A template for small TypeScript packages that are published to npm from GitHub. You answer ten
questions, and an init script turns it into your repository.

**Status: new.** No package has been published from it yet. CI makes seven packages from it on every
pull request and runs the checks of each one. The release steps have been followed up to the first
one that needs npm or a GitHub repository.

## What you get

- One package, or several that share one version, as ES modules and CommonJS with types.
- One command, `bun run gate`, for formatting, types, lint, tests, the public API and the package
  contents. CI runs it on Linux and Windows.
- Releases from GitHub Actions without an npm token: a pull request with the version and the notes,
  then a publish that waits for your approval.
- If you want them: Redis or Postgres for integration tests, and a docs site on GitHub Pages.
- The repository settings as files, with a script that shows what is missing on GitHub.

## What it is not for

- Apps, and packages for browsers that need a bundler or a DOM to test.
- Packages that each need their own version. All packages in the repository are released together.
- Another host than GitHub, another registry than npm, or a repository managed with pnpm or npm.
  People who install your package can use any package manager.
- Staying in step with this template. A package made from it is yours, and nothing updates it later.

**Releases need a public repository.** GitHub Free, Pro and Team have required reviewers only there,
and npm provenance, the signed record of where a version was built, does not work from a private
one. In a private repository you can still build and test, but the CodeQL, `zizmor` and
`dependency review` checks are red unless you pay for GitHub's code security features.

## Start

You need [Bun](https://bun.com) 1.4.2 or later, Node 22 or later, and git with your name and email
set. Docker is needed only for Redis or Postgres. It works on macOS, Linux and Windows.

From a terminal, with the folder name you want:

```sh
bun create noctcore/package-template rate-limit
cd rate-limit
git branch -M main
bun run init
```

Bun makes the first commit for you, on the branch your git is set to, often `master`. The workflows
run only for `main`, so init refuses any other branch. Ignore Bun's hint to run `bun dev`: there is
no such script.

Or press **Use this template** on GitHub, clone the new repository, and run init in it:

```sh
git branch -M main
bun run init
```

Init asks its questions, prints the plan and changes the files. It then deletes itself with
everything that is only about the template, this page included. It refuses to start when you have
uncommitted changes. If it stops half way, it prints the commands that undo the run.

Check the result and commit it:

```sh
bun run gate
git add --all
git commit --message "chore(repo): make the package"
```

Without a repository on GitHub yet, make one from the folder:

```sh
gh repo create acme/rate-limit --public --source . --push
```

With the button you have one, so push to it:

```sh
git push --set-upstream origin main
```

Then open `RELEASING.md` in your new repository. It has the steps for the first day and for the
first release, and says which of them need you.

## The questions

| Question | What it changes |
|---|---|
| `scope` | The npm scope: `acme` gives `@acme/rate-limit`. It has to be your npm user name, or an npm organisation you may publish to |
| `name` | The package, its folder and the repository. The three are always the same |
| `description` | One sentence for npm, the README and the docs site |
| `owner` | The GitHub user or organisation in every link |
| `maintainer` | The GitHub login that reviews code, approves releases and gets the update pull requests |
| `holder` | The name in the licence |
| `extras` | More packages: `testing,cli` adds `rate-limit-testing` and `rate-limit-cli` |
| `services` | `redis`, `postgres` or both: example code, a compose file and integration tests. `none` removes them |
| `docs` | The address of the docs site, or `pages` for the one GitHub Pages gives you. `none` removes the site and its workflow |
| `profile` | `neutral`, or `noctcore` for the colours and fonts of that organisation |

Every question is also a flag, and without a terminal every flag is needed. This prints the plan and
writes nothing:

```sh
bun run init --dry-run --scope acme --name rate-limit --description "Counts calls." --owner acme --maintainer jane --holder "Jane Doe" --extras none --services none --docs none --profile neutral
```

## What to delete

The package you get has working example code: a store that lets one caller claim a key. It is there
so that every check has something to check. Replace it with your own:

- The files in `packages/<name>/src` and their tests. Keep one source file for each entry in
  `exports`, or remove the entry too.
- The trap `T01` in `tests/traps`, with its row in `TRAPS.md`.
- The text about claims in `README.md`, `CONTRIBUTING.md`, the README of the package and the pages
  in `site/src/content/docs`.
- The comment under "What counts" in `SECURITY.md`, and the line under "When it is a bad fit" in
  `README.md`. Write your own answers there.

Then write the new API report with `bun run build` and `bun run api:update`.

## What belongs to noctcore

The noctcore name and marks are not part of the licence. The template has no logo or artwork.

With the `neutral` profile a package has no noctcore colours, fonts or house rules. Two things are
left. Both are public npm packages with an MIT licence, and neither becomes a dependency of the
package you publish:

- **The ESLint plugins** (`@noctcore/eslint-plugin-*`). To have none, delete:
  - in `eslint.config.js`, the two parts from `// @noctcore plugins` to `// end of @noctcore plugins`
  - in `package.json`, the six lines that name them
  - in `.github/dependabot.yml`, the group `eslint-plugins` and the two other lines that name them

  Then run `bun install` and `bun run format`. CI does this to one package and runs its gate.
- **`@noctcore/harness`**, which writes the release notes. The release workflow, the changeset check
  and the changelog page use it, so without it you need your own way to write release notes. Its
  settings are in `.noctcore/`.

## Support

Best effort. [Issues](https://github.com/noctcore/package-template/issues) are read, but there is no
promise of an answer or a fix by a date.

There is no compatibility between versions of the template, and no update command. A later fix here
does not reach a package you already made. To take one over, copy the change by hand.

## Licence

The template is [MIT-0](LICENSE): a project you start from it owes no notice and no credit.

Your package is not. Init gives the repository and every package in it an MIT licence with your
`holder` and the current year. For another licence, change every `LICENSE` file, `license` in each
`package.json` and the licence lines in the READMEs. The code of conduct comes from the Contributor
Covenant, so keep the credit at its end.

## Working on the template

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the placeholder names and the optional blocks.
[CONTRIBUTING.md](CONTRIBUTING.md) has the commands.
