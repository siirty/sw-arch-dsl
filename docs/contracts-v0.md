# Contract obligations v0

Contracts belong to an entity and have a stable ID, a kind, a human-readable
statement, and a verification request. Inputs and outputs are ordered signature
boundaries; use a contract when the boundary imposes a behavioral rule that its
type alone cannot express. Contract statements are requirements, not evidence.

| Kind | Requirement described by the statement |
| --- | --- |
| `precondition` | What must hold before an operation may succeed |
| `postcondition` | What must hold after a successful operation |
| `invariant` | What must remain true across relevant operations |
| `side_effect` | An externally observable effect that must occur |
| `forbidden_effect` | An externally observable effect that must not occur |
| `failure` | The behavior on a specified unsuccessful path |

`verify documentation` records prose only. `verify static`, `verify test`, and
`verify runtime` each require two nonempty strings: an opaque language ID and an
expression in that language. The parser validates their presence but does not
interpret them. A declared language ID is never evidence that an evaluator or
a test exists. `invitation-checks/v0` in the example is illustrative and has no
registered evaluator.

`listContractObligations(model)` returns one record for each static, test, or
runtime request, sorted by contract ID independently of model file or entity
order. `listTestObligations(model)` filters that list to test requests. Records
include the contract and owner IDs, kind, statement, verification class,
original verification request, optional model location, and `status:
"unverified"`. Documentation-only contracts remain in the IR and viewer but
are excluded from executable obligations. Neither function reads source code,
executes a test, or asserts coverage. In particular, a forbidden effect cannot
be proven absent merely because no static call was discovered.

Run the parse-only CLI against a file or directory of `.sg` models:

```sh
swarch obligations --project . --model examples/invitation-contracts.sg --format json
```

The JSON envelope is `{ ok, exitCode, obligations }` on success, and `{ ok:
false, exitCode: 2, diagnostics, obligations: [] }` on invalid input. Exit 0
means the obligations were extracted from a valid model, **not** that they
passed. `--format text` prints one tab-separated row per obligation. This
command does not require a `tsconfig.json`. The conformance checker continues
to report every contract as unverified, including documentation-only contracts.
Only a future checker with actual evidence may set a contract result to pass or
fail; an unknown language or missing evidence must remain unverified.

The standalone [invitation contracts](../examples/invitation-contracts.sg)
illustrate success, rejection, result ownership, and an absent side effect.
The names of their checks specify obligations, not runnable generated tests.
