# sw-arch-dsl

A version-controlled, agent-editable software architecture model that stays close to the code.

The goal is to describe architecturally meaningful parts of a codebase—external systems, modules, classes, functions, types, enums, dependencies, contracts, design rationale, and named behavioral flows—in a text format that lives with the implementation.

The model should support four uses:

1. **Specification** — express intended structure, responsibilities, boundaries, and major runtime paths.
2. **Conformance** — mechanically check that modeled symbols and relationships still correspond to the implementation.
3. **Review** — compare model revisions as a semantic graph diff, highlight changed nodes and interactions, and drill down to the underlying source changes.
4. **Verification** — turn contracts and behavioral flows into test obligations, and later use tests/runtime observations as evidence that the implementation matches the model.

## Working with ForgeOS

Use Node 22+, Git and a current Rust toolchain. With a sibling ForgeOS checkout, start with a bounded query and generate an offline view in a private directory.

```sh
npm ci
npm run build
node scripts/swarch.mjs brief --project ../forge-os "What requirements cover runtime startup?"
node scripts/swarch.mjs context RUN-011 --project ../forge-os --budget 1000 --format text
node scripts/swarch.mjs explore --project ../forge-os --output ../architecture.html
```

Open the HTML locally. Add [semantic discovery](docs/rust-discovery.md) for precise callers and [verification records](docs/verification.md) for executed tests. The default snapshot includes declared paths and source structure. Keep generated files private.

