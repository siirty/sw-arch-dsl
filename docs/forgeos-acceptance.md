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

## Run the pilot

Use a checkout of this repository with Node 22+, Git and a current stable Rust toolchain (tested with Rust 1.90). The first run downloads and builds the locked adapter dependencies. Cargo reads the subject manifests offline without compiling ForgeOS. Keep generated files outside the subject checkout.

```sh
npm ci
npm run build
project=../forge-os
node scripts/swarch.mjs forgeos context @runtime --project "$project"
node scripts/swarch.mjs forgeos impact --project "$project"
node scripts/swarch.mjs forgeos review --project "$project" --base HEAD^ --head HEAD --format html > /tmp/forgeos-review.html
node scripts/swarch.mjs view --model examples/forgeos
```

Open the HTML file locally. Follow a requirement to its component and Cargo source targets. File links reflect the local checkout as it exists when opened. Use the existing viewer for branch playback of the declared launch flow. The viewer's TypeScript source resolver does not resolve Rust symbols.

JSON is the default. Context accepts an optional mapped component ID. Impact includes staged, unstaged and untracked non-ignored files against HEAD. Review compares the two specified trees and requires a clean checkout at the head revision. Use a merge base as the base for a branch-only comparison. Supply the Git root as the project. CI should invoke a trusted checkout of this tool on a disposable runner with a full history of the relevant revisions.

Exit 0 means no forbidden local path was found. Exit 1 means a forbidden dependency was declared. Exit 2 means the check could not run. Only the dependency policy determines the static result. Review behavioral failures separately before accepting a change.

### Scope and evidence

- The external [model](../examples/forgeos/system.sg) maps selected components by directory. The adapter starts at the workspace and the separate tracker manifest. Unmodeled local packages remain visible and participate in traversal. A path outside the checkout is an input error.
- This profile interprets forbidden package dependencies transitively. It follows normal local path declarations, including renamed, optional and platform-specific declarations. The report preserves conditions even when they might be inactive. Build and dev edges are inventoried only. Registry, Git and patched dependencies, feature resolution, call sites and actual process behavior are outside this check.
- The profile maps seven catalog clauses to components in [the CLI](../scripts/forgeos.mjs). It validates canonical hashes from the approved catalog. Keep running forgeos-req against the reviewed baseline for revision policy. Proposed requirements are outside this catalog. Update the profile when adding mappings.
- Changes propagate from package directories to local dependents in the current inventory. A catalog file marks all mapped requirements in that file. Root Cargo files and acceptance documentation conservatively affect the entire scenario. Impact indicates what to inspect.
- Pass an optional external JSON file with `--evidence FILE`. Required fields are `scenario` ("AT-003"), `revision` (full Git object ID), `result` ("passed" or "failed") and `artifact` (a nonempty reference to the run log). A dirty checkout or mismatched revision makes the record stale. This is a supplied observation. The tool does not authenticate the record, fetch the log or execute an acceptance test. Inspect clause-specific evidence separately.

### Verification record

On ForgeOS revision `2bedc8d51aaad6c355e7b3dd5577251db1f75ec2245bf9a239ab8c628ffa44cc` the adapter inventoried 16 workspace packages and the excluded tracker. Eight components were mapped. All three forbidden paths were clear. Seven requirement hashes and AT-003 references resolved. The preceding first-parent diff affected only review documentation. No revision-specific AT-003 record was supplied.

In a disposable copy, adding developer to trust produced the runtime → trust → developer witness. Adding a direct dependency produced runtime → developer. Both exited 1. These mutations test declarations without compiling the modified packages.

Run `SWARCH_REQUIRE_CARGO=1 npm test` to require the end-to-end fixture. It covers runtime-only edits, unrelated edits, dirty review rejection, excluded apps, dependency violations and catalog corruption. Run `cargo clippy --locked --manifest-path cargo-adapter/Cargo.toml -- -D warnings` for the adapter.
