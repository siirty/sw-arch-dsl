# Architecture CI check v1

Build the CLI, then run a single check against a TypeScript project and its
repository-relative `.sg` files:

```sh
npm ci
npm run build
node scripts/swarch.mjs check \
  --project tests/fixtures/ci-check \
  --model architecture \
  --unmodeled error --cross-boundary error \
  --format json
```

For another project, set `--project` to its root and `--model` to a file or
directory beneath that root (default: `architecture`). The project needs a
`tsconfig.json`, or pass `--tsconfig`. The CLI runs without a browser or
interactive prompts. The repository's GitHub Actions workflow runs the
committed valid fixture; `tests/ci-check.test.mjs` also introduces model/code
drift and checks that it fails.

The command parses every model file, validates model semantics and references,
discovers the TypeScript project, and checks source mappings, supported
relationships, forbidden edges, signatures, and configured coverage findings.
`--unmodeled` and `--cross-boundary` accept `off`, `warning`, or `error`
(default `warning`). Use `error` when those coverage gaps should fail CI.
An unsupported relationship remains unverified even in strict coverage mode.

## Required obligations

`--require-obligations none|test|all` defaults to `none`. `test` requires
all contracts declared with `verify test`; `all` requires every executable
static, test, and runtime contract. Documentation-only contracts are excluded.
The command emits each obligation and its verification request. At present,
there is no registered contract evaluator or test evidence integration:
obligations remain `unverified`. When required, an unresolved obligation
produces an error finding and exit 1, even if static conformance passes.
Neither a test name nor a passing `npm test` run automatically proves its
associated contract. Projects declaring required contracts should expect the
strict gate to fail until evidence verification is implemented; keep the
default mode for models that only track pending obligations.

## Output contract

`--format json` writes a single JSON object to standard output. Check
output uses `schemaVersion: 1`:

```json
{
  "schemaVersion": 1,
  "ok": true,
  "exitCode": 0,
  "diagnostics": [],
  "checks": [],
  "obligations": []
}
```

`checks` are conformance results with `code`, `subject`, `status`
(`pass`, `fail`, `unverified`), `severity`, `verification`,
`message`, and optional `modelLocation` and `sourceLocation`. Required
obligation checks also carry `required: true` and retain
`status: "unverified"`. `diagnostics` contains checks other than passes;
on parser, discovery, or input failure it instead contains errors from that
stage. Such a failure has `checks: []`. Each `obligations` item carries its
contract ID, owner ID, kind, statement, verification request/class, model
location when available, `status: "unverified"`, and `required: boolean`.
Malformed input gives an empty obligations list; no result is presented as
verified when model or discovery fails. Unknown additional fields may be
introduced within this schema version; consumers should key on `code` and
`status`, not diagnostic prose or array positions.

Exit codes are **0** for a successful check (warnings and unrequired
unverified claims may remain), **1** for an error finding including drift or a
required unresolved obligation, and **2** for invalid input, invalid model,
or failed TypeScript discovery. `ok` is true exactly when the exit code is 0.
In text mode, diagnostics include model and observed source coordinates when
available. Missing mappings cannot have an observed source location.

## Agent review sequence

1. Edit the model and implementation, and add or update verification.
2. Run `swarch check` with the project's chosen coverage and obligation policy.
3. Run `swarch diff --project . --model architecture --base BASE --head HEAD`
   to describe declared model changes across commits.
4. Present the semantic diff, diagnostics, and source changes together.

`diff` is review output, independent of the working-tree check. An empty
semantic diff says only that the declaration did not change.
