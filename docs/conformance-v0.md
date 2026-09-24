# TypeScript conformance v0

`checkConformance(model, graph, options?)` compares the normalized declared
model with a complete, successfully discovered TypeScript project. It does not
parse files, run code, or evaluate contracts. Run `parseModel` and
`discoverTypeScript` first. A TypeScript compilation failure means discovery
returns no graph, so no conformance result is produced.

## Source mapping and signatures

- An exact source file path and lexical symbol segments must resolve to one
  declaration. A directory path may resolve to a unique declaration with those
  segments, or to a collection of modules when the modeled entity is a module
  with no symbol segments. Zero matches fail; multiple declaration matches fail
  as ambiguous. A directory module requires at least one discovered source file.
- The checker compares mapped symbol kinds. Unmapped model entities remain
  declarations, but checks that need their implementation are unverified.
- An input/output declaration on a function or method requests a signature
  check. Input order, names, count, and supported types are compared; a single
  output describes the return type. A model signature matches if at least one
  overload matches; extra overloads are allowed. Empty input/output lists do
  not request a check. The model has no optional/rest or generic syntax, so
  those modifiers are outside this check.
- `$string`, `$boolean`, `$number`, and `$void` compare directly with
  TypeScript's type strings. An entity type compares by its name only if the
  referenced entity resolves to a unique mapped name in the model.
  `$integer`, `$bytes`, `$unknown`, or multiple outputs make a type
  comparison unverified. A TypeScript `number` cannot prove integral values.
  Type aliases, generics, and semantically equivalent but differently printed
  TypeScript types are not normalized in v0.

## Relationships and coverage

Positive edges supported by this checker:

| Declared relationship | Evidence |
| --- | --- |
| `contains` | Discovered containment; a directory module can own a declaration in one of its files |
| `implements` from class to interface | Resolved TypeScript implementation edge |
| `calls` between functions/methods | Direct statically resolved call edge |
| `depends_on` between modules | Internal module import |

The same evidence detects violations of forbidden edges. A passing prohibition
means **no such edge was discovered within this static coverage**; it does not
prove an interaction is impossible at runtime.
Calls to a mapped target inside a nested callback of the mapped caller are
reported as unverified for both required and forbidden `calls` relationships.
They are not treated as absent direct calls.

Other kinds and endpoint shapes, such as class-to-class `depends_on`, `reads`,
and `writes`, are unverified.
Unmapped endpoints are also unverified. The checker never promotes flow visits,
prose, design rationale, or contracts to proven facts.

Exported declarations without a source mapping are reported as warnings by
default. Only imports resolved to internal modules are eligible for boundary
checks. A cross-boundary warning requires both files to have a unique,
most-specific mapped module owner; a positive module `depends_on` edge allows
the import. External package imports and ambiguous or unmodeled boundaries are
not claimed to be verified. Duplicate imports have distinct source locations.

## CLI and diagnostics

Build once with `npm run build`, then run from the project being checked:

```sh
node /path/to/sw-arch-dsl/scripts/swarch.mjs check \
  --project . --model architecture --tsconfig tsconfig.json
```

Or install/link the package and run `swarch check`. `--model` accepts a file
or directory containing `.sg` files; directories are traversed recursively.
`--unmodeled off|warning|error` and `--cross-boundary off|warning|error`
control coverage findings. `--format json` emits a versioned envelope with
`{ schemaVersion, ok, exitCode, assurance, diagnostics, checks, obligations }`
for tools; `schemaVersion` is currently `2`, which adds `assurance` (with the
overall level as its nested `level` field). Failure payloads such as
`check.input` also carry `schemaVersion: 2`; v1 consumers should ignore
unknown fields. See [CI integration](ci-check-v1.md) for the complete output
contract and `--require-obligations` policy. Text output includes the model
location and, where available, the observed source location. A missing
mapping has no observed source location to report.

Every check contains `code`, `subject`, `status` (`pass`, `fail`,
`unverified`), `severity`, `verification` (`static`,
`test-required`, `runtime/property`, or `documentation-only`),
and optional model/source locations. `diagnostics` contains all failed and
unverified checks. Contracts are listed as unverified obligations with their
declared verification mechanism. Exit status is `0` for no error findings,
`1` for conformance errors, or `2` for invalid input, model, or TypeScript
project. Warnings do not change the exit status.

The CI command and semantic model diff are described in
[CI integration](ci-check-v1.md). Contract evaluation remains unsupported;
declared verification requests are never treated as evidence of success.
