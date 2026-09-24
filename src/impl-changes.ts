import type {
  ArchitectureModel, Entity, EntityKind, ModelId,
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
  /** Versioned report shape; bump on any classification or field change. */
  readonly schema: typeof IMPLEMENTATION_CHANGE_REPORT_SCHEMA;
  /** Deterministic: sorted by entity id. */
  readonly changes: readonly ImplementationChange[];
  /** Flows whose steps reference entities with implementation changes. */
  readonly affectedFlows: readonly string[];
}

/**
 * Versioned report shape. Consumer status: the review JSON surface
 * (scripts/source.mjs + scripts/view.mjs) does not expose this report yet —
 * review mode has no base-revision discovery plumbing (it resolves the base
 * declaration via git blob search instead), and wiring the report in needs
 * plumbing beyond v0's scope. Not wired as of this module's v0.
 */
export const IMPLEMENTATION_CHANGE_REPORT_SCHEMA = "sw-arch.impl-changes/v0" as const;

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

/**
 * Symbols in `graph` matching a model mapping's path, lexical segments, and —
 * when the entity declares a kind — the discovered symbol's kind, so a
 * wrong-kind same-name declaration cannot be classified from. A directory
 * mapping (no symbol) resolves every discovered module in its tree.
 */
function resolve(
  mapping: NonNullable<Entity["source"]>, graph: ImplementationGraph, kind: EntityKind,
): ImplementationGraph["symbols"] | "ambiguous" {
  const matches = graph.symbols.filter(symbol =>
    isWithin(symbol.path, mapping.path) &&
    symbol.symbols.length === mapping.symbol.length &&
    symbol.symbols.every((segment, i) => segment === mapping.symbol[i]) &&
    symbol.kind === kind);
  if (matches.length === 1) return matches;
  // A directory module owns every discovered module in its tree (entity kind
  // "module" — the filter above already enforced it).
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
 * File contents are compared once per path pair (blob cache), so directory
 * mappings and shared files never reparse per entity.
 *
 * Comparison rule, per resolved SYMBOL's backing FILE (`symbol.location.file`),
 * never on the mapping path itself — a directory mapping's path names a
 * directory whose blob read yields null, so mapping-path comparison can never
 * classify "changed" (the HIGH review finding). Consistency rules:
 * - Single-symbol mappings (both revisions resolve ONE symbol): the mapped
 *   declaration's LINE SPAN decides when both spans fall inside readable
 *   blobs — an end at column 1 of the next line EXCLUDES that line, matching
 *   the review drill-down's linesOfRange in scripts/source.mjs, so a
 *   body-only edit to one symbol does not mark sibling entities on the same
 *   file changed. Unavailable spans or unreadable blobs fall back to the
 *   whole backing FILE at the same path (fileChanged below).
 * - Directory mappings (no symbol, entity kind "module") aggregate over every
 *   resolved module's backing FILE: changed when any backing file's content
 *   differs at the same path (fileChanged); unchanged otherwise.
 * - A backing FILE SET change (file moved, split, merged) pairs each base
 *   symbol with the head symbol of the same lexical segments and decides per
 *   SYMBOL (spans first, then whole file): identical content on every pair is
 *   "moved"; any differing pair is "changed"; a symbol with no head partner
 *   is "changed".
 * - A file unreadable on BOTH sides means "not known to have changed" and
 *   keeps "unchanged"/"moved"; readable on exactly ONE side is "changed"
 *   (fileChanged). Span comparison follows the same per-side rule.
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
  /**
   * Per-side file comparison. A file readable on exactly ONE side counts as
   * "changed" (its content cannot equal the missing side); a file unreadable
   * on BOTH sides yields null — "not known to have changed", which keeps
   * "unchanged"/"moved" instead of a false "changed". A single
   * null-vs-null-blind ternary cannot express this, so each leg decides.
   */
  const fileChanged = async (path: string): Promise<boolean | null> => {
    const baseText = await readBlob("base", path);
    const headText = await readBlob("head", path);
    if (baseText === null && headText === null) return null;
    if (baseText === null || headText === null) return true;
    return baseText !== headText;
  };
  /**
   * Whole lines covered by a resolved symbol's recorded location; null when
   * unavailable. An end at column 1 of the next line EXCLUDES that line,
   * matching linesOfRange in scripts/source.mjs.
   */
  const spanText = async (
    side: "base" | "head", path: string, symbol: ImplementationSymbol,
  ): Promise<string | null> => {
    const text = await readBlob(side, path);
    if (text === null) return null;
    const lines = text.split(/\r\n|\r|\n/);
    const { start, end } = symbol.location;
    if (start.line < 1 || end.line < start.line || end.line > lines.length) return null;
    const last = end.column === 1 && end.line > start.line ? end.line - 1 : end.line;
    return lines.slice(start.line - 1, last).join("\n");
  };

  const result: ImplementationChange[] = [];
  for (const entity of [...head.entities].sort((a, b) => order(a.id, b.id))) {
    if (!entity.source) continue;
    const headResolved = resolve(entity.source, headGraph, entity.kind);
    if (headResolved === "ambiguous") {
      result_push(result, { entityId: entity.id, kind: "ambiguous", path: entity.source.path });
      continue;
    }
    const baseEntity = baseById.get(entity.id);
    const baseMapping = baseEntity?.source;
    if (!baseEntity || !baseMapping) {
      // Result shape: every terminal row carries the entity's mapping path at
      // the revision where the entity exists (head here, base for removed).
      result_push(result, { entityId: entity.id,
        kind: headResolved.length > 0 ? "added" : "unresolved",
        path: entity.source.path });
      continue;
    }
    const baseResolved = baseGraph ? resolve(baseMapping, baseGraph, baseEntity.kind) : [];
    if (baseResolved === "ambiguous") {
      result_push(result, { entityId: entity.id, kind: "ambiguous", path: entity.source.path });
      continue;
    }
    if (headResolved.length === 0 || baseResolved.length === 0) {
      result_push(result, { entityId: entity.id, kind: "unresolved", path: entity.source.path });
      continue;
    }
    // Compare per resolved SYMBOL's backing file (symbol.location.file), not
    // per mapping path: a directory mapping's path names a directory, whose
    // blob read yields null, so mapping-path comparison can never classify
    // "changed" (the HIGH review finding).
    const headFileSet = new Set(headResolved.map(symbol => symbol.location.file));
    const baseFileSet = new Set(baseResolved.map(symbol => symbol.location.file));
    const sameFiles = headFileSet.size === baseFileSet.size &&
      [...baseFileSet].every(path => headFileSet.has(path));
    if (!sameFiles) {
      // The backing FILE SET changed between revisions (a file moved, split,
      // or merged). The file SETS differ, so per-path comparison is
      // meaningless; pair each base symbol with the head symbol carrying the
      // same lexical segments and decide per SYMBOL, not per file: prefer
      // the symbol's recorded LINE SPANS when both are readable in their own
      // blobs (a moved sibling must not mark this entity changed), then the
      // symbol's whole backing file, then "not known to have changed".
      // Every pair identical (or unreadable on both sides) is "moved"; any
      // differing pair is "changed".
      let changed = false;
      for (const baseSymbol of baseResolved) {
        const headSymbol = headResolved.find(candidate =>
          candidate.symbols.length === baseSymbol.symbols.length &&
          candidate.symbols.every((segment, i) => segment === baseSymbol.symbols[i]));
        if (!headSymbol) { changed = true; break; }
        const baseSpan = await spanText("base", baseSymbol.location.file, baseSymbol);
        const headSpan = await spanText("head", headSymbol.location.file, headSymbol);
        if (baseSpan === null || headSpan === null) {
          // A side readable on exactly one side of the pair is a change;
          // unreadable on both sides stays "not known to have changed".
          if (baseSpan !== null || headSpan !== null) { changed = true; break; }
          continue;
        }
        if (baseSpan !== headSpan) { changed = true; break; }
      }
      result_push(result, { entityId: entity.id,
        kind: changed ? "changed" : "moved", path: entity.source.path });
      continue;
    }
    // Same backing file set: "changed" when any touched file's content
    // differs at the same path, or is unreadable on exactly one side (any
    // resolved module's file changed — compare each file independently).
    // A SINGLE-symbol mapping prefers the recorded LINE SPANS: when both
    // spans are readable they decide entirely (equal spans stay "unchanged"
    // even when siblings in the same file changed); unreadable spans or blobs
    // fall back to the whole-file comparison below. A MULTI-symbol
    // (directory) mapping has no span pairing and decides from the files.
    const baseSymbol = baseResolved.length === 1 ? baseResolved[0] : undefined;
    const headSymbol = headResolved.length === 1 ? headResolved[0] : undefined;
    const baseSpan = baseSymbol ? await spanText("base", baseSymbol.location.file, baseSymbol) : null;
    const headSpan = headSymbol ? await spanText("head", headSymbol.location.file, headSymbol) : null;
    let changed: boolean | null = null;
    if (baseSymbol && headSymbol && baseSpan !== null && headSpan !== null) {
      changed = baseSpan !== headSpan;
    }
    if (changed === null) {
      // Spans unavailable on either side: whole-file comparison decides;
      // a file unreadable on both sides stays "not known to have changed".
      for (const path of baseFileSet) {
        if (await (fileChanged(path) ?? false)) { changed = true; break; }
      }
      changed ??= false;
    }
    result_push(result, { entityId: entity.id, kind: changed ? "changed" : "unchanged", path: entity.source.path });
  }

  for (const entity of base.entities) {
    if (!entity.source || headById.has(entity.id)) continue;
    const baseResolved = baseGraph ? resolve(entity.source, baseGraph, entity.kind) : [];
    result_push(result, baseResolved === "ambiguous" || baseResolved.length === 0
      ? { entityId: entity.id, kind: "ambiguous", path: entity.source.path }
      : { entityId: entity.id, kind: "removed", path: entity.source.path });
  }

  const changes = result_sort(result);
  const established = new Set(["changed", "added", "removed", "moved"]);
  const changedIds = new Set(changes
    .filter(change => established.has(change.kind))
    .map(change => change.entityId));
  const affectedFlows = [...new Set(head.flows
    .filter(flow => flow.steps.some(step => stepTargets(step).some(target => changedIds.has(target))))
    .map(flow => flow.id))].sort(order);
  return { schema: IMPLEMENTATION_CHANGE_REPORT_SCHEMA, changes, affectedFlows };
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