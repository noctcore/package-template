---
title: Overview
---

Tpldescription.

```sh
npm install @tplscope/tplpkg
```

The first caller to claim a key gets `true` and does the work. Everyone else gets `false` until the
claim expires.

```ts
import { memoryClaimStore } from '@tplscope/tplpkg';

const claims = memoryClaimStore();

if (await claims.claim('invoice-42', 60_000)) {
  // Only one caller gets here in the next minute.
}
```

[Getting started](./build/getting-started/) covers the setup, and [Traps](./learn/traps/) explains
what goes wrong without it.

<!-- tpl:if redis postgres -->
An app that runs as more than one process needs a store they share:
[Pick a store](./build/getting-started/#pick-a-store) has the choices.

<!-- tpl:end -->

## When to use it

- A webhook can be delivered twice, and the second delivery should do nothing.
- A scheduled job can start twice, and one run should do the work.
- A user can press a button twice before the first request is done.

## When it is a bad fit

- **You need a lock you can give back.** There is no release: a claim runs until its time is up.
- **The work must never run twice.** Another caller can start when the work takes longer than the
  claim, or when the store loses the claim. A restart empties the memory store. Make the work itself
  safe to repeat.
- **You need a queue.** A caller that gets `false` is not told when the key is free again.

## Status

The package is 0.x: a minor release may change the API. Pin an exact version, and read the
[changelog](./changelog/) before you upgrade. [Stability](./reference/stability/) says what a version
number promises.
