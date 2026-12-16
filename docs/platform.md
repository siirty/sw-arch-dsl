# Architecture platform acceptance ledger

See [optimization results](../benchmark/results/optimization.md) for updated measurements, coverage and limitations. The tables below preserve the original assessment.

ForgeOS baseline is efcae7d6227a360806e6492ec706ab1481e01318f0d90ba86c39bfe3004c86f1. Supersede measurements only with a new run at an explicit revision.

| Phase | Acceptance evidence required | State |
|---|---|---|
| 0 Benchmark | 20 paired tasks across five categories, three repeats, isolated snapshots, hidden checks, retained failures, uncertainty, costs and independent agent runs | [120 independent trials](../benchmark/results/forgeos.md) completed. Provider costs unavailable. |
| 1 Discovery | Cargo inventory, source spans, modules, types, traits, implementations, resolved calls with unknowns, conditional compilation, incremental reuse and moves | Tested on 144 files, 130 with semantic matches. See [Rust discovery](rust-discovery.md). |
| 2 Context | Symbol, path and requirement queries, callers, dependencies, constraints, tests, bounded deterministic JSON and text with explicit omissions | [Queries](context.md) tested against ForgeOS. Integrated comparison only. |
| 3 Behavior | Branches, state, async interactions and source mappings for replay, install, recovery and permissions, distinct from observations | Four mapped flows on efcae7d. See [verification](verification.md). |
| 4 Verification | All approved requirements, separate proposals, revisioned test results and missing, stale, failed and indeterminate states | 101 clauses read, 16 mapped and seven with passing linked tests. |
| 5 Review | Git and working changes, direct and indirect witnesses, relevant tests and risks, CI and reviewer output | CLI review and impact tested. None of the 12 assisted review agents invoked the optional query. |
| 6 Viewer | Semantic navigation, search, source focus, structure, sequence, state, data, review and verification with stable selection and revision comparison | [Explorer](explorer.md) exercised at 375 and 1400 pixels. |
| 7 Knowledge | Searchable provenance, reusable lessons and decisions, staleness and explicit review with no automatic promotion of agent conclusions | [Lesson review](knowledge.md) tested including stale records and tampered decisions. |
| 8 ForgeOS | Rust workspace panel, task preparation, requirements, review and learning with independent offline operation and no production deployment | [Native panel](https://github.com/siirty/forge-os/pull/139) merged. Authenticated snapshot tested with developer service absent. |

Measure at baseline, after context, after review and at integration. Report investigation time, provider tokens, commands, architectural errors, correctness, maintenance share and incremental latency. Targets are reductions of 35%, 30%, 40% and 30% respectively for the first four, no correctness regression, under 5% maintenance share and under five seconds incremental analysis. Missing measurements remain unknown.


## Measured limits

The [integrated comparison](../benchmark/results/forgeos.md) found 8.7% lower investigation time and 17.1% fewer queries on matched correct pairs. Both missed their targets. Accuracy was 57/60 baseline versus 56/60 assisted. One ambiguous task accounts for six of seven errors. Observable transcript size fell 6.7%. Provider usage, ongoing maintenance and separate context and review checkpoints remain unmeasured.

Changing a comment in forgeos-runtime/src/access.rs reused 143 of 144 Rust files and took 1.08 seconds for syntax indexing with a prior snapshot. An unchanged semantic read took 1.59 seconds. These are individual local observations. Changed-source semantic analysis still invalidates the project index.

Implementation history covers the [benchmark](https://github.com/siirty/sw-arch-dsl/pull/54), [discovery](https://github.com/siirty/sw-arch-dsl/pull/55), [context](https://github.com/siirty/sw-arch-dsl/pull/56), [behavior, verification and review](https://github.com/siirty/sw-arch-dsl/pull/57), [explorer](https://github.com/siirty/sw-arch-dsl/pull/58), [lessons](https://github.com/siirty/sw-arch-dsl/pull/59) and [shell](https://github.com/siirty/forge-os/pull/139).

The merged ForgeOS tree at 7f74ff1 exported a seven-file comparison against its first parent, with four flows and 101 requirements. The shell rejected anonymous access and rendered the snapshot and requirement search after owner login. No production host was changed.
