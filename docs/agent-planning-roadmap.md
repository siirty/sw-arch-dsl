# Agent-led planning roadmap

## Product loop

Swarch is the shared model used while a human plans a change with an agent. The
agent edits versioned `.sg` files; the human sees the proposed architecture and
behavior in the viewer and asks for revisions. Only after the plan is understood
does the agent implement it. Review then compares the resulting implementation
with the declared model, recording supported matches, violations, and unknowns.
The viewer need not become a graphical editor: text files remain the source of
truth. Behavioral correctness remains the responsibility of tests and human
review, not an inferred consequence of a diagram.

## Next milestones, in order

### 1. Planning contract and proposed-state semantics

Define how a planning change names its issue, baseline revision, changed stable
IDs, responsibilities, intended relationships, behavioral paths, applicable
documents, decisions and unresolved questions. A new node may have no source
mapping until implementation exists. Parsing/viewing a proposed model must not
interpret a missing implementation as a completed or failed conformance check.
Conformance is a separate, explicitly invoked post-implementation operation.

Acceptance: an agent can write a planning-only change, including unanswered
questions, and the viewer can identify which parts are proposed. Existing
checked models retain their meaning and stable IDs.

### 2. Visual planning feedback

Reload valid `.sg` edits in the viewer and show a semantic diff against the
chosen baseline, focusing changed nodes, relationships and flows. Keep the
selected node, graph position and flow state across reloads when their IDs
remain valid. Show parse errors with model locations while preserving the last
valid view. Add search, change/finding filters and zoom-to-fit (#35) when a
real model makes the navigation cost clear.

Acceptance: a human can review and revise an agent's model proposal before
application code changes, without losing their place during each edit.

### 3. Agent context and references

Export a deterministic, bounded context for a selected change: its relevant
nodes, relationships, flows, contracts, decisions, documentation references,
unresolved questions and stable IDs. Reference external documents by explicit
URI/path and optional anchor, keeping repository paths relative and validating
them where possible. Link mockups or UI previews to a node or flow; the first
version may use a static image or route rather than embedding a running app.

Acceptance: an implementation agent can consume this package without reading
the entire model, and each requirement can be traced back to its model ID.

### 4. Review the implemented change

Connect implementation-only change projection (#34) to review JSON and the
viewer. For each proposed ID, display mapped source, static evidence, failures,
unsupported checks and absent evidence. Keep model diff, implementation diff
and contract evidence separate; never treat a changed source span as proof of
architectural adherence. Attach actual test/runtime evidence to obligations
when #33 is implemented, tied to the reviewed revision.

Acceptance: an unmodeled implementation change or missing mapping is visible;
the report explains what discovery inspected and what it could not establish.

### 5. One real end-to-end trial

On a branch of an adopter app, choose a bounded open issue. Have an agent edit
only the architecture model first, then review and revise the visual proposal.
After implementation, run supported conformance and compare the output with
the initial proposal and the code diff. Record questions the DSL cannot express
and checks that remain unknown. Do not use a fixture-only result as validation
of this workflow.

Acceptance: the same IDs connect request, model proposal, code and findings;
the human can explain the intended and actual change from the viewer.

## Language expansion

Design the adapter boundary (#49) and source provenance alongside the trial:
one logical node may have multiple implementation locations across languages,
repositories or revisions. Define explicit framework/event/transport edges
(#32) before trying to infer a direct call through React, RPC, SQL triggers or
Flutter callbacks. Introduce only the structured boundary fields needed by the
trial first (#36). Then use PostgreSQL (#37) to test the UI-to-database path.
Rust (#50) and Dart (#51) follow the evidence and boundary contract. Failed or
missing adapters must make affected checks unavailable, never passing.

## Trial record

The first planning-only trial uses `siirty/travel-planner` issue #98. Its draft
model lives in that application's architecture directory so existing model IDs
and edges remain in context. The issue leaves ranking placement and some
permissions open; the trial must display these as questions rather than silently
asserting a decision. This is a planning demonstration, not an implementation of
the travel planner feature.
