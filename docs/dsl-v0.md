# DSL and normalized IR v0

Status: the v0 language and IR contract. Types, canonical serialization, parsing,
TypeScript discovery, initial conformance checks, and named behavioral paths are
implemented. Flow playback and contract obligation projection are implemented;
contract verification requires evidence and is future work.

## 1. Model boundary

A model set is a caller-supplied set of `.sg` files, rooted at one repository.
Files share a namespace; their paths and loading order do not introduce namespaces.
There are no imports or filesystem reads implied by the language. Forward and
cross-file references are resolved after all declarations have been collected.

The IR is a JSON-compatible `ArchitectureModel` with `schemaVersion: "0"`, a flat
entity set, a flat relationship set, and a flow set. See
[`src/ir.ts`](../src/ir.ts). Consumers use IDs and explicit type references; they
never need to reconstruct a syntax tree or resolve dotted display names.

| Information | IR representation | Meaning |
| --- | --- | --- |
| Structure | Entities, signatures, relationships, source mappings | Declared facts to compare with implementation discovery |
| Behavior requirements | `contracts` with explicit `verification` | Obligations that need a supported checker or evidence |
| Documentation/rationale | `documentation`, `decisions`, documentation contracts | Prose with no implied proof |
| Named behavior | Ordered flow visits and branches | Declared scenarios for visualization |

No field in v0 records a successful verification. Merely declaring a contract or
relationship never proves that the implementation satisfies it.

## 2. Stable identity and hierarchy

Every authored entity, relationship, input, output, decision, contract, flow,
actor, step, and branch has a required `@id`. The IR stores the string without
`@`. An authored ID matches `[A-Za-z_][A-Za-z0-9_-]*` and is case sensitive. IDs
are unique across the entire model set, including objects nested within flows
and entities. A new element receives a new ID; a rename or move retains its ID.
Names, source paths, declaration positions, and documentation are not identity.

For example, renaming `class InvitationService @invitation-service` to
`class InviteService @invitation-service` changes its name and any name-based
references; references written as `@invitation-service` remain valid.

Nesting lowers to one `contains` edge per non-root entity. Its ID is
`contains:<child-id>`; `from` is the parent ID and `to` is the child ID. The colon
reserves generated IDs from authored ones. Reparenting retains this edge's ID
and changes `from`. Moving to the root removes the edge. There is no duplicate
`parentId` or child list in the IR. Explicit `contains` statements are excluded
from v0 syntax so hierarchy has a single authoring form.

| Parent | Allowed direct children |
| --- | --- |
| Model root or module | External, module, class, interface, function, enum, type |
| Class or interface | Class, interface, function/method, enum, type |
| Other entities | None in v0 |

`function` directly under a class/interface normalizes to `method`; an explicit
`method` keyword has the same meaning and requires such a parent. Otherwise it
normalizes to `function`. Each entity has at most one parent; containment is
acyclic. Sibling entity names must be unique, including at the root. Declarations
cannot reopen a module in another file; use distinct modules and ID references.
Overloads need distinct model names/IDs, even if source mappings share a symbol.
Enum and type entities are opaque named types in v0; member/value/type-expression
syntax can be added in a future schema revision.

## 3. Grammar proposal

EBNF conventions: `[]` optional, `{}` repetition, `|` alternatives. Whitespace
and `//` line comments separate tokens but have no semantic value. Line breaks
are not statement delimiters. Keywords are reserved and case sensitive.

