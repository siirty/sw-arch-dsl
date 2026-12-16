# Paired ForgeOS benchmark

Build sw-arch-dsl first. Use Node 22+, Git, Rust, Cargo, ripgrep, GNU tar, Bubblewrap, GCC and prlimit on Linux with user namespaces enabled. Use a disposable machine. The subject repository must contain the pinned commit in core.mjs. A shallow clone at a later revision needs more history.

```sh
SWARCH_PROVIDER=/absolute/path/to/approved-local-provider \
  node benchmark/run.mjs ../forge-os benchmark/driver.mjs ../results-001 smoke 0
```

The final argument is measured architecture maintenance time in seconds. Use zero only when no maintenance was performed for this run. Use a fresh directory per run. Smoke runs one pair per category. Full runs twenty tasks three times in alternating arm order. Keep the provider, generation settings, tool revision, hardware and timeouts fixed within comparisons. Never send repository data to a provider without authorization.

The trusted provider executable receives one JSON object with instructions and transcript on stdin. Return a JSON object with message (a parsed read request or answer) and optional usage.total_tokens for this call. Use a stateless, tool-free model. No previous trial state, project files or independent tools may be added by the provider. The supplied controller mediates repository reads. Only the assisted arm receives the architecture report. Each trial uses a separate archived checkout with fresh Git metadata. The grader and other trials are absent from the model's read sandbox. The provider executable and host tools are trusted. Never substitute untrusted executables. The implementation grader compiles and runs submissions separately under Bubblewrap without access to the project, grader, network or credentials.

The JSONL journal records each attempt before the next trial. Inspect failed, timed-out, incorrect and unpaired trials before interpreting report.json. Accuracy includes failures. Savings use only pairs where both answers were correct. A positive value means lower assisted cost. The percentile intervals resample complete task groups with replacement 2,000 times and are exploratory. Token savings are null if either arm lacks usage for any included pair. Bytes are payload lengths, never token counts. Investigation time includes architecture analysis. Total time also includes setup and grading. Add maintenance separately to assisted totals when reporting end-to-end costs. Do not compare incomplete runs as successful benchmarks.

The four code tasks exercise extensions of the existing converter with hidden regression and boundary cases. They do not establish productivity for arbitrary feature work. Diagnosis mutations are committed into clean snapshots. Review mutations remain visible in the working tree. Strict grading requires exact JSON keys and values. Smoke checks with deterministic fixture providers validate infrastructure only.

## Independent agent sessions

Use this mode with trusted agents that can follow a restricted command protocol. The host can access the scorer and all checkouts. Individual repository reads and submitted programs run under Bubblewrap. An agent with independent shell access could bypass this protocol. Use the stateless provider controller for untrusted participants.

Build first. Create an empty, private, absolute results directory outside the subject and tool. Give each fresh agent a unique integer from 0 through 119. A host wrapper can hide these paths.

```sh
export SWARCH_SUBJECT=/absolute/path/to/forge-os
node benchmark/session.mjs "$RESULTS" "$ID"
# Follow the returned instructions, always using the same prefix including ID.
node benchmark/session.mjs "$RESULTS" "$ID" ls
```

Use a new context for each trial, serialize commands within a trial and never share earlier answers. An example host instruction is “Independent benchmark. Run only /path/to/runner 21 and follow its trial instructions using only this command prefix. No delegation. Return just Recorded.” The wrapper forwards arguments to the session command after the results directory. Enforce the 180-second deadline on the host for abandoned sessions. Close those with the timeout command. Never replace failed runs.

```sh
node benchmark/session.mjs "$RESULTS" report > "$RESULTS/report.json"
```

Check for 60 attempts per arm and zero unpaired trials. Keep the directory private. It contains project excerpts and answers. The visibleTokens field counts each recorded prompt, query string, reply and submission once using o200k_base. It excludes host instructions, wrapper syntax, protocol overhead, hidden reasoning, cache behavior and repeated model context. Provider usage remains null.

Report mode exits with status 2 when IDs are missing. The summary distinguishes schedule completeness from successful grading. Setup, reader infrastructure and grading errors count as failed attempts. See [the recorded ForgeOS run](results/forgeos.md).

