# Architecture platform acceptance ledger

ForgeOS baseline is efcae7d6227a360806e6492ec706ab1481e01318f0d90ba86c39bfe3004c86f1. Supersede measurements only with a new run at an explicit revision.

| Phase | Acceptance evidence required | State |
|---|---|---|
| 0 Benchmark | 20 paired tasks across five categories, three repeats, isolated snapshots, hidden checks, retained failures, uncertainty, costs and independent agent runs | Harness tested, agent trials outstanding |
| 1 Discovery | Cargo inventory, source spans, modules, types, traits, implementations, resolved calls with unknowns, conditional compilation, incremental reuse and moves | Tested on 144 files, 130 with semantic matches. See [Rust discovery](rust-discovery.md). |
| 2 Context | Symbol, path and requirement queries, callers, dependencies, constraints, tests, bounded deterministic JSON and text with explicit omissions | [Queries](context.md) tested against ForgeOS. Productivity comparison pending. |
| 3 Behavior | Branches, state, async interactions and source mappings for replay, install, recovery and permissions, distinct from observations | Four mapped flows on efcae7d. See [verification](verification.md). |
| 4 Verification | All approved requirements, separate proposals, revisioned test results and missing, stale, failed and indeterminate states | 101 clauses read, 16 mapped and seven with passing linked tests. |
| 5 Review | Git and working changes, direct and indirect witnesses, relevant tests and risks, CI and reviewer output | CLI review and impact tested. Benchmark checkpoint pending. |
| 6 Viewer | Semantic navigation, search, source focus, structure, sequence, state, data, review and verification with stable selection and revision comparison | [Explorer](explorer.md) exercised at 375 and 1400 pixels. |
| 7 Knowledge | Searchable provenance, reusable lessons and decisions, staleness and explicit review with no automatic promotion of agent conclusions | [Lesson review](knowledge.md) tested including stale records and tampered decisions. |
| 8 ForgeOS | Rust workspace panel, task preparation, requirements, review and learning with independent offline operation and no production deployment | Pending |

Measure at baseline, after context, after review and at integration. Report investigation time, provider tokens, commands, architectural errors, correctness, maintenance share and incremental latency. Targets are reductions of 35%, 30%, 40% and 30% respectively for the first four, no correctness regression, under 5% maintenance share and under five seconds incremental analysis. Missing measurements remain unknown.
