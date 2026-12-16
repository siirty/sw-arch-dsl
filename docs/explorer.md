# Explore ForgeOS

Generate a self-contained snapshot using trusted [Rust index](rust-discovery.md) and [test records](verification.md) from the current revision. Supply two Git revisions for a side-by-side Rust comparison. Omit both for local impact. The comparison needs a clean checkout at the head revision.

```sh
node scripts/swarch.mjs explore --project ../forge-os --index ../semantic.json --records ../records.json --base HEAD^ --head HEAD --output ../architecture.html
```

Open the file in a current browser. No service is required. The file includes source signatures, local paths, requirements and, for comparisons, source hunks. Keep it private. Source links target the pinned ForgeOS GitHub revision and need repository access. Modified files have local labels.

- Structure moves from system groups through Cargo packages and files to individual declarations. Inspect a symbol for semantic relationships. Without an index, only syntax and package relationships are available.
- Sequence, state and data share a selected step and alternative path. They display authored behavior. Move between steps to see the implementation behind each transition.
- Review shows policy results, package impact paths, suggested tests and paired source hunks. Verification groups the approved catalog by linked test status.
- Search a symbol, file, requirement, flow title or package. Select a match to navigate. A test pass does not imply full compliance.

Use --format json for a portable review snapshot without embedded Rust diffs or the symbol graph. This is the data exchange format for the native workspace panel.
