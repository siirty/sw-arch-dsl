# Rust source discovery

Run from the built tool checkout with Node 22+, Git and recent stable Rust. Store output outside the project. Outputs are created exclusively.

```sh
node scripts/swarch.mjs rust-index --project ../forge-os --output ../syntax.json
node scripts/swarch.mjs rust-index --project ../forge-os --semantic --trusted-project --standalone apps/expense-tracker --output ../semantic.json
```

The first command parses tracked and non-ignored Rust files, including test sources and inactive declarations. The syntax visitor extracts modules, types, enum variants, implementations, functions, methods, constants and static items. Structured calls and type references are recorded. Macros remain opaque. Item-level cfg and cfg_attr conditions are copied down the hierarchy without evaluation. Positions are one-based Unicode scalar columns with exclusive ends.

The second command requires the rust-analyzer and rust-src components for the project toolchain, with dependencies already fetched. Use only a trusted disposable checkout. rust-analyzer can execute project build scripts and procedural macros, generate files and update lockfiles. Offline Cargo mode alone does not isolate a build. Repeat --standalone for separate Cargo roots. The tool reads rust-analyzer SCIP output and retains only exact position matches with unique local definitions for resolved links. Calls through variables and other indirect expressions can remain unresolved. Static links do not establish which path executed. Check coverage and diagnostics before relying on any result. Exit 2 indicates invalid or incomplete inputs.

The private cache stores syntax facts by content hash. Semantic data is separate, keyed by source and Cargo inputs, analyzer, compiler and adapter version. Use --refresh with --semantic when generated inputs, external dependencies or environment configuration change. Alternate target and feature configurations need separate analysis. By default a changed project invalidates semantic data for the whole graph. Warm syntax and semantic reads reuse snapshots. Use --cache with a private directory outside the project.

Compare a new index to an existing one with --before ../previous.json. Normalized bodies that match exactly once in both snapshots are move or rename candidates. Anonymous, duplicated or changed bodies may result in separate additions and deletions. The persistent identity for an authored architectural component remains its DSL ID.

## Incremental semantic reuse

Add `--incremental` to a trusted semantic run on a project whose macros and generated code follow the assumptions below. Use the same flags on later runs. Syntax positions, source digests, signatures and fingerprints always come from the current source. The incremental cache stores resolved node and edge bindings by syntax order. Exact keys include tool versions and Cargo inputs. The incremental key permits ordinary comments, formatting and some string arguments to runtime calls to change while the token structure, node IDs and reference sites stay aligned. Output reports semanticReuse as exact, shape or none. The graph digest still changes on a source edit.

Name, type and call target edits can require a full rust-analyzer pass. Local build script or procedural macro detection disables shape reuse. Literal include_bytes! and include_str! paths are hashed as bytes, including Rust fixtures. Missing paths are tracked and ambiguous paths force analysis. This is a conservative optimization for trusted projects. External macros, generated inputs or nonstandard build logic may observe source locations or text. Omit the incremental flag on such projects and force --refresh when changing external inputs. The sub-five-second target only applies to measurements that actually complete within it.
