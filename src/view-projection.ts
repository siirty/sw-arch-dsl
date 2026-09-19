import type { ArchitectureModel, Entity, ModelId, Relationship } from "./ir.js";

export interface VisibleNode {
  readonly entity: Entity;
  readonly depth: number;
  readonly parent?: ModelId;
  readonly childCount: number;
  readonly hiddenInternalCount: number;
}

export interface VisibleEdge {
  readonly from: ModelId;
  readonly to: ModelId;
  readonly kinds: readonly Relationship["kind"][];
  readonly relationships: readonly Relationship[];
}

export interface GraphProjection {
  readonly nodes: readonly VisibleNode[];
  readonly edges: readonly VisibleEdge[];
  readonly ancestors: ReadonlyMap<ModelId, readonly ModelId[]>;
}

/** Containment is the sole hierarchy source. The parser supplies a validated IR. */
export function projectGraph(model: ArchitectureModel, expanded: ReadonlySet<ModelId>): GraphProjection {
  const entities = new Map(model.entities.map(entity => [entity.id, entity]));
  const parent = new Map<ModelId, ModelId>();
  const children = new Map<ModelId, ModelId[]>();
  for (const relation of model.relationships) {
    if (relation.kind !== "contains") continue;
    parent.set(relation.to, relation.from);
    const siblings = children.get(relation.from) ?? [];
    siblings.push(relation.to);
    children.set(relation.from, siblings);
  }
  const compare = (a: ModelId, b: ModelId): number => {
    const aName = entities.get(a)?.name ?? a;
    const bName = entities.get(b)?.name ?? b;
    return aName < bName ? -1 : aName > bName ? 1 : a < b ? -1 : a > b ? 1 : 0;
  };
  for (const siblings of children.values()) siblings.sort(compare);

  const ancestors = new Map<ModelId, readonly ModelId[]>();
  function lineage(id: ModelId): readonly ModelId[] {
    const cached = ancestors.get(id);
    if (cached) return cached;
    const owner = parent.get(id);
    const chain = owner ? [...lineage(owner), id] : [id];
    ancestors.set(id, chain);
    return chain;
  }

  const nodes: VisibleNode[] = [];
  const visible = new Set<ModelId>();
  function visit(id: ModelId, depth: number): void {
    const entity = entities.get(id);
    if (!entity) return;
    visible.add(id);
    const kids = children.get(id) ?? [];
    nodes.push({ entity, depth, ...(parent.has(id) ? { parent: parent.get(id)! } : {}),
      childCount: kids.length, hiddenInternalCount: 0 });
    if (expanded.has(id)) for (const child of kids) visit(child, depth + 1);
  }
  const roots = model.entities.filter(entity => !parent.has(entity.id)).map(entity => entity.id).sort(compare);
  for (const root of roots) visit(root, 0);
  for (const entity of model.entities) lineage(entity.id);
  const representative = (id: ModelId): ModelId | undefined => {
    const chain = lineage(id);
    for (let i = chain.length - 1; i >= 0; i--) {
      const candidate = chain[i];
      if (candidate && visible.has(candidate)) return candidate;
    }
    return undefined;
  };
  const groups = new Map<string, { from: ModelId; to: ModelId; relationships: Relationship[] }>();
  const internal = new Map<ModelId, number>();
  for (const relation of model.relationships) {
    if (relation.kind === "contains") continue;
    const from = representative(relation.from);
    const to = representative(relation.to);
    if (!from || !to) continue;
    if (from === to) {
      if (from !== relation.from || to !== relation.to) internal.set(from, (internal.get(from) ?? 0) + 1);
      continue;
    }
    const key = JSON.stringify([from, to]);
    let group = groups.get(key);
    if (!group) {
      group = { from, to, relationships: [] };
      groups.set(key, group);
    }
    group.relationships.push(relation);
  }
  return {
    nodes: nodes.map(node => ({ ...node, hiddenInternalCount: internal.get(node.entity.id) ?? 0 })),
    edges: [...groups.values()].map(group => ({ ...group,
      kinds: [...new Set(group.relationships.map(relation => relation.kind))].sort(),
      relationships: group.relationships.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    })).sort((a, b) => {
      const keyA = JSON.stringify([a.from, a.to]);
      const keyB = JSON.stringify([b.from, b.to]);
      return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
    }),
    ancestors,
  };
}
