# ForgeOS pilot acceptance criteria

The pilot succeeds when a reviewer can trace an execution-plane change to AT-003 and tell what was checked, what changed and what remains unverified.

1. Run external development tooling against a clean ForgeOS checkout. Discover every Cargo workspace member and the separate expense tracker. Report unmatched packages without requiring per-function declarations. Missing required inputs must fail visibly.
2. Show execution and development boundaries, actual package paths and declared process interactions. Keep communications separate from Cargo dependencies.
3. Reject direct and indirect production paths from runtime to developer with a witness path. Distinguish build, development, conditional and optional dependencies. Exercise positive and negative fixtures.
4. Resolve approved catalog IDs to their statements, revisions, hashes, source and acceptance scenario. Keep proposals separate and leave the catalog unchanged.
5. Provide machine-readable agent context and review output. A runtime edit must flag AT-003 even if the model stays unchanged. An unrelated edit must not. Support working tree and Git revisions.
6. Let a reviewer navigate from a requirement to implementation and inspect the launch flow. Distinguish static findings from missing, stale, passing and failing scenario records tied to a revision. Static success alone never verifies agent-free operation.
7. Document reproducible commands, test the real checkout and fixtures, review the changes and merge through pull requests. Keep ForgeOS runtime free of tooling dependencies. No deployment or production acceptance.

```mermaid
flowchart LR
  Catalog --> Model --> Review
  Cargo --> Review
  Git --> Review
  Evidence --> Review
```
