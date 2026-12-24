<div align="center">
  <h1>@tplscope/tplpkg</h1>

  <p><strong>Tpldescription.</strong></p>

  <p>
    <a href="https://www.npmjs.com/package/@tplscope/tplpkg"><img src="https://img.shields.io/npm/v/@tplscope/tplpkg?style=flat&label=npm" alt="npm version"></a>
    <a href="https://github.com/tplowner/tplpkg/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/tplowner/tplpkg/ci.yml?branch=main&style=flat&label=ci" alt="CI status"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat" alt="MIT license"></a>
    <a href="#status"><img src="https://img.shields.io/badge/status-0.x-b45309?style=flat" alt="Status: 0.x"></a>
    <img src="https://img.shields.io/badge/node-%3E%3D22-blue?style=flat" alt="Node 22 or later">
  </p>

  <p>
    <!-- tpl:if docs -->
    <a href="https://tplowner.github.io/tplpkg/"><strong>Docs</strong></a>
    &nbsp;·&nbsp;
    <!-- tpl:end -->
    <a href="#quick-start"><strong>Quick start</strong></a>
    &nbsp;·&nbsp;
    <a href="CONTRIBUTING.md"><strong>Contributing</strong></a>
    &nbsp;·&nbsp;
    <a href="SECURITY.md"><strong>Security</strong></a>
  </p>
</div>

<a id="status"></a>

> [!NOTE]
> **0.x.** The API may change between minor versions. Pin an exact version and read the
> [changelog](CHANGELOG.md) before you upgrade.

## What it is

Tpldescription.

### When it is a bad fit

- Say who should not use this package, and what they should use instead.

## Install

```sh
bun add @tplscope/tplpkg
```

`pnpm add` and `npm install` work the same way. Node 22 or later.

## Quick start

```ts
import { memoryClaimStore } from '@tplscope/tplpkg';

const claims = memoryClaimStore();

if (await claims.claim('invoice-42', 60_000)) {
  // Only one caller gets here in the next minute.
}
```

## The traps

Every trap the package prevents has a numbered test:
[TRAPS.md](packages/tplpkg/tests/traps/TRAPS.md).

## Licence

[MIT](LICENSE)