```ebnf
model          = { entity | edge | forbidden_edge | flow } ;
entity         = entity_kind, name, id, [ "{", { entity_item }, "}" ] ;
entity_kind    = "external" | "module" | "class" | "interface"
               | "function" | "method" | "enum" | "type" ;
entity_item    = entity | doc | source | input | output | local_edge | local_forbid
               | decision | contract ;
doc            = "doc", string ;
doc_block      = "{", doc, "}" ;
source         = "source", ( "path", string, [ "symbol", string ]
                           | "symbol", string ) ;
input          = "input", name, id, ":", type_ref, [ doc_block ] ;
output         = "output", [ name ], id, ":", type_ref, [ doc_block ] ;
type_ref       = reference | "$", builtin ;
builtin        = "boolean" | "string" | "integer" | "number" | "bytes"
               | "void" | "unknown" ;
edge           = reference, "->", reference, ":", relation_kind, id, [ doc_block ] ;
local_edge     = relation_kind, reference, id, [ doc_block ] ;
forbidden_edge = "forbid", reference, "->", reference, ":", relation_kind, id, [ doc_block ] ;
local_forbid   = "forbid", relation_kind, reference, id, [ doc_block ] ;
relation_kind  = "implements" | "depends_on" | "calls" | "reads"
               | "writes" | "uses" | "returns" ;
decision       = "decision", id, string, "{", "because", string, "}" ;
contract       = "contract", contract_kind, id, string, "{", "verify",
                 ( "documentation" | mechanism, string, string ), "}" ;
contract_kind  = "precondition" | "postcondition" | "invariant"
               | "side_effect" | "forbidden_effect" | "failure" ;
mechanism      = "static" | "test" | "runtime" ;
flow           = "flow", name, id, "{", [ doc ], { actor }, step, { flow_item }, "}" ;
actor          = "actor", name, id, [ doc_block ] ;
flow_item      = step | interaction | branch | choice | outcome ;
step           = "step", id, reference ;
interaction    = "interact", id, reference, "->", reference, ":", string ;
branch         = "branch", name, id, [ "when", string ], "{", flow_item, { flow_item }, "}" ;
choice         = "choice", id, "{", choice_branch, choice_branch, { choice_branch }, "}" ;
choice_branch  = "branch", name, id, ( "when", string | "otherwise" ),
                 "{", flow_item, { flow_item }, "}" ;
outcome        = "outcome", name, id ;
reference      = id | [ "::" ], qualified_name ;
qualified_name = name, { ".", name } ;
id             = "@", id_text ;
```

Lexical forms:

- `name`: ASCII `[A-Za-z_][A-Za-z0-9_]*`, excluding keywords.
- `id_text`: ASCII `[A-Za-z_][A-Za-z0-9_-]*`. Keywords are allowed after `@`.
- A normal `string` is a JSON double-quoted string, including JSON escapes.
- A multiline `string` begins with `"""` followed immediately by a line break and
  ends with `"""` on its own line (apart from indentation). Its content is literal,
  with no escape processing. Remove the opening/closing delimiter lines, normalize
  CRLF to LF, remove the longest common indentation prefix of nonblank content
  lines, and join the content lines with LF. Blank lines become empty strings.
The delimiters add no leading or trailing LF. A literal `"""` within its content
  is not supported; use an escaped normal string in that case.

The longest string delimiter wins (`"""` before `"`). No interpolation or executable
expressions are evaluated by the DSL parser. Syntax may be reordered within an
entity, subject to semantic ordering of inputs and outputs. At most one `doc`
and one `source` are permitted per entity. Inputs have distinct names; named
outputs have distinct names. An unnamed output is permitted. Entities of any
kind can describe logical input/output boundaries, including external systems.

## 4. References and relationship semantics

`@id` refers directly to a known declaration. `::Invitations.MailService` starts
at the model root. An unqualified or relative dotted name searches the current
entity's children, then each ancestor's children, then the root. The first scope
containing the first name wins; subsequent segments must be its descendants.
Failure in a later segment is an error, with no fallback to a more distant scope.
Root-level edges have root scope. There is no file-local name scope.

Thus `MailService.sendInvitation` within `InvitationService.create` resolves via
the sibling `MailService` in `Invitations`. Missing declarations never become
implicit nodes. Referencing a flow/actor as an entity is an error. A type
reference must resolve to a class, interface, enum, or type; `$string` and the
other builtins use a distinct `{ kind: "builtin", name }` representation.

A local relationship uses its enclosing entity as `from` and resolves the target
normally. Root edges specify both endpoints. Both forms lower to the same
`Relationship`; their IDs are explicit and retained if endpoints or kinds change.
Multiple edges with the same endpoints/kind are permitted if their IDs differ.
Top-level `forbid A -> B : calls @id` and local `forbid calls B @id` use
the same reference and ID rules as positive edges. They are stored separately as
`forbiddenRelationships`, so they do not assert a graph edge. The parser checks
endpoint validity, and a language adapter decides which prohibitions it can
actually verify. The optional array is absent from models with no prohibitions.

| Kind | Declared meaning |
| --- | --- |
| `contains` | Parent owns the nested model entity |
| `implements` | Source fulfills the target interface |
| `depends_on` | Source relies on the target to fulfill its responsibility |
| `calls` | Source can invoke the target function/method |
| `reads` / `writes` | Source reads/modifies state represented by the target |
| `uses` | Source uses the target in a way not captured by a more specific edge |
| `returns` | Source returns a value of the target type |

