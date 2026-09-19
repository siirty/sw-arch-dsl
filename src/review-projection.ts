import type { ArchitectureModel, ModelId } from "./ir.js";
import type { ChangeKind, SemanticDiff } from "./diff.js";

export interface ReviewMarks {
  /** Changes directly to nodes present on the selected revision. */
  readonly nodes: ReadonlyMap<ModelId, ChangeKind>;
  /** Nodes touched by changed relationships, including prohibitions. */
  readonly related: ReadonlySet<ModelId>;
  /** Distinct affected descendants hidden under an ancestor in the hierarchy. */
  readonly descendants: ReadonlyMap<ModelId, number>;
  readonly relationships: ReadonlyMap<ModelId, ChangeKind>;
}

/** Project stable-ID changes onto one revision; removed items live on the base side. */
export function projectReview(model: ArchitectureModel, diff: SemanticDiff, side: "base" | "head"): ReviewMarks {
  const exists = new Set(model.entities.map(entity => entity.id));
  const relevant = (change: ChangeKind): boolean => side === "base" ? change !== "added" : change !== "removed";
  const nodes = new Map<ModelId, ChangeKind>();
  for (const change of diff.entities) if (relevant(change.change) && exists.has(change.id)) nodes.set(change.id, change.change);
  for (const move of diff.containmentMoves) if (exists.has(move.entityId)) nodes.set(move.entityId, "modified");

  const relationships = new Map<ModelId, ChangeKind>();
  const related = new Set<ModelId>();
  for (const change of [...diff.relationships, ...diff.forbiddenRelationships]) {
    if (!relevant(change.change)) continue;
    relationships.set(change.id, change.change);
    const edge = side === "base" ? change.before : change.after;
    if (edge) {
      if (exists.has(edge.from)) related.add(edge.from);
      if (exists.has(edge.to)) related.add(edge.to);
    }
  }
  const parents = new Map(model.relationships.filter(edge => edge.kind === "contains").map(edge => [edge.to, edge.from]));
  const descendants = new Map<ModelId, number>();
  for (const id of new Set([...nodes.keys(), ...related])) {
    let parent = parents.get(id);
    while (parent) {
      descendants.set(parent, (descendants.get(parent) ?? 0) + 1);
      parent = parents.get(parent);
    }
  }
  return { nodes, related, descendants, relationships };
}
