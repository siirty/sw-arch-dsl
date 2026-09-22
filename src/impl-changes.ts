import type {
  ArchitectureModel, Entity, ModelId,
} from "./ir.js";
import type { ImplementationGraph, ImplementationSymbol } from "./discovery.js";

export type ImplementationChangeKind =
  | "unchanged" | "changed" | "added" | "removed"
  | "moved" | "unresolved" | "ambiguous";

export interface ImplementationChange {
  readonly entityId: ModelId;
  readonly kind: ImplementationChangeKind;
  /** Repository-relative source path at the selected revision when resolved. */
  readonly path?: string;
}

export interface ImplementationChangeReport {
  /** Deterministic: sorted by entity id. */
  readonly changes: readonly ImplementationChange[];
  /** Flows whose steps reference entities with implementation changes. */
  readonly affectedFlows: readonly string[];
}

export interface ImplementationChangeOptions {
  /** Read a file's text at the base revision (null when absent). */
  readonly readBaseBlob: (path: string) => Promise<string | null>;
  /** Read a file's text at the head revision (null when absent). */
  readonly readHeadBlob: (path: string) => Promise<string | null>;
  /** Whitespace/comment-only line changes still count as changed when "count". */
  readonly whitespacePolicy?: "count" | "ignore";
}

const isWithin = (path: string, parent: string): boolean =>
  path === parent || path.startsWith(parent + "/");
const order = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

/** Symbols in `graph` matching a model mapping's path and lexical segments. */
function resolve(
  mapping: NonNullable<Entity["source"]>, graph: ImplementationGraph,
): ImplementationGraph["symbols"] | "ambiguous" {
  const matches = graph.symbols.filter(symbol =>
    isWithin(symbol.path, mapping.path) &&
    symbol.symbols.length === mapping.symbol.length &&
    symbol.symbols.every((segment, i) => segment === mapping.symbol[i]));
  if (matches.length === 1) return matches;
  // A directory module owns every discovered module in its tree.
  if (matches.length > 1 && mapping.symbol.length === 0) {
    const modules = matches.filter(symbol => symbol.kind === "module");
    if (modules.length >= 1) return modules;
  }
  return matches.length > 1 ? "ambiguous" : [];
}

/**
 * Compare mapped implementation symbols across base and head, independently of
 * declared model changes. "Implementation changed" means only that the mapped
 * source changed — not that the architecture changed. Whitespace policy is
 * documented: line-based comparison counts whitespace/comment-only edits as
 * changed; "ignore" is not implemented in v0 and is validated as "count".
 * File contents are compared once per source-path pair, so directory mappings
 * and shared files never reparse per entity.
 *
 * When both revisions resolve the mapping to exactly one symbol with a recorded
 * location and both blobs are readable, classification compares that mapped
 * declaration's line span instead of the whole file, so a body-only edit to one
 * symbol does not mark sibling entities on the same file implementation-changed.
 * Missing locations or unreadable blobs fall back to whole-file comparison.
 */
