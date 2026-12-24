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

[Getting started](./build/getting-started/) covers the setup for more than one process. [Traps](./learn/traps/) explains what goes wrong without it.

## When to use it

- A webhook can be delivered twice, and the second delivery must do nothing.
- A scheduled job runs in every replica, and one of them should do the work.
- A user can press a button twice before the first request is done.

## When it is a bad fit

- **You need a lock you can give back.** A claim ends when its time is up, never earlier.
- **The work must never run twice.** If the work takes longer than the claim, another caller can
  start. Make the claim outlast the work, or make the work safe to repeat.
- **You need a queue.** A caller that gets `false` is not told when the key is free again.

## Status

The package is 0.x: a minor release may change the API. Pin an exact version, and read the
[changelog](./changelog/) before you upgrade. [Stability](./reference/stability/) says what a version
number promises.
