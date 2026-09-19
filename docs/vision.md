# Vision

## Core idea

The committed model is an architectural specification, not generated documentation.

A codebase has two related graphs:

- a **declared graph** maintained by humans and agents that captures architecturally meaningful intent;
- a **discovered graph** extracted from source code using language-aware tooling.

The checker compares them. It must never imply that prose or arbitrary runtime behavior has been formally proven.

## Model concepts

### Entities

Initial entity kinds:

- external system
- module
- class
- interface
- function/method
- enum
- type

Later additions may include endpoints, queues, databases, events, and similar architectural concepts.

### Relationships

Initial relationship kinds:

- contains
- implements
- depends_on
- calls
- reads
- writes
- publishes
- subscribes
- uses
- returns

### Documentation and contracts

A node may define:

- purpose/responsibility
- source mapping
- inputs and outputs
- preconditions
- postconditions
- invariants
- failure modes
- side effects
- design rationale

The tool must distinguish mechanically checkable facts from test-verifiable behavior and documentation-only rationale.

### Behavioral flows

Named flows describe important sequential behavior and branches independently from static relationships.

A review UI can animate a selected flow through the graph and show which nodes changed.

## Review model

The main review path should use progressive disclosure:

1. semantic change summary
2. changed graph nodes and relationships
3. affected behavioral flows
4. contracts / verification evidence
5. source-level diff

The agent execution transcript is diagnostic data, not part of the normal review path.

## Conformance

Initial checks should include:

- declared symbols exist;
- symbol kinds and signatures match where supported;
- declared structural relationships are present;
- forbidden relationships are absent;
- declared source mappings resolve;
- new architecturally relevant implementation nodes can be reported as unmodeled.

Behavioral claims should be classified by verification mechanism, for example:

- static
- test
- property/runtime
- documentation-only

## Scope of the first prototype

The first end-to-end prototype targets TypeScript only and should include:

- DSL parser
- normalized intermediate representation
- TypeScript symbol discovery
- basic model/code conformance
- named flows
- graph visualization
- semantic model diff
- source drill-down

The main validation question is:

> Does maintaining this model make a non-trivial agent-generated change easier to understand and verify than reviewing the raw code diff alone?
