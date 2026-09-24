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

## Coverage policy

`--require-coverage none|discovery|verified` defaults to `none`. `discovery`
fails (exit 1) when discovery examined no implementation source files at all;
`verified` also fails when the model is not fully mapped, that is when
assurance is `indeterminate` (or failed with nothing but unverified findings —
configured coverage findings do not mask an empty evidence set). A gate
failure emits a `policy.coverage_gate` error finding. Warnings and permissive
partial coverage still exit zero, but the summary states that evidence is
partial. An exploratory model can keep the default; an enforced architecture
model should use `--require-coverage verified --unmodeled error
--cross-boundary error`.

## Assurance summary

Successful conformance runs carry an `assurance` object in the JSON output,
whose nested `level` states the overall level (there is no top-level
`assuranceLevel` field). The summary counts, by remediation path: mapped vs
mappable entities, verified vs declared supported relationships, unsupported
relationships, unmapped relationship endpoints, requested vs verified
signature checks, contracts grouped by verification class, unmodeled exports
and boundary imports, and discovered symbol/source-file counts. The level is
one of `fully-verified`, `partial`, `indeterminate` (valid model but
insufficient coverage), `failed` (a verified violation), or `invalid`
(mapping errors). There is deliberately no single coverage percentage; the
categories have different remediation paths. A zero-symbol/zero-pass run can
no longer be described as conformance passed: text mode reports
`assurance indeterminate (coverage insufficient)` and, on exit zero, an
explicit partial-evidence warning.

## Output contract

`--format json` writes a single JSON object to standard output. Check
output uses `schemaVersion: 2` (v2 adds `assurance`; failure payloads such as
`check.input` also carry 2; v1 consumers should ignore unknown fields):

```json
{
  "schemaVersion": 2,
  "ok": true,
  "exitCode": 0,
  "assurance": {
    "mappedEntities": 2, "mappableEntities": 2,
    "verifiedRelationships": 1, "declaredSupportedRelationships": 1,
    "unsupportedRelationships": 0, "unmappedRelationshipEndpoints": 0,
    "signatureChecksVerified": 1, "signatureChecksRequested": 1,
    "contracts": { "static": 0, "test-required": 0, "runtime/property": 0, "documentation-only": 0 },
    "unmodeledExports": 0, "unmodeledBoundaryImports": 0,
    "discoveredSymbols": 1, "discoveredSourceFiles": 1,
    "level": "fully-verified"
  },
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
