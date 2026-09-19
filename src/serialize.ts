import type { ArchitectureModel, FlowStep, Identified } from "./ir.js";

export interface SerializeOptions {
  /** Default true. False removes model locations and implementation ranges. */
  readonly includeLocations?: boolean;
}

function byId<T extends Identified>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function orderedSteps(steps: readonly FlowStep[]): FlowStep[] {
  return steps.map(step => {
    if (step.kind === "branch") return { ...step, steps: orderedSteps(step.steps) };
    if (step.kind === "choice") return { ...step, branches: step.branches.map(branch => ({
      ...branch, steps: orderedSteps(branch.steps),
    })) };
    return { ...step };
  });
}

/** Sort object keys without relying on insertion order or a host locale. */
function canonical(value: unknown, includeLocations: boolean): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return Array.from(value, item => canonical(item, includeLocations));
  if (typeof value !== "object" || value === null) {
    throw new TypeError("IR contains a value that cannot be represented as JSON");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("IR must contain plain JSON objects");
  }
  const record = value as Record<string, unknown>;
  const result: Record<string, unknown> = Object.create(null);
  for (const key of Object.keys(record).sort()) {
    if (!includeLocations && (key === "location" || key === "range")) continue;
    // Optional properties are represented by absence, not null.
    if (record[key] !== undefined) result[key] = canonical(record[key], includeLocations);
  }
  return result;
}

/**
 * Canonical JSON for a valid, resolved v0 IR. Does not resolve or validate models.
 * Sets sort by stable ID; signature boundaries and behavioral steps/alternatives retain order.
 * The input is never mutated. See docs/dsl-v0.md for the serialization contract.
 */
export function serializeModel(model: ArchitectureModel, options: SerializeOptions = {}): string {
  const ordered: ArchitectureModel = {
    ...model,
    entities: byId(model.entities).map(entity => ({
      ...entity,
      decisions: byId(entity.decisions),
      contracts: byId(entity.contracts),
    })),
    relationships: byId(model.relationships),
    ...(model.forbiddenRelationships ? { forbiddenRelationships: byId(model.forbiddenRelationships) } : {}),
    flows: byId(model.flows).map(flow => ({
      ...flow,
      actors: byId(flow.actors),
      steps: orderedSteps(flow.steps),
    })),
  };
  return JSON.stringify(canonical(ordered, options.includeLocations ?? true), null, 2) + "\n";
}