export async function projectImplementationChanges(
  base: ArchitectureModel, head: ArchitectureModel,
  baseGraph: ImplementationGraph | undefined,
  headGraph: ImplementationGraph,
  options: ImplementationChangeOptions,
): Promise<ImplementationChangeReport> {
  if (options.whitespacePolicy === "ignore") {
    throw new Error("impl-changes: whitespacePolicy ignore is not supported in v0.");
  }
  const headById = new Map<ModelId, Entity>(head.entities.map(entity => [entity.id, entity]));
  const baseById = new Map<ModelId, Entity>(base.entities.map(entity => [entity.id, entity]));

  const blobCache = new Map<string, Promise<string | null>>();
  const readBlob = (side: "base" | "head", path: string): Promise<string | null> => {
    const key = `${side}\u0000${path}`;
    const cached = blobCache.get(key);
    if (cached) return cached;
    const pending = side === "base" ? options.readBaseBlob(path) : options.readHeadBlob(path);
    blobCache.set(key, pending);
    return pending;
  };
  const changedPairs = new Map<string, Promise<boolean>>();
  const pathChanged = (basePath: string, headPath: string): Promise<boolean> => {
    const pairKey = `${basePath}\u0000${headPath}`;
    const cached = changedPairs.get(pairKey);
    if (cached) return cached;
    const pending = (async () =>
      (await readBlob("base", basePath)) !== (await readBlob("head", headPath)))();
    changedPairs.set(pairKey, pending);
    return pending;
  };
  /** Whole lines covered by a resolved symbol's recorded location; null when unavailable. */
  const spanText = async (
    side: "base" | "head", path: string, symbol: ImplementationSymbol,
  ): Promise<string | null> => {
    const text = await readBlob(side, path);
    if (text === null) return null;
    const lines = text.split(/\r\n|\r|\n/);
    const { start, end } = symbol.location;
    if (start.line < 1 || end.line < start.line || end.line > lines.length) return null;
    return lines.slice(start.line - 1, end.line).join("\n");
  };

  const result: ImplementationChange[] = [];
  for (const entity of [...head.entities].sort((a, b) => order(a.id, b.id))) {
    if (!entity.source) continue;
    const headResolved = resolve(entity.source, headGraph);
    if (headResolved === "ambiguous") {
      result_push(result, { entityId: entity.id, kind: "ambiguous", path: entity.source.path });
      continue;
    }
    const baseEntity = baseById.get(entity.id);
    const baseMapping = baseEntity?.source;
    if (!baseEntity || !baseMapping) {
      result_push(result, { entityId: entity.id, kind: headResolved.length > 0 ? "added" : "unresolved",
        ...(headResolved.length > 0 ? { path: entity.source.path } : {}) });
      continue;
    }
    const baseResolved = baseGraph ? resolve(baseMapping, baseGraph) : [];
    if (baseResolved === "ambiguous") {
      result_push(result, { entityId: entity.id, kind: "ambiguous", path: entity.source.path });
      continue;
    }
    if (headResolved.length === 0 || baseResolved.length === 0) {
      result_push(result, { entityId: entity.id, kind: "unresolved", path: entity.source.path });
      continue;
    }
    const baseSymbol = baseResolved.length === 1 ? baseResolved[0] : undefined;
    const headSymbol = headResolved.length === 1 ? headResolved[0] : undefined;
    if (baseMapping.path !== entity.source.path) {
      // The mapping moved. With single-symbol spans on both sides the body
      // decides: an identical body is "moved with unchanged body", a different
      // body is "changed". Without spans the path change alone is "moved".
      const baseSpan = baseSymbol ? await spanText("base", baseMapping.path, baseSymbol) : null;
      const headSpan = headSymbol ? await spanText("head", entity.source.path, headSymbol) : null;
      const changed = baseSpan !== null && headSpan !== null && baseSpan !== headSpan;
      result_push(result, { entityId: entity.id, kind: changed ? "changed" : "moved",
        path: entity.source.path });
      continue;
    }
    const baseSpan = baseSymbol ? await spanText("base", baseMapping.path, baseSymbol) : null;
    const headSpan = headSymbol ? await spanText("head", entity.source.path, headSymbol) : null;
    const changed = baseSpan !== null && headSpan !== null
      ? baseSpan !== headSpan
      : await pathChanged(entity.source.path, entity.source.path);
    result_push(result, { entityId: entity.id, kind: changed ? "changed" : "unchanged",
      path: entity.source.path });
  }
  for (const entity of base.entities) {
    if (!entity.source || headById.has(entity.id)) continue;
    result_push(result, { entityId: entity.id, kind: "removed", path: entity.source.path });
  }

  const changes = result_sort(result);
  const changedIds = new Set(changes
    .filter(change => change.kind !== "unchanged" && change.kind !== "removed")
    .map(change => change.entityId));
  const affectedFlows = [...new Set(head.flows
    .filter(flow => flow.steps.some(step => stepTargets(step).some(target => changedIds.has(target))))
    .map(flow => flow.id))].sort(order);
  return { changes, affectedFlows };
}

function result_push(list: ImplementationChange[], change: ImplementationChange): void {
  list.push(change);
}

function result_sort(list: ImplementationChange[]): ImplementationChange[] {
  return [...list].sort((a, b) => order(a.entityId, b.entityId));
}

function stepTargets(step: ArchitectureModel["flows"][number]["steps"][number]): readonly ModelId[] {
  if (step.kind === "visit") {
    return step.target.kind === "entity" ? [step.target.entity] : [];
  }
  if (step.kind === "interaction") {
    return [
      ...(step.from.kind === "entity" ? [step.from.entity] : []),
      ...(step.to.kind === "entity" ? [step.to.entity] : []),
    ];
  }
  return [];
}