# ForgeOS optimization results

**Use the recommended brief for investigation.** The largest measured gains came from diagnosis, architecture and requirement lookup. Converter edits improved less. Two [acceptance criteria](../../docs/optimization.md) still need evidence. The 30% provider token target and the 5% upkeep ceiling remain open.

## Actual tool use

All three experiments used fresh independent agents in both arms. Every row below covers 120 attempts on ForgeOS efcae7d. Each of 20 tasks ran three times per arm with alternating order. Up to six sessions overlapped. Each agent received an isolated checkout, a 15-query limit and 180 seconds. Both arms could inspect the repository. Assisted agents could choose additional CLI commands. No brief was injected. The controller charged every invocation as a query, including failures and CLI startup.

| Experiment and anonymous rows | Correct baseline → assisted | Successful calls / attempts | Eligible use | Jointly correct pairs | Time saved | Queries saved | Visible tokens saved |
|---|---:|---:|---:|---:|---:|---:|---:|
| [Pilot](tool-pilot.json) 6795544 | 57 → 56 | 34/36 | 21/48 | 56 | −0.4% | 9.2% | 25.0% |
| [Revised](tool-live.json) 5b1011d | 55 → 60 | 61/61 | 48/48 | 55 | 32.3% | 62.8% | 70.0% |
| [Final](tool-final.json) d69b144 | 56 → 60 | 60/60 | 48/48 | 56 | 48.6% | 71.7% | 73.1% |

The pilot lost two dependency calls to package selection errors. The revision added Cargo aliases, manifest diffs, labeled source snippets and faster package and requirement paths. It moved an optional first-read recommendation to the start of the instructions. The final iteration optimized Rust parsing and added Git working tree status to behavior briefs. The provider driver changes under development were inactive for all session trials.

Every final assisted agent explicitly chose the recommended default brief once, including all 12 converter trials. The 48 eligible tasks exclude converter work. The private command log confirmed 60 invocations with task-relevant results. No other architecture command was selected in that run. Median CLI latency was 369 ms and p95 was 1,389 ms, down from 495 and 2,278 ms in the revision. This measures **prompted adoption**. It cannot establish unaided discovery or prove how the agent reasoned.

## Final comparison

| Category | Jointly correct pairs | Investigation time saved | Queries saved | Visible tokens saved |
|---|---:|---:|---:|---:|
| Architecture | 8 | 60.8% | 78.4% | 74.4% |
| Impact | 12 | 56.8% | 73.9% | 88.7% |
| Diagnosis | 12 | 64.7% | 80.2% | 84.6% |
| Converter coding | 12 | 17.0% | 52.9% | 40.9% |
| Change review | 12 | 36.3% | 55.6% | 50.3% |

On jointly correct pairs investigation took 931.697 → 478.980 seconds. Total time including fixture setup and grading fell from 950.477 to 498.543 seconds. Agents issued 230 → 65 queries. Recorded transcript tokens fell from 116,725 to 31,380. Exploratory 95% intervals from 2,000 whole-task bootstrap samples were 37.5–57.9% for time, 64.4–77.1% for queries and 60.0–81.8% for visible tokens.

All 120 final attempts completed. Architecture misses fell from four to zero. Three baseline errors involved an ambiguous manifest question. Excluding that task gives 56/57 versus 57/57 overall and one versus zero architecture misses. The revised run without it gives 55/57 versus 57/57 and zero architecture misses on either side. Treat the accuracy gain cautiously. The same fixtures informed tuning, existing authored behavior overlaps some questions and the coding tasks cover one converter. Host load and agent variability also moved baseline time across runs. These results describe this workload and workflow. Test unseen tasks before extrapolating.

Visible counts use o200k_base once per recorded message. The host exposes no per-agent usage and the separate provider calibration received HTTP 403. The [metered driver](../README.md) passed a five-pair infrastructure smoke test with a deterministic provider, excluded from these results. Only actual provider usage can close the token gate.

## ForgeOS integration on 7f74ff1

- **Semantic indexing.** With build dependencies present, a fresh index took 51.192 s. Warm unchanged took 0.875 s, a leading comment in runtime data.rs took 0.837 s and changing the directory string in two calls took 0.769 s. The prior comment measurement was 44.72 s. The final edited graph matched a forced rebuild in nodes, edges, coverage, diagnostics and digest. That rebuild took 67.833 s under concurrent load. The edited run reused 150/151 syntax files and matched semantic definitions in 136 files. The [opt-in fast path](../../docs/rust-discovery.md) handles limited edits. Changes to call targets still require fresh resolution.
- **Service.** A separate client timed 100 mixed requests over stdio with ten repeated inputs including transport and change detection. Cold start took 1,654 ms. Warm median was 11.8 ms, p95 was 35.0 ms and maximum was 122.8 ms. The target applies to p95. Each result matched its in-process equivalent.
- **Traceability.** Reviewed implementation links cover 92/101 approved clauses (91.1%), up from 16. Nine remain unmapped. Seven have passing evidence from the existing three test records. The native shell rejected anonymous access and served the generated snapshot and search after authentication.
- **Upkeep.** Replaying efcae7d and the four first-parent merges 5f76095, 43da170, effa9b7 and 7f74ff1 preserved 92 links, with no missing declared symbols or diagnostics. Automatic checks took 407–492 ms per subsequent snapshot on the same checkout. No ongoing work-time log exists for those merges. Measure maintenance alongside actual project work before estimating the share.

Run the [reproduction commands](../../docs/optimization.md) after building. CI checks the frozen reports against the anonymous rows and exercises deterministic service and semantic regressions. Live agent trials and the separate ForgeOS checkout require a suitable host.

## Follow-up on automated maintenance

The [five-merge verification sample](upkeep.json) covers all first-parent merges from efcae7d through b108191 after warming the checkout at efcae7d. Each revision ran ForgeOS's own `cargo xtask verify` followed by a fresh sw-arch-dsl process for syntax index refresh, implementation ownership, policy, scenario bindings and impact analysis. Both commands passed on every revision. Coverage stayed at 92/101 without link edits.

| Merge | Existing verification | Additional architecture analysis |
|---|---:|---:|
| #136 | 61.327 s | 0.760 s |
| #137 | 56.073 s | 0.776 s |
| #138 | 65.939 s | 0.761 s |
| #139 | 80.852 s | 0.591 s |
| #140 | 44.575 s | 0.443 s |
| Total | 308.766 s | 3.331 s |

The additional checks took **1.07% of 312.097 seconds** of combined automated verification. The existing verification includes ForgeOS's own dependency and requirements checks. Initial setup, Git checkout, external CI tasks, semantic indexing and human work are excluded. [Reproduce the sample](../README.md#automated-upkeep-across-forgeos-revisions) with a disposable checkout. A separate work log is still needed for the overall maintenance gate.
