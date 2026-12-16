# ForgeOS agent queries

Run after npm ci and npm run build. A fresh [semantic index](rust-discovery.md) is required for callers. Supply a trusted index produced from the same Git revision and source digest with the separate tracker root. Syntax-only queries never run subject build scripts.

```sh
node scripts/swarch.mjs context @runtime --project ../forge-os --budget 1000
node scripts/swarch.mjs context RUN-011 --project ../forge-os --format text
node scripts/swarch.mjs callers already_submitted --project ../forge-os --index ../semantic.json
node scripts/swarch.mjs dependencies crates/forgeos-runtime/src/api.rs::function:start --depth 2 --project ../forge-os --index ../semantic.json
node scripts/swarch.mjs constraints @runtime --project ../forge-os
node scripts/swarch.mjs tests @runtime --project ../forge-os
```

Selectors can be component IDs, approved requirement IDs, repository paths, unique symbol names or full index IDs. The budget counts the exact output in o200k_base tokens. The default is 2,000. Scope and relevant architectural prohibitions survive filtering and truncation. A budget too small for them fails visibly. An empty result on a partially mapped or syntax-only index does not establish absence. The omitted count applies after filtering.

Use --include requirements,tests to narrow context. Caller and dependency traversal use breadth-first search, default depth one and maximum eight. The location on a relation belongs to the calling file. Same-package tests are candidates and do not establish coverage. Component links are maintained in the external profile. Unmapped requirements can still be retrieved by ID.
