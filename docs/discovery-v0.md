# TypeScript implementation discovery v0

The `discoverTypeScript(projectRoot, tsconfig?)` adapter analyzes one TypeScript
compiler project and returns an `ImplementationGraph`. It is independent of the
authored `ArchitectureModel`: an observed edge is evidence of a statically
resolved source relationship, not proof of a behavior contract.

## Configurations and project references

`tsconfig` selects the starting configuration inside the project root. Discovery
follows `references` recursively (a reference may name the configuration file or
its directory, which implies `tsconfig.json`). Every configuration reachable
from the selected one is analyzed with **its own compiler options and checker**;
one project's `strict` flag or path mappings are never applied to another
project's sources. Configurations are analyzed in repository-relative order, and
a file reached through several references is discovered once, by the first
configuration in that order. A reference outside the project root is followed
but contributes nothing outside it.

A configuration whose inputs are empty (for example a solution-style
`tsconfig.json` with `files: []`, or an `include` that matches nothing) is not
an error; it contributes only its references and is noted with a
`discovery.empty_configuration` diagnostic. When more than one configuration is
analyzed, a `discovery.references_followed` diagnostic names them all. A file
reached through several references is analyzed only by the first configuration
in that order, including its import declarations: later configurations do not
re-analyze it and do not re-record its imports.

Discovering no source files at all fails discovery with
`discovery.no_source_files` instead of passing. The checked source universe is
therefore exactly the selected configuration plus its transitive references;
discovery never returns a successful empty graph. A referenced configuration
that cannot be read or parsed, or a referenced project with compilation errors,
fails the whole discovery. Symbol IDs remain repository-relative and identical
whether a file was reached directly or through references; edges and imports are
only recorded within the configuration that resolved them.
## Nodes and identity

The graph contains a node per source module and per supported declaration:
function, class, method, interface, enum, and type alias. Callable variable
declarations and callable class properties (`const name = () => ...`,
`const name = function ...`, `property = () => ...`) are discovered as `function`
symbols under a **lexical identity**: `src/file.ts#name` at module level,
`src/file.ts#Component/handler` nested inside another discovered callable, and
`src/file.ts#Class/property` on a class. A named function expression keys by its
own name; an anonymous one by the variable. Lexical ownership is independent of
runtime invocation: discovering a handler never claims that a browser event
invokes it. Anonymous inline callbacks (`.then(() => ...)`) do not become nodes.
Declaration nodes include source file, range, lexical symbol segments, export
status, and callable signatures. Export status includes exports obtained through
an ES module re-export. Public methods of exported classes/interfaces count as
exported. Anonymous default-exported functions/classes use the lexical segment
`default`. Overload declarations share a symbol ID and retain their overload
signatures; the implementation declaration supplies the range when available.

IDs have the form `ts:<encoded-repository-path>#<encoded-symbol-segments>`.
Segments are separated by `/`; the empty segment list identifies the file's
module node. Encoding uses `encodeURIComponent`. Source offsets and signature
types do not enter the ID. A symbol rename or file move changes the discovered
ID; a change to a body, signature, or line number does not. Authored model IDs
have separate stability rules.

Ranges contain the full declaration or call expression and follow the model's
one-based line/column, zero-based UTF-16 offset, exclusive-end convention.
Arrays of symbols, edges, and imports are sorted; their JSON output is
deterministic for fixed inputs, TypeScript version, and compiler configuration.

## Relationships

- `contains` links each supported declaration to its containing class,
  interface, or source module.
- `extends` and `implements` link heritage clauses to locally discovered
  declarations when the TypeScript checker can resolve them.
- `calls` links a function/method containing a direct call to a locally
  discovered function/method, with a call-site range. Multiple call sites
  remain distinct. Overload calls resolve through the selected signature.
- `imports` is a separate list with its module specifier and import span.
  Resolved project imports include a destination module ID; external imports
  retain their specifier without a target ID.

A direct call inside a discovered callable's own body belongs to that callable,
not to its enclosing component (`SurveyForm/handleSubmit` owns its call to
`submitResponse`; the component does not). Resolved calls inside an
**undiscovered** callback (an anonymous deferred arrow) are recorded separately
as `uncertainCalls` for the enclosing callable: it may arrange for that callback
to run, but discovery cannot establish when or whether it runs. Nested callables
are visited through their lexical parent exactly once. Dynamic calls, computed
property access, constructors, framework conventions, and runtime observations
are outside v0. Absence of a call edge cannot establish that a runtime
interaction is impossible.

The input configuration and TypeScript diagnostics are returned as structured
discovery errors. On compilation errors no graph is returned, to avoid treating
partial analysis as a complete discovered implementation. Comparing this graph
to the model and reporting architectural drift belongs to issue #4.

## Statement coverage

Callable declarations are discovered wherever a statement may appear: directly
in a body or module, and inside `if`/`else`, `for`, `for-of`, `for-in`,
`while`, `do-while`, `switch` (per `case`/`default` clause), and
`try`/`catch`/`finally` blocks. A callable's lexical identity is the same in
all of these positions, and its body's direct calls belong to it.

Still outside the walk in v0: bodies that are not statement containers —
constructor, getter, and setter bodies (a callable declared there produces no
symbol), object-literal method properties (`{ onClick: () => ... }`, whose
initializer is reachable only through that container), and non-callable
initializers such as IIFE assignments (`const now = (() => ...)()`). A
callable declared in a method body or under a labeled statement's loop is
discovered; the label adds no segment.
