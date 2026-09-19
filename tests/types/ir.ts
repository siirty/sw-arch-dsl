import type {
  ArchitectureModel, Contract, EntityKind, RelationshipKind, TypeReference, Verification,
} from "../../src/index.js";

// Exhaustive maps make changes to the vocabulary visible during typechecking.
const entities: Record<EntityKind, true> = {
  external: true, module: true, class: true, interface: true,
  function: true, method: true, enum: true, type: true,
};
const relationships: Record<RelationshipKind, true> = {
  contains: true, implements: true, depends_on: true, calls: true,
  reads: true, writes: true, uses: true, returns: true,
};
const references: TypeReference[] = [
  { kind: "entity", entity: "a-type" },
  { kind: "builtin", name: "string" },
];
const mechanisms: Verification[] = [
  { kind: "documentation" },
  { kind: "static", language: "checks/v0", expression: "a_predicate" },
  { kind: "test", language: "checks/v0", expression: "a_predicate" },
  { kind: "runtime", language: "checks/v0", expression: "a_predicate" },
];

// @ts-expect-error A prose-only contract cannot claim a machine verification mechanism.
const missingCheck: Verification = { kind: "static" };
// @ts-expect-error Documentation must not carry an executable expression.
const proseWithCheck: Verification = { kind: "documentation", language: "x", expression: "y" };
// @ts-expect-error Verification results belong to an evidence model, not a declaration.
const proved: Contract = { id: "c", kind: "invariant", statement: "x", verification: { kind: "documentation" }, verified: true };
// @ts-expect-error Unknown schema versions are not a v0 IR.
const unknownVersion: ArchitectureModel = { schemaVersion: "1", entities: [], relationships: [], flows: [] };

void [entities, relationships, references, mechanisms, missingCheck, proseWithCheck, proved, unknownVersion];
