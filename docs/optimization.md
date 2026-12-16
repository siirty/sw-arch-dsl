# ForgeOS optimization acceptance criteria

Freeze before implementation. Baseline sw-arch-dsl c9cb914, product checkout ForgeOS 7f74ff1. Keep the existing paired task fixtures on efcae7d for comparison. Retain the original rubric including the ambiguous manifest item and show sensitivity separately.

| Workstream | Pass condition | Evidence |
|---|---|---|
| Incremental semantics | Under five seconds for each measured warm ordinary edit including a comment and executable code. Correct calls, definitions, positions and invalidation. | Compare with fresh semantic output. Time cold, warm, changed and fallback separately. No stale edges. |
| Persistent queries | Warm p95 below 100 ms including transport across mixed requests | Separate client and server, real project, at least 100 requests. Test stale input, restart and malformed requests. |
| Agent use | More than 80% of eligible assisted trials successfully invoke an appropriate tool | Provide real executable tools and log explicit calls, errors, latencies, tool choice and answer quality. Automatic context and synthetic probes are separate. Report the all-task denominator too. |
| Directed retrieval | At least 30% fewer provider tokens and 35% less investigation time, 40% fewer manual queries | Fresh agents, 20 tasks across five categories, three rounds per arm, alternating order, isolated checkouts and hidden grading. Include tool costs. Report transcript tokens separately and leave provider usage unknown if unavailable. |
| Accuracy | No drop in correct submissions and 30% fewer architecture misses | Include failed trials. Compare costs only for jointly correct pairs. Show categories and task-level uncertainty. |
| Traceability | At least 80% of approved clauses linked to reviewed implementation owners | Validate exact identifiers and paths. Keep passing evidence separate from ownership. |
| Upkeep | Architecture maintenance below 5% of total work time | Measure actual maintenance and total time over the same work sample. Separate initial installation. |
| Regression control | CI fails on stale links, incorrect semantic reuse, broken tools and benchmark regressions | Deterministic fixtures in PR checks, real-project workload with explicit baseline and reproducible commands. |

Use the same model, query limits and timeouts in both arms. No task answers, grading data or agent transcripts in retrieval. Predefine eligible tasks as architecture discovery, impact, diagnosis and change review. Converter coding is reported separately because it may need only source. Adoption requires a deliberate successful request for relevant information. A response alone cannot establish that the agent used it correctly. Keep the unassisted workflow available. Report every run and any protocol changes. Merge reviewed changes through green PRs. No production deployment.
