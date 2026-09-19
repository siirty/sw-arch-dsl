# Semantic model diff v0

`diffModels(base, head)` compares two valid, resolved `ArchitectureModel` values.
The caller must parse each revision independently; an invalid revision has no
semantic diff. Both values must have the same IR schema version. The function
does not mutate either input.

Elements are matched by their model-wide `@id`, never name, source path, file,
or text position. Changing an ID is an explicit removal and addition, even if
the new element looks similar. Same-ID renames and moves are modifications.
For each element, the result supplies its ID, `change` (`added`, `removed`, or
`modified`), coordinate-free `before` and/or `after` snapshots, and `fields`
for modifications. Collections are sorted by ID. No item is returned when its
semantic fields are equal. Implementation `source.range` and model `location`
are excluded; source paths and symbol segments remain significant.

The result has these collections:

| Collection | How changes are reported |
| --- | --- |
| `entities` | Name, kind, source mapping, ordered input/output shape, documentation, decisions, contracts |
| `relationships` | Declared edges, including generated `contains` edges, independently of nodes |
| `forbiddenRelationships` | Prohibited edges independently of positive edges |
| `flows` | Name, documentation, actors, and authored step tree/order; modifications to steps include sorted `affectedStepIds` |
| `containmentMoves` | Same-ID entity's parent changes, including moves to or from a root |

Signature shape includes field IDs, names, types, and order. Field prose is
classified under `documentation`, independent of signature shape. Decision
changes are classified under `decisions`, while contracts have their own field.
Flow step order and choice alternative order are meaningful. `affectedStepIds`
includes nested items whose content, immediate child order, container, or index
changed. Flow-local actor documentation is classified as documentation.

`documentationOnly` is true only for a modification whose fields are all prose:
entity documentation and decisions; edge documentation; flow/actor
documentation. Added and removed elements are always structural changes.
Changing a flow branch condition is a step change, not a documentation-only
change: it changes the declared path conditions.

## Git command

Build the package, then compare two committed versions of `.sg` files:

```sh
npm run build
node scripts/swarch.mjs diff --project . --model architecture --base main --head HEAD
```

`--project` must be the Git repository root. `--model` is a file or directory
inside it and defaults to `architecture`. Both revisions are resolved to commit
SHAs before loading tracked `.sg` files from each tree, so the working tree is
never used. The command emits JSON `{ base, head, diff }` and returns 0 even when
changes are present. A bad ref, path, or invalid model produces JSON
`{ error: "diff.input", message, diagnostics }` and exit code 2. Parser
diagnostics also carry the affected commit SHA in `revision`. A revision with
no `.sg` files is a valid empty model, allowing whole-model additions/removals.

The diff is machine-readable review data for #10. It says what the *declared*
architecture changed; it does not check implementation conformance or provide
code-level diffs.
