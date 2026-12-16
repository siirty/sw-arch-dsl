# ForgeOS agent benchmark

Use the architecture query for **finding affected requirements and scenarios**. Keep it optional for code work. The strongest result was a 47% time reduction for impact questions at unchanged accuracy. Coding took 9% longer. The study does not establish a general speed or quality gain.

## Results

[All 120 trial records and bootstrap intervals](forgeos.json) contain numeric evidence without source excerpts or answers. Baseline agents had repository reads. Assisted agents also had an optional filtered architecture query. Each arm answered 20 tasks three times. All trials submitted and were scored.

| Measure | Baseline | Assisted | Reduction | Exploratory 95% interval |
|---|---:|---:|---:|---:|
| Correct submissions across all trials | 57/60 | 58/60 | — | — |
| Investigation seconds | 1,089.2 | 987.3 | 9.4% | −1.3 to 20.6% |
| Read queries | 247 | 207 | 16.2% | 2.1 to 32.0% |
| Observable transcript tokens | 132,990 | 85,785 | 35.5% | 18.3 to 53.9% |
| Seconds including setup and grading | 1,112.4 | 1,009.2 | 9.3% | −1.1 to 20.3% |

Resource totals above use the 57 pairs in which both agents answered correctly. Including every attempt gives 1,124.5 versus 1,025.9 investigation seconds, 256 versus 217 queries and 135,317 versus 87,378 visible tokens. Timings sum individual sessions, including waits for tools and model responses. Parallel sessions can contend for resources.

| Task family | Correct baseline / assisted out of 12 | Assisted trials using arch | Correct pairs | Time saved | Queries saved | Visible tokens saved |
|---|---:|---:|---:|---:|---:|---:|
| Architecture | 9 / 10 | 5 | 9 | −7.6% | −4.4% | −29.7% |
| Requirement impact | 12 / 12 | 12 | 12 | 47.3% | 70.9% | 82.4% |
| Diagnosis | 12 / 12 | 4 | 12 | 8.1% | 8.3% | 18.5% |
| Converter coding | 12 / 12 | 7 | 12 | −9.0% | −26.9% | 49.0% |
| Change review | 12 / 12 | 0 | 12 | −2.5% | 8.0% | 8.3% |

Negative values indicate extra work. Only 28 of 60 assisted agents invoked arch. The review differences illustrate run-to-run variation when nobody uses the extra query. Each category has just four distinct tasks.

All five misses concern the phrase “manifest path” in architecture-3. The strict grader expects the Cargo workspace manifest while the app also has a deployment manifest. Retaining the frozen grader gives one additional correct assisted answer. Excluding that task leaves **57/57 in each arm** and identical resource comparisons. Ask explicitly for the Cargo manifest in a future version. The observed difference provides little evidence about preventing architecture mistakes.

## Design and limits

- ForgeOS efcae7d6227a360806e6492ec706ab1481e01318f0d90ba86c39bfe3004c86f1, sw-arch-dsl analysis at 52dbcd5, Node 24.22.1 and Rust 1.100.1. The [session runner](../session.mjs) used fresh Codex subagents without inherited conversation, isolated archives, alternating assignment order, 15 queries and 180 seconds per attempt. Agents shared a trusted host and were instructed to use the wrapper exclusively. Up to six ran concurrently.
- The assisted query filters checks, Cargo packages, authored scenarios and approved clauses. This tests access to a compact report. It does not evaluate the interactive panel or the entire semantic index. The coding tasks compile submitted Rust against hidden converter examples. Read the [protocol](../README.md) and [task definitions](../core.mjs) for scope.
- Savings compare sums across matched correct pairs. Percentile intervals resample task groups 2,000 times. These short tasks have high baseline accuracy. There was one integrated comparison. Separate full runs after the context and review phases are unavailable, so individual phase effects cannot be inferred.
- The standalone runner returned HTTP 403 during calibration. The session interface supplies no provider usage. Visible tokens count each logged message once with o200k_base. Billed tokens, hidden reasoning, cache effects and maintenance share are unknown. The 30% provider-token goal remains unverified. Time and query savings fell short of the 35% and 40% targets.
- After collection, review added explicit missing IDs, infrastructure error handling and query diagnostics. Regenerating the report preserved every trial measurement. The original reader did not separately record subprocess exit status. No submitted attempt timed out or hit the query limit.
