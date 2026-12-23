# Trap regression suite

One test file per trap the package prevents, numbered. A number is never reused and a file is never
deleted: a trap that stops applying keeps its file and says why. Every fix for a trap adds a test
here, in the file of the trap it closes or in a new numbered file.

Learn pages are under <https://tplowner.github.io/tplpkg/learn/traps/>. Module paths are relative to
`packages/tplpkg/src/`. `index.test.ts` checks that this table and the files agree and that the
numbers have no gaps.

| ID | Trap | Stopped by | Test | Also covered by |
|---|---|---|---|---|
| T1 | Two callers check a key at the same moment, both find it free, and both do the work | `claims.ts` (the contract), one-step `claim` in every store | [T01-check-then-write](T01-check-then-write.test.ts) | `tests/support/claim-store-contract.ts`, run against every store |
