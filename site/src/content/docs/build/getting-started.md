---
title: Getting started
description: Install the package, make a first claim, and share claims between processes.
---

You need Node 22 or later.

```sh
npm install @tplscope/tplpkg
```

`pnpm add` and `bun add` work the same way. The package ships ES modules, CommonJS and its own types.

## Make a claim

Create a store once, when your app starts. Then claim a key before the work it protects:

```ts
import { memoryClaimStore } from '@tplscope/tplpkg';

const claims = memoryClaimStore();
const DAY = 24 * 60 * 60 * 1000;

export async function onPaymentEvent(event: { id: string }) {
  const first = await claims.claim(`payment:${event.id}`, DAY);

  if (!first) return;

  // Do the work here.
}
```

- **The key** names the work, not the caller. Two deliveries of one event need the same key.
- **The time** is in milliseconds. Make it longer than the work, and longer than the sender keeps
  retrying. A time that is not a positive whole number throws a `RangeError`.

## Pick a store

`memoryClaimStore` keeps claims inside one process. That is right for tests and for an app with a
single instance. Two replicas would each hand out their own claim.

<!-- tpl:if redis -->
### Redis

For more than one process. Install `ioredis` 5.4 or later, below 7, and pass your client:

```ts
import { Redis } from 'ioredis';
import { redisClaimStore } from '@tplscope/tplpkg/redis';

const claims = redisClaimStore(new Redis('redis://localhost:6379'));
```

Keys start with `tplpkg:`. Pass `{ prefix: 'billing:' }` as the second argument to change that.

<!-- tpl:end -->
<!-- tpl:if postgres -->
### Postgres

For more than one process, when you already have a database. Run `CLAIMS_TABLE_SQL` in a migration,
then pass a `pg` pool or client:

```ts
import { Pool } from 'pg';
import { postgresClaimStore } from '@tplscope/tplpkg/postgres';

const claims = postgresClaimStore(new Pool());
```

An expired row stays in the table until its key is claimed again. If your keys never repeat, delete
rows whose `expires_at` has passed in a scheduled job.

<!-- tpl:end -->
### Your own

A store is one method. Implement `ClaimStore`, and make `claim` decide and record in one step; the
[first trap](../../learn/traps/#t1) shows what happens otherwise.

## Test your code

Give the memory store a clock you control, and no test has to wait:

```ts
import { memoryClaimStore } from '@tplscope/tplpkg';

let now = 0;
const claims = memoryClaimStore({ now: () => now });

await claims.claim('a', 1_000); // true
await claims.claim('a', 1_000); // false

now = 1_000;

await claims.claim('a', 1_000); // true
```
