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
