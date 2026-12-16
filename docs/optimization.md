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

## Running the tools

Build with npm ci and npm run build on Node 22 or later. Use Git and the Rust toolchain required by the ForgeOS checkout. All paths below are local. Keep source excerpts and generated reports private.

```sh
node scripts/swarch.mjs brief --project ../forge-os "What requirements cover runtime startup?"
node scripts/swarch.mjs serve --project ../forge-os
```

The server uses stdin and stdout only. Give it one JSON object per line. A response carries the Git revision, dirty state, reuse flag and output or a readable error. For example, send the following lines to the same process.

```jsonl
{"mode":"brief","target":"Investigate a duplicated launch"}
{"mode":"context","target":"RUN-011","budget":800}
{"mode":"tests","target":"@runtime"}
```

For agent clients supporting MCP, configure a local stdio server with command `node` and arguments `/absolute/path/scripts/swarch.mjs serve --mcp --project /absolute/path/forge-os`. Use the swarch tool in brief mode with the task description. The brief routes to approved clauses, Cargo packages and policy, or authored behavior and source evidence. It matches words heuristically. Confirm the result against implementation and tests. The command can include local source text. Use only a trusted client. The launch configuration fixes the project and optional semantic index for that process.

A warm request checks Git HEAD, tracked and nonignored file metadata, the requirements directory and optional index. Changes reload the project and invalidate cached responses. At most 128 responses are retained. For new tool builds, environment changes, ignored generated files or changes to the external dependencies, restart the server and refresh the semantic index. A concurrent change can cause a failed request. Retry after writes finish.

## Reproducing measurements

```sh
node benchmark/performance.mjs ../forge-os
node benchmark/semantic.mjs
```

The first command validates all approved IDs, reviewed ownership and 100 requests through a separate process against in-process results. It fails if the 95th percentile reaches 100 ms. Ten requests repeat after warming. The second runs rust-analyzer on a disposable crate and checks an edited file against a forced rebuild, then changes a call target. It needs rust-analyzer and rust-src. CI runs this exercise and a separate service fixture.

For actual agent trials follow [the session protocol](../benchmark/README.md). A successful default task brief or a successful review-specific impact, constraint or dependency call counts toward adoption on eligible trials. Inspect anonymous aggregates alongside the private transcript for relevance. Failed calls and custom searches are separate. Auto-injected briefs in provider mode do not count as explicit use. The tool event includes the exit status, output bytes and elapsed time. The historical benchmark used an older optional summary. Its timings cannot substitute for a fresh control arm.

## Results and release checks

See [the three live experiments](../benchmark/results/optimization.md) for all attempts, gate outcomes and the service and indexing measurements. Run the independent acceptance check with the full report.

```sh
node benchmark/acceptance.mjs benchmark/results/tool-final.json
```

A null result means evidence is missing. Exit status 1 keeps the goal open. CI checks the integrity of historical measurements, the service fixture and the live Rust invalidation fixture. Rerun the agent workload separately when model, host, tool or prompt changes. Compare fresh arms within that run.

[Automated verification overhead](../benchmark/results/optimization.md#follow-up-on-automated-maintenance) is tracked separately. The five-merge result measures only extra analysis during verification. Keep the overall upkeep criterion open until a matching development work log is available.
