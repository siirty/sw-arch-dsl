# ForgeOS agent benchmark

Use the architecture query for **finding affected requirements and scenarios**. All 12 assisted impact agents used it. They spent 32.2% less time and read much less text, with every answer correct in both arms. Leave the tool optional for other work. Assisted agents made one extra diagnosis error overall, and the study does not establish a general quality or token benefit.

## Results

[All 120 trial records and bootstrap intervals](forgeos.json) contain numeric evidence without source excerpts or answers. Baseline agents had repository reads. Assisted agents also had an optional filtered architecture query. Each arm answered 20 tasks three times. All trials submitted and were scored.

| Measure | Baseline | Assisted | Reduction | Exploratory 95% interval |
|---|---:|---:|---:|---:|
| Correct submissions across all trials | 57/60 | 56/60 | — | — |
| Investigation seconds | 875.6 | 799.1 | 8.7% | 0.9 to 16.3% |
| Read queries | 222 | 184 | 17.1% | 5.8 to 30.8% |
| Observable transcript tokens | 104,587 | 97,565 | 6.7% | −16.3 to 35.1% |
| Seconds including setup and grading | 894.5 | 817.7 | 8.6% | 0.8 to 16.0% |

Resource totals above use the 56 pairs in which both agents answered correctly. Including every attempt gives 942.5 versus 873.4 investigation seconds, 239 versus 205 queries and 110,473 versus 105,805 visible tokens. Timings sum individual sessions, including waits for tools and model responses. Parallel sessions can contend for resources.

| Task family | Correct baseline / assisted out of 12 | Assisted trials using arch | Correct pairs | Time saved | Queries saved | Visible tokens saved |
|---|---:|---:|---:|---:|---:|---:|
| Architecture | 9 / 9 | 0 | 9 | 5.6% | 10.3% | 12.8% |
| Requirement impact | 12 / 12 | 12 | 12 | 32.2% | 64.1% | 83.3% |
| Diagnosis | 12 / 11 | 2 | 11 | −6.3% | 4.5% | −31.2% |
| Converter coding | 12 / 12 | 3 | 12 | 12.0% | 6.3% | −4.7% |
| Change review | 12 / 12 | 0 | 12 | 9.7% | 12.5% | 11.3% |

Negative values indicate extra work. Only 17 of 60 assisted agents invoked arch. The architecture and review differences illustrate run-to-run variation when nobody uses the extra query. Each category has just four distinct tasks.

All six architecture misses concern the phrase “manifest path” in architecture-3. The strict grader expects the Cargo workspace manifest while the app also has a deployment manifest. Ask explicitly for the Cargo manifest in a future version. Excluding that task leaves **57/57 baseline and 56/57 assisted** and identical resource comparisons. One assisted agent identified the replay regression file and test but proposed the wrong original error code. This misses the no-regression criterion by one answer. Both groups made three architecture errors, so the 30% reduction target was also missed.

## Why the comparison was repeated

The [initial run](initial.json) is retained for audit. It used the same scheduled tasks and pinned source. A pipe connected to ripgrep could make a search without an explicit path read empty stdin. Among impact trials, eight baseline agents and one assisted agent received at least one empty search response. Some searches can legitimately return nothing, so we cannot retrospectively assign every empty response to the bug. We discarded that run for decisions and started all 120 sessions again with fresh agents. The corrected reader disables stdin and preserves a prefix on oversized results. Both behaviors have regression tests.

The original trial set reported 9.4% less investigation time, 16.2% fewer queries and 35.5% fewer observable tokens on 57 correct pairs. Keep the two sets separate. The second run also had explicit infrastructure diagnostics, and timing varies with agent and host load.

## Design and limits

- ForgeOS efcae7d6227a360806e6492ec706ab1481e01318f0d90ba86c39bfe3004c86f1, sw-arch-dsl analysis at 52dbcd5, corrected reader at 6778966, Node 24.22.1, Rust 1.100.1 for ForgeOS and Rust 1.90.0 for isolated converter grading. The [session runner](../session.mjs) used fresh Codex subagents without inherited conversation, isolated archives, alternating assignment order, 15 queries and 180 seconds per attempt. Agents shared a trusted host and were instructed to use the wrapper exclusively. Up to six ran concurrently.
- The assisted query filters checks, Cargo packages, authored scenarios and approved clauses. This tests access to a compact report. It does not evaluate the interactive panel or the entire semantic index. The coding tasks compile submitted Rust against hidden converter examples. Read the [protocol](../README.md) and [task definitions](../core.mjs) for scope.
- Savings compare sums across matched correct pairs. Percentile intervals resample task groups 2,000 times. These short tasks have high baseline accuracy. Both runs evaluated the integrated report. Separate full runs after the context and review phases are unavailable, so individual phase effects cannot be inferred.
- The standalone runner returned HTTP 403 during calibration. The session interface supplies no provider usage. Visible tokens count each logged message once with o200k_base. Billed tokens, hidden reasoning, cache effects and maintenance share are unknown. The 30% provider-token goal remains unverified. Time and query savings fell short of the 35% and 40% targets.
- All 120 corrected attempts produced submissions within the time and query limits.
