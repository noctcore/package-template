# Trap regression suite

One test file per trap the package prevents, numbered. A number is never reused and a file is never
deleted: a trap that stops applying keeps its file and says why. Every fix for a trap adds a test
here, in the file of the trap it closes or in a new numbered file.

<!-- tpl:if docs -->
Each trap is explained under <https://tplowner.github.io/tplpkg/learn/traps/>.
<!-- tpl:end -->
Module paths are relative to `packages/tplpkg/src/`. A file starts with three comment lines, each on
one line: its number and trap, `Stopped by:` and `Learn:`. The first two repeat the text of its row.
`index.test.ts` fails when a row and a file do not match one to one, when their text differs, when
either is not in this form, and when the numbers have a gap.

| ID | Trap | Stopped by | Test | Also covered by |
|---|---|---|---|---|
| T1 | Two callers check a key at the same moment, both find it free, and both do the work | `claims.ts` (the contract), one-step `claim` in every store | [T01-check-then-write](T01-check-then-write.test.ts) | `tests/support/claim-store-contract.ts`, run against every store |