- [Query the architecture](docs/context.md), [compare revisions](docs/explorer.md) and [review lessons](docs/knowledge.md).
- [Load a JSON snapshot in the ForgeOS shell](https://github.com/siirty/forge-os/blob/main/specifications/architecture-panel.md).
- [Use the local MCP server](docs/optimization.md) and [inspect real tool calls and paired results](benchmark/results/optimization.md).
- [Check phase acceptance](docs/platform.md) and [read the agent benchmark](benchmark/results/forgeos.md).

See [docs/vision.md](docs/vision.md) and [examples/invitation-flow.sg](examples/invitation-flow.sg).

## Implemented foundation

- [v0 DSL grammar and semantics](docs/dsl-v0.md)
- [Language-neutral IR types](src/ir.ts) and deterministic `serializeModel`
- [Complete invitation IR](examples/invitation-flow.ir.json), including a branching flow
- `parseModel` for `.sg` files with cross-file resolution and source-located diagnostics
- `discoverTypeScript` for a separate, deterministic TypeScript implementation graph
- `checkConformance` and `swarch check` for mapped symbols, supported
  signatures/relationships, forbidden relationships, and coverage findings
- [Named flow paths](examples/invitation-paths.sg) with explicit scenario
  interactions, exclusive choices, and terminal outcomes
- Hierarchical browser viewer of the normalized model, with stable-ID selection,
  collapse/expand, aggregated declared relationships, and an entity inspector
- Named flow playback with manual branch choices, step navigation, and a distinct
  scenario interaction overlay on the hierarchical graph
- [Semantic model diff](docs/semantic-diff-v0.md) across Git revisions, with
  stable-ID classification and machine-readable JSON
- Source drill-down from mapped viewer nodes, including symbol-level code changes
  between Git revisions and conformance errors for stale mappings
- Deterministic [contract obligations](docs/contracts-v0.md) via
  `listContractObligations`, `listTestObligations`, or `swarch obligations`
- [CI integrity check](docs/ci-check-v1.md) with versioned JSON output,
  configurable coverage severity, and an explicit required-obligation gate

The caller supplies the complete set of `.sg` files and repository-relative paths.
The parser does not read files or discover imports:

```ts
import { parseModel, formatDiagnostic, serializeModel } from "sw-arch-dsl";

const result = parseModel([
  { path: "architecture/main.sg", content: mainText },
  { path: "architecture/types.sg", content: typesText },
]);
if (!result.ok) {
  console.error(result.diagnostics.map(formatDiagnostic).join("\n"));
} else {
  console.log(serializeModel(result.model));
}
```

Diagnostics also have stable `code`, `offending`, and `location` fields for tooling.
An invalid model has no returned IR. The parser validates model consistency; it
does not compare declarations with implementation code.

Flows start at a model entity or flow-local actor with `step @id Target`.
`interact @id Source -> Target : "label"` names an ordered transition between
existing actors/entities; it does not imply a static `calls` edge. A `choice`
selects exactly one named branch by ID, and an `outcome name @id` ends that
selected path. Branch `when` text is descriptive rather than executable. See
[the flow contract](docs/dsl-v0.md#7-flows) for selection and continuation rules.
`projectFlow(model, flowId, selections)` returns a deterministic ordered path,
branch controls, participants, and explicit interactions for a selected flow.
`selections` uses a choice ID mapped to a branch ID, or an optional branch ID
mapped to `true`/`false`. The initial preview chooses the first authored choice
alternative and skips optional branches; it does not evaluate prose conditions.

## TypeScript discovery

Pass a project root with a `tsconfig.json` (or provide the configuration path
relative to that root). The TypeScript compiler resolves imports, exports, types,
heritage, and direct calls:

```ts
import { discoverTypeScript } from "sw-arch-dsl";

const result = discoverTypeScript("/path/to/repository", "tsconfig.json");
if (result.ok) {
  console.log(JSON.stringify(result.graph, null, 2));
} else {
  console.error(result.diagnostics);
}
```

The implementation graph is separate from the authored `ArchitectureModel`.
Its IDs use repository-relative source paths and lexical symbol names; renaming
a symbol changes its discovered ID but never changes a model `@id`. File moves
change discovered IDs. Symbol ranges use the same one-based line/column and
zero-based UTF-16 offset convention as the model. Only project source files are
nodes; external package imports retain their specifier without a target node.
The graph records module imports, containment, inheritance, interface
implementation, and statically resolved direct calls. It does not establish
runtime behavior or claim that an authored model is verified.

Solution-style `tsconfig.json` files (`files: []` plus `references`) are
supported: discovery follows project references recursively and analyzes each
referenced project with its own compiler options. A configuration selecting no
files contributes only its references; discovering no source files at all fails
with an actionable diagnostic rather than passing.

Callable variables and class properties (`const handleSubmit = async () => ...`,
class property arrows) are discovered with stable lexical identities such as
`src/file.ts#SurveyForm/handleSubmit`, and their direct calls belong to them —
the enclosing component is not attributed. Anonymous deferred callbacks remain
uncertain evidence. Discovery returns diagnostics without a graph if TypeScript
reports compilation errors. Dynamic calls, computed properties, and constructors
are outside the call graph. See
[the discovery contract](docs/discovery-v0.md) for identity and coverage details.

## Conformance checking

After `npm run build`, run the CLI from a TypeScript project with a
`tsconfig.json` and an `architecture/` directory of `.sg` model files:

```sh
node /path/to/sw-arch-dsl/scripts/swarch.mjs check --project . --model architecture
```

`--format json` gives structured checks and diagnostics. The command returns
0 for no errors, 1 for model/code drift, and 2 for invalid inputs or compilation
errors. Use `--unmodeled error` or `--cross-boundary error` to make coverage
findings fail the check. Forbidden edges use syntax such as
`forbid Service -> Repository : depends_on @no-dependency` or
`forbid calls Repository.save @no-save-call` inside an entity.

See [conformance v0](docs/conformance-v0.md) for exact coverage, signature
comparison rules, and the meaning of an unverified result. The example
invitation model has illustrative source mappings and requires a corresponding
TypeScript implementation before it can pass the checker.

## Architecture viewer

Build the package, then point the viewer at a `.sg` file or directory of model
files. It parses the model once and serves its normalized IR to a local browser
page. The server listens only on `127.0.0.1`; stop it with Ctrl+C.

```sh
npm run build
node scripts/swarch.mjs view --project . --model examples/viewer-demo.sg
```

Open the printed URL. The example spans four modules and an external provider,
with two selectable behavioral flows. Select a flow and a branch, use the
timeline or previous/next controls to step, or press Play/Pause to animate.
Drag the graph background to pan, scroll over it to zoom around the pointer, or
use the zoom controls to step in, step out, and reset to 100%. Drag cards to
reposition them; the movement follows the pointer at any zoom level.
Flow interactions are orange overlays, distinct from gray static relationships;
actors are shown as flow-local cards. Unrelated nodes remain clickable but fade.
Branch conditions are descriptive; the viewer never evaluates them.
Expand a node with `+`, select it to read its documentation, decisions, contracts,
source mapping, and original inbound/outbound relationships. Selecting a related
entity reveals its ancestors. The URL fragment records the selected stable ID;
the **Open IR JSON** button can load another normalized v0 model in the browser.
When endpoints are hidden, edges group the underlying relationships between
their nearest visible ancestors; counts show grouped edges. Relationships wholly
inside one collapsed node appear as an internal-link count. Flow endpoints
inside collapsed nodes project to their visible ancestor, including self loops.
Select **Open implementation** in the inspector of a mapped node to see its
TypeScript declaration and source coordinates. **Back to model** preserves the
selected node, expanded hierarchy, and flow playback state. Unmapped or stale
source annotations display a conformance finding instead of opening arbitrary
files. Uploaded IR JSON does not inherit source access from the served model.

To compare source between two committed revisions, check out the head commit
with a clean worktree and launch review mode:

```sh
node scripts/swarch.mjs view --project . --model architecture \
  --base main --head HEAD
```

The viewer resolves symbols against the checked-out head and reads both versions
from Git. A review summary appears above the graph with added, modified and
removed entities, relationships, forbidden relationships, containment moves,
and affected flows. Selecting a change opens its node, relationship details,
or flow playback. The head graph marks changed entities and relationships and
counts affected descendants of collapsed nodes. Switch to **Base model** to
inspect removed nodes and their original hierarchy; **Head model** returns to
the proposed architecture. The inspector shows field-level before/after values,
documentation and decisions. Conformance errors, warnings and unverified checks
appear in the summary and on head model nodes before source is opened. A failed
TypeScript discovery is reported as unavailable, never as a passing check.

The source panel shows changed lines within each selected head class,
function, or method; unrelated edits in the same file are excluded. It reports
an added symbol if it cannot find that symbol at the base revision. For moved
files, keep the model entity's stable ID and update its source path in the head
model so the base and head mappings can be paired. Historical directory source
mappings are searched for a unique declaration in tracked TypeScript files.
The source drill-down is available on the head model. Semantic diff describes
declared changes, flow playback illustrates authored scenarios, and conformance
checks only the supported static relationships; a model without changes does
not establish that code is unchanged. Contracts remain unverified until their
requested verification mechanism is implemented. This view does not edit code.

## Semantic diff

Compare two committed model revisions without checking out either one:

```sh
node scripts/swarch.mjs diff --project . --model architecture --base main --head HEAD
```

The JSON result separates entity, relationship, prohibition, and named flow
changes. It identifies containment moves and the affected steps within a
changed flow. Text formatting and changes to model source positions do not
appear as semantic changes. The [diff contract](docs/semantic-diff-v0.md)
defines identity, field classification, and failure behavior.

## Development

Requires Node.js 22 or newer and npm.

```sh
npm ci
npm run check
npm test
```

`npm test` builds the TypeScript sources and examples, then runs Node's test
runner. `npm run example:update` refreshes the committed example JSON from the
typed, manually authored IR. After building, the package entry is
`dist/src/index.js`.

## ForgeOS pilot

[Trace AT-003 from approved requirements to Cargo packages](docs/forgeos-acceptance.md) and review declared dependencies and launch paths. After building, run `node scripts/swarch.mjs forgeos context @runtime --project ../forge-os` with a current Rust toolchain. This external profile leaves the ForgeOS checkout unchanged.

## Architecture platform

Track progress in the [acceptance ledger](docs/platform.md). The [paired benchmark](benchmark/README.md) compares repository exploration with architecture-assisted tasks. [Rust discovery](docs/rust-discovery.md) supports cached syntax facts and opt-in rust-analyzer links.
