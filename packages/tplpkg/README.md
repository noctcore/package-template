# @tplscope/tplpkg

Tpldescription.

```sh
bun add @tplscope/tplpkg
```

```ts
import { memoryClaimStore } from '@tplscope/tplpkg';

const claims = memoryClaimStore();

if (await claims.claim('invoice-42', 60_000)) {
  // Only one caller gets here in the next minute.
}
```

The memory store lives in one process: a restart forgets every claim. Use it for tests and for short
claims in an app with a single instance.

<!-- tpl:if redis -->
With more than one replica, keep the claims in Redis (`ioredis` 5.4 or later, below 7):

```ts
import { redisClaimStore } from '@tplscope/tplpkg/redis';

const claims = redisClaimStore(redis);
```

<!-- tpl:end -->
<!-- tpl:if postgres -->
With more than one replica, keep the claims in Postgres (a `pg` pool or client). Create the table in
a migration with `CLAIMS_TABLE_SQL`:

```ts
import { postgresClaimStore } from '@tplscope/tplpkg/postgres';

const claims = postgresClaimStore(pool);
```

<!-- tpl:end -->
Source, issues and changelog: <https://github.com/tplowner/tplpkg>. MIT licensed.
