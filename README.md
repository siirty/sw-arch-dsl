# sw-arch-dsl

A version-controlled, agent-editable software architecture model that stays close to the code.

The goal is to describe architecturally meaningful parts of a codebase—external systems, modules, classes, functions, types, enums, dependencies, contracts, design rationale, and named behavioral flows—in a text format that lives with the implementation.

The model should support four uses:

1. **Specification** — express intended structure, responsibilities, boundaries, and major runtime paths.
2. **Conformance** — mechanically check that modeled symbols and relationships still correspond to the implementation.
3. **Review** — compare model revisions as a semantic graph diff, highlight changed nodes and interactions, and drill down to the underlying source changes.
4. **Verification** — turn contracts and behavioral flows into test obligations, and later use tests/runtime observations as evidence that the implementation matches the model.

This repository intentionally starts small. The first prototype is TypeScript-first and should validate the core hypothesis before adding multi-language support, runtime tracing, or advanced test generation.

See [docs/vision.md](docs/vision.md) and [examples/invitation-flow.sg](examples/invitation-flow.sg).

## Implemented foundation

- [v0 DSL grammar and semantics](docs/dsl-v0.md)
- [Language-neutral IR types](src/ir.ts) and deterministic `serializeModel`
- [Complete invitation IR](examples/invitation-flow.ir.json), including a branching flow

The `.sg` files currently document the proposed syntax. Parser and semantic
validation are tracked in issue #2.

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