On a Linux host with Bubblewrap and ripgrep, run `SWARCH_TEST_READER=1 node --test tests/benchmark.test.mjs` to exercise pathless search and oversized output. Commands read from the project with stdin disabled. Large outputs are capped, so use narrow queries.

## Live tool sessions

In the optimized relay an assisted agent can explicitly invoke arch, which calls the production swarch brief CLI with its task. The agent may supply a different topic or call context, constraints, tests, dependencies or impact. Each invocation counts as one query and includes CLI startup time. The controller records exit, success, elapsed milliseconds and returned bytes. Status 1 from impact is a policy finding with usable evidence. A failed invocation remains in the trial. A custom search is counted under successful use but excluded from the conservative task-default adoption metric unless it is a review-specific tool. Baseline agents keep the original repository queries. The automatic provider controller supplies a brief instead of the legacy fixed impact summary. That is a different experiment from voluntary use.

## Metered voluntary calls

Prebuild the parser with `cargo build --locked --manifest-path cargo-adapter/Cargo.toml`. Use the same approved stateless provider and the supplied driver in both arms. Set SWARCH_EXPLICIT_TOOLS=1 to disable automatic context. The assisted driver recommends a first read and accepts the same architecture commands as session mode. Each completed provider turn contributes its reported usage.total_tokens. Missing usage keeps that trial's total unknown. A failed driver may lose its partial call log, so always inspect failures. Smoke with a deterministic provider first to check installation. Such a run cannot establish model performance.

```sh
SWARCH_EXPLICIT_TOOLS=1 SWARCH_PROVIDER=/absolute/path/to/approved-local-provider \
  node benchmark/run.mjs ../forge-os benchmark/driver.mjs ../metered full "$MAINTENANCE_SECONDS"
node benchmark/acceptance.mjs ../metered/explicit.json "$MAINTENANCE_MS"
```

Supply the same measured duration in the indicated units. Omit the acceptance command's second argument when maintenance is unknown. The command also accepts a full session report. It checks the schedule and recomputes results from the anonymous rows. It exits unsuccessfully for any missed or unknown agent gate. Separate checks cover semantic indexing, service latency and ownership. See [measurements and limitations](results/optimization.md).

## Automated upkeep across ForgeOS revisions

Measure the incremental cost of refreshing the syntax index, checking declared scenario bindings and ownership, and computing change impact. Run the existing ForgeOS verification workload and the added analysis sequentially on each clean revision in the same disposable clone. The measured share is the sum of architecture milliseconds divided by the combined milliseconds. ForgeOS verification already includes its own architecture policy and requirement checks. This measures the additional cost of sw-arch-dsl. Manual authoring and review, semantic indexing, external CI setup and deployment are outside this sample.

Use a trusted local ForgeOS repository with the full SHA-256 history, the pinned Rust toolchain, dependencies cached for offline operation, and prerequisites for `cargo xtask verify`. This executes code from each revision. Use a disposable machine. Build sw-arch-dsl first. From its root, run the following in Bash with FORGEOS set to the absolute path of that repository.

```bash
set -eu
export CARGO_NET_OFFLINE=true
dir=$(mktemp -d)
project=$dir/subject
git clone --quiet --no-local "$FORGEOS" "$project"
base=$(git -C "$project" rev-parse efcae7d)
head=$(git -C "$project" rev-parse b108191)
git -C "$project" checkout -q --detach "$base"
(cd "$project" && cargo xtask verify)
node scripts/swarch.mjs context RUN-011 --project "$project" >/dev/null
git -C "$project" rev-list --first-parent --reverse "$base..$head" > "$dir/order"
failed=0
while read -r rev; do
  git -C "$project" checkout -q --detach "$rev"
  node benchmark/upkeep.mjs --trusted-project "$project" </dev/null \
    >> "$dir/trials.jsonl" 2> "$dir/$rev.log" || failed=1
done < "$dir/order"
node benchmark/upkeep.mjs --report "$dir/trials.jsonl" "$base" "$head" "$project"
test "$failed" -eq 0
```

Preserve failures and keep logs private. The report checks both endpoints and every intermediate revision against Git. A failed verification, failed analysis or insufficient coverage leaves the share unknown. A share at or above 5% fails this workload check. Report developer maintenance separately using a work log from the same development sample.