`implements` targets interfaces, `calls` targets functions/methods, and `returns`
targets class/interface/enum/type entities. Other explicit kinds accept any
entity endpoints. Checking whether code actually has these relationships belongs
to a language adapter and conformance checker. Unsupported checks must stay
unverified. Input/output type references do not generate `uses` or `returns`
edges; signatures already carry those facts.

## 5. Source mapping and parser locations

`source path "src/invitations"` selects a repository-relative path and resets the
symbol context to `[]`. An optional `symbol "X"` on that statement sets `["X"]`.
`source symbol "InvitationService"` inherits the nearest annotated ancestor's
path and symbol context, and appends one exact symbol segment. A symbol-only
source without such an ancestor is an error. A segment is a nonempty literal;
its dots or other characters are never split by the DSL.

Only entities with a `source` statement receive an IR `source` field. Unannotated
entities pass the context through to annotated descendants without adding a
symbol segment. For the example:

| Node | Normalized `source` |
| --- | --- |
| Invitations | `{ "path": "src/invitations", "symbol": [] }` |
| InvitationService | `{ "path": "src/invitations", "symbol": ["InvitationService"] }` |
| create | `{ "path": "src/invitations", "symbol": ["InvitationService", "create"] }` |

Path normalization uses `/`, removes `.` and repeated separators, and resolves
internal `..`. Reject empty/absolute paths, backslashes, drive prefixes, and `..`
that escapes the repository root. Paths are case sensitive and independent of
the `.sg` file's directory. File/directory existence and ambiguous symbol matches
are checked later; no source code files are claimed to exist in this example.

`location` identifies a construct in the **model file**. `source.range` optionally
identifies its **implementation range**, supplied later by discovery. Locations
use repository-relative model paths, one-based lines/columns, zero-based UTF-16
offsets, and an exclusive end. Columns count UTF-16 code units, including a tab
as one unit. Offsets refer to the original text, before string normalization;
CRLF counts as two units and one line break. A span starts at the first token
and ends immediately after its last token, excluding surrounding whitespace and
comments. Synthesized containment edges may use the child's model span.

All IR locations are optional so a model may be built programmatically. A parser
should populate locations for every identified construct; file-level diagnostics
and individual reference token ranges can live in its separate syntax/diagnostic
data. The worked IR includes a representative method location.

## 6. Documentation, decisions, and contracts

`doc` supplies human-readable `documentation`. A decision carries its title,
`because` text, and ID. Both survive normalization as prose.

Contracts carry an ID, kind, statement, and a discriminated `verification` value:

```sg
contract invariant @unique-invitation "Only one pending invitation per address." {
  verify documentation
}
contract postcondition @stored-token-hashed "Stored invitation tokens are hashed." {
  verify test "invitation-checks/v0" "stored_token_is_hashed"
}
```

For `static`, `test`, or `runtime`, the two nonempty strings are the check language
identifier and an expression in that language. They are opaque to the v0 parser.
The example's `invitation-checks/v0` is illustrative; no engine implements it yet.
Unknown languages are representable but cannot be reported as verified. A
`documentation` variant has no check expression. `forbidden_effect` requires
the absence of an effect, while `side_effect` requires its presence. See
[contract obligations](contracts-v0.md) for the meanings of the kinds and the
deterministic obligation projection. Branch conditions below remain prose and
are distinct from these explicit verification requests.

## 7. Flows

Flows are top-level named scenarios with IDs. Use separate named flows for major
paths through the same feature; use a choice for alternatives inside a path.
Actors belong to one flow and are
not entity nodes. Each actor has a model-wide ID and a name unique within its
flow. Step references search local actors before root entities; `::Owner`
explicitly selects a root entity when an actor shadows its name. An ID reference
to an actor of another flow is invalid. Flow names are unique among flows and
are in a separate name namespace from root entities.

Each `step @id Target` lowers to a `visit`. The first visit is the start actor or
entity; later visits retain their authored order. A visit is a scenario milestone.
`interact @id Source -> Target : "label"` records an ordered transition between
known flow actors or model entities, including `external` entities. Both ends
are explicit so a viewer need not infer them from neighboring steps or branches.
Its label is required, nonblank descriptive prose. Neither visits nor interactions
assert a static `calls`, `returns`, `reads`, or `writes` edge. Declare a static
relationship separately if it is a claim to check against implementation code.
For example, a scenario visit to a repository does not imply that the repository
calls the mail service. References resolve across the complete model set.

