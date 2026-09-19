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
