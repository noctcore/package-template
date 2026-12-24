---
title: Traps
description: The mistakes this package prevents, how each one happens, and the test that keeps it closed.
---

A trap is code that looks right, passes its test and fails under load. Each one below has a number
that never changes, and a regression test listed in
[TRAPS.md](https://github.com/tplowner/tplpkg/blob/main/packages/tplpkg/tests/traps/TRAPS.md).

## <span id="t1"></span>T1: check, then write

**Two callers check a key at the same moment, both find it free, and both do the work.**

This is the version most people write first:

```ts
if (!(await store.has(key))) {
  await store.set(key, true);
  await sendInvoice();
}
```

It reads well and works in every test with one caller. With two, the order can be:

1. Caller A asks for the key. It is free.
2. Caller B asks for the key. It is still free, because A has not written yet.
3. Both write the key, and the invoice goes out twice.

The gap is one network round trip, so it opens exactly when there is load.

### How the package closes it

There is no separate check to call. `claim` decides and records in one step, and its answer is the
only answer:

```ts
if (await claims.claim(key, 60_000)) {
  await sendInvoice();
}
```

Every store has to keep that promise, and the same test suite runs against each of them.

### What is left to you

The claim is made before the work. If the work fails, the key stays claimed until its time is up, so
choose a time you can afford to wait before a retry.