Outside a choice, a `branch` is an optional named continuation, selectable by ID.
If selected, its items are visited in order; otherwise it is skipped. A `choice`
requires at least two branches, each with a nonblank `when` condition or one
`otherwise` fallback. Exactly one branch ID is selected for a choice; branch
order remains authored order, not evaluation priority. Conditions are descriptive
text, never executable predicates. A viewer must select by ID or let a user
select; the parser cannot decide whether a prose condition holds. Both kinds of
branch can nest. Each branch has at least one item; flows begin with a visit.
Sibling branch names must be distinct, and a choice has at most one `otherwise`.

`outcome name @id` terminates its selected path. No item may follow it in the
same sequence. If every choice alternative terminates, nothing can follow the
choice either. An optional branch that terminates does not prevent the skipped
path from continuing. When only some choice alternatives terminate, later items
continue for the remaining paths. Each flow item retains a stable authored ID
and model location, including nested choices and outcomes. `serializeModel`
preserves item and alternative order at every depth for deterministic rendering;
playback controls and animation belong to #7. See
[`invitation-paths.sg`](../examples/invitation-paths.sg) for two named paths,
exclusive alternatives, explicit interactions, an external system, and outcomes.

## 8. Canonical serialization

`serializeModel(model, options?)` accepts a valid, resolved v0 IR. It does not
parse, resolve references, check unique IDs, or validate structural semantics.
Those are the preconditions established by the future validator.

- Serialize plain JSON objects, with object keys in ECMAScript canonical order:
  integer-index keys numerically, other string keys in UTF-16 lexical order.
- Sort entities, relationships, flows, each entity's decisions/contracts, and
  each flow's actors by ID using UTF-16 lexical comparison (not the host locale).
  Sort forbidden relationships by ID when present.
  - Preserve input/output order, symbol segment order, and flow item/choice
    alternative order at every nesting depth. Reordering these changes meaning.
- Required arrays are always present, including when empty. Optional properties
  are omitted when absent or `undefined`. Null is not a substitute for absence.
- Use two-space indentation, LF formatting, and one final LF. Strings use JSON
  escaping. Reject non-JSON values rather than silently corrupting them.
- Locations and implementation ranges are included by default. Pass
  `{ includeLocations: false }` for a projection that ignores coordinate changes;
  source paths/symbols and all semantic fields are retained. This is not a semantic
  diff algorithm, and changing an actual source mapping remains significant.
- Serialization does not mutate the input.

## 9. Worked example and acceptance mapping

Load [`invitation-flow.sg`](../examples/invitation-flow.sg) and
[`invitation-types.sg`](../examples/invitation-types.sg) as one model set. The
complete manually authored IR is
[`invitation-flow.ir.ts`](../examples/invitation-flow.ir.ts); its deterministic
JSON rendering is [`invitation-flow.ir.json`](../examples/invitation-flow.ir.json).
Regenerate the JSON with `npm run example:update`.

The original example is restated in v0 syntax with explicit IDs and source
annotations. All original node names, documentation, rationale, relationships,
input/output types, actor, and visit/branch order are retained. Explicit `step`
statements replace the original exploratory arrow chain. Three missing types
are now declared in a second file, and the referenced `sendInvitation` method is
declared. A test-classified contract and a prose branch condition demonstrate
their distinct representations.

| Requirement | Evidence |
| --- | --- |
| All initial entity/relationship kinds | Exported unions and compile-time fixtures |
| Stable identities and hierarchy | Explicit IDs and generated containment IDs |
| Documentation and contracts kept distinct | Separate fields and verification union |
| Inputs, outputs, nesting, source mapping | Worked invitation IR |
| Cross-file references | Type declarations in the second `.sg` file |
| Actors and sequential branches | Ordered flow IR |
| Parser-facing location metadata | `ModelLocation` and example method span |
| Deterministic JSON | Serializer, committed JSON, permutation/order tests |

The parser tests compare both `.sg` files with the manual IR while ignoring
locations in that comparison, then check locations separately. They also cover
cross-file resolution, deterministic output, and representative semantic failures.
They do not claim model/code conformance.
