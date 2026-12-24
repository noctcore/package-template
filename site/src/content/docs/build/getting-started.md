---
title: Getting started
description: Install the package, make a first claim, and pick the store that keeps it.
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

export async function sendSignInLink(userId: string) {
  const first = await claims.claim(`sign-in-link:${userId}`, 30_000);

  if (!first) return;

  // Send the link. A second press within 30 seconds stops above.
}
```

- **The key** names the work, not the caller. Two presses of one button need the same key.
- **The time** is in milliseconds. Make it longer than the work, and longer than a caller keeps
  retrying. A time that is not a positive whole number throws a `RangeError`.

## Pick a store

How long a claim really holds depends on where it is kept.

### Memory

`memoryClaimStore` keeps claims inside one process. A restart or a deploy forgets every claim, and
two replicas would each hand out their own. Use it for tests, and for short claims in an app with a
single instance, where doing the work twice after a restart is harmless.

<!-- tpl:if redis -->
### Redis

For more than one process. Install `ioredis` 5.4 or later, below 7, and pass your client:

```ts
import { Redis } from 'ioredis';
import { redisClaimStore } from '@tplscope/tplpkg/redis';

const claims = redisClaimStore(new Redis('redis://localhost:6379'));
```

Keys start with `tplpkg:`. Pass `{ prefix: 'billing:' }` as the second argument to change that.

Claims survive a restart of your app, but Redis itself can lose a key early: when it evicts keys to
free memory, on a flush, and on a restart or failover that loses the last writes. Set
`maxmemory-policy` to `noeviction`, and keep the work safe to repeat.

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

Claims survive a restart of your app and of the database. Pass a pool, or a client outside a
transaction: a claim made inside one is undone when it rolls back.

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
