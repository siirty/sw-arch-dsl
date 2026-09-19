import type {
  ArchitectureModel, Entity, Flow, FlowStep, ForbiddenRelationship, ModelId, Relationship,
} from "./ir.js";
import { serializeModel } from "./serialize.js";

export type ChangeKind = "added" | "removed" | "modified";
export type EntityField = "name" | "kind" | "source" | "inputs" | "outputs" | "documentation" | "decisions" | "contracts";
export type RelationshipField = "kind" | "from" | "to" | "documentation";
export type FlowField = "name" | "documentation" | "actors" | "steps";

export interface Change<T, F extends string> {
  readonly id: ModelId;
  readonly change: ChangeKind;
  readonly before?: T;
  readonly after?: T;
  /** Present for modifications, in the field order defined by this API. */
  readonly fields?: readonly F[];
  readonly documentationOnly: boolean;
}

export interface FlowChange extends Change<Flow, FlowField> {
  /** Changed, reordered, added, or removed flow items, including nested branches. */
  readonly affectedStepIds?: readonly ModelId[];
}

export interface ContainmentMove {
  readonly entityId: ModelId;
  readonly fromParent?: ModelId;
  readonly toParent?: ModelId;
}

/** JSON-compatible, deterministic review data. All before/after values omit model locations and implementation ranges. */
export interface SemanticDiff {
  readonly schemaVersion: ArchitectureModel["schemaVersion"];
  readonly entities: readonly Change<Entity, EntityField>[];
  readonly relationships: readonly Change<Relationship, RelationshipField>[];
  readonly forbiddenRelationships: readonly Change<ForbiddenRelationship, RelationshipField>[];
  readonly flows: readonly FlowChange[];
  readonly containmentMoves: readonly ContainmentMove[];
}

const equal = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const compareId = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const sorted = <T extends { id: string }>(items: readonly T[]): T[] => [...items].sort((a, b) => compareId(a.id, b.id));

/** Compare ordered signature shape independently of its prose. */
function signature(fields: Entity["inputs"] | Entity["outputs"]): unknown {
  return fields.map(({ id, name, type }) => ({ id, name, type }));
}

function entityFields(before: Entity, after: Entity): EntityField[] {
  const fields: EntityField[] = [];
  if (before.name !== after.name) fields.push("name");
  if (before.kind !== after.kind) fields.push("kind");
  if (!equal(before.source, after.source)) fields.push("source");
  if (!equal(signature(before.inputs), signature(after.inputs))) fields.push("inputs");
  if (!equal(signature(before.outputs), signature(after.outputs))) fields.push("outputs");
  const prose = (entity: Entity): unknown => [entity.documentation,
    sorted(entity.inputs).map(input => [input.id, input.documentation]),
    sorted(entity.outputs).map(output => [output.id, output.documentation])];
  if (!equal(prose(before), prose(after))) fields.push("documentation");
  if (!equal(sorted(before.decisions), sorted(after.decisions))) fields.push("decisions");
  if (!equal(sorted(before.contracts), sorted(after.contracts))) fields.push("contracts");
  return fields;
}

function relationshipFields(before: Relationship | ForbiddenRelationship, after: Relationship | ForbiddenRelationship): RelationshipField[] {
  const fields: RelationshipField[] = [];
  if (before.kind !== after.kind) fields.push("kind");
  if (before.from !== after.from) fields.push("from");
  if (before.to !== after.to) fields.push("to");
  if (before.documentation !== after.documentation) fields.push("documentation");
  return fields;
}

interface StepPosition { readonly step: FlowStep; readonly container: string; readonly index: number }
function indexSteps(flow: Flow): Map<ModelId, StepPosition> {
  const result = new Map<ModelId, StepPosition>();
  function visit(steps: readonly FlowStep[], container: string): void {
    steps.forEach((step, index) => {
      result.set(step.id, { step, container, index });
      if (step.kind === "branch") visit(step.steps, step.id);
      if (step.kind === "choice") step.branches.forEach((branch, branchIndex) => {
        result.set(branch.id, { step: branch, container: step.id, index: branchIndex });
        visit(branch.steps, branch.id);
      });
    });
  }
  visit(flow.steps, flow.id);
  return result;
}

/** A parent is affected when its own content or immediate child order changes. */
function stepContent(step: FlowStep): unknown {
  if (step.kind === "branch") return { ...step, steps: step.steps.map(child => child.id) };
  if (step.kind === "choice") return { ...step, branches: step.branches.map(branch => branch.id) };
  return step;
}

function affectedSteps(before: Flow, after: Flow): ModelId[] {
  const left = indexSteps(before), right = indexSteps(after);
  return [...new Set([...left.keys(), ...right.keys()])].sort(compareId).filter(id => {
    const a = left.get(id), b = right.get(id);
    return !a || !b || a.container !== b.container || a.index !== b.index || !equal(stepContent(a.step), stepContent(b.step));
  });
}

function flowFields(before: Flow, after: Flow): FlowField[] {
  const fields: FlowField[] = [];
  if (before.name !== after.name) fields.push("name");
  if (before.documentation !== after.documentation ||
      !equal(sorted(before.actors).map(({ id, documentation }) => ({ id, documentation })),
        sorted(after.actors).map(({ id, documentation }) => ({ id, documentation })))) fields.push("documentation");
  if (!equal(sorted(before.actors).map(({ id, name }) => ({ id, name })),
    sorted(after.actors).map(({ id, name }) => ({ id, name })))) fields.push("actors");
  if (!equal(before.steps, after.steps)) fields.push("steps");
  return fields;
}

function changes<T extends { id: ModelId }, F extends string>(
  before: readonly T[], after: readonly T[], fieldsOf: (a: T, b: T) => F[], prose: ReadonlySet<F>,
): Change<T, F>[] {
  const left = new Map(before.map(item => [item.id, item]));
  const right = new Map(after.map(item => [item.id, item]));
  return [...new Set([...left.keys(), ...right.keys()])].sort(compareId).flatMap((id): Change<T, F>[] => {
    const a = left.get(id), b = right.get(id);
    if (!a) return [{ id, change: "added" as const, after: b!, documentationOnly: false }];
    if (!b) return [{ id, change: "removed" as const, before: a, documentationOnly: false }];
    const fields = fieldsOf(a, b);
    return fields.length ? [{ id, change: "modified" as const, before: a, after: b,
      fields, documentationOnly: fields.every(field => prose.has(field)) }] : [];
  });
}

function parents(model: ArchitectureModel): Map<ModelId, ModelId> {
  return new Map(model.relationships.filter(edge => edge.kind === "contains").map(edge => [edge.to, edge.from]));
}

/**
 * Compare valid, resolved v0 IR by stable model ID. Parsing and validation are caller preconditions.
 * Reordering set-like declarations and moving text between files has no effect.
 */
export function diffModels(base: ArchitectureModel, head: ArchitectureModel): SemanticDiff {
  if (base.schemaVersion !== head.schemaVersion) throw new Error("Cannot diff models with different IR schema versions.");
  const before = JSON.parse(serializeModel(base, { includeLocations: false })) as ArchitectureModel;
  const after = JSON.parse(serializeModel(head, { includeLocations: false })) as ArchitectureModel;
  const entities = changes(before.entities, after.entities, entityFields, new Set<EntityField>(["documentation", "decisions"]));
  const relationships = changes(before.relationships, after.relationships, relationshipFields, new Set<RelationshipField>(["documentation"]));
  const forbiddenRelationships = changes(before.forbiddenRelationships ?? [], after.forbiddenRelationships ?? [], relationshipFields, new Set<RelationshipField>(["documentation"]));
  const flows = changes(before.flows, after.flows, flowFields, new Set<FlowField>(["documentation"])).map(change => ({
    ...change, ...(change.change === "modified" && change.fields?.includes("steps")
      ? { affectedStepIds: affectedSteps(change.before!, change.after!) } : {}),
  }));
  const oldParents = parents(before), newParents = parents(after);
  const oldEntityIds = new Set(before.entities.map(entity => entity.id));
  const containmentMoves = sorted(after.entities).flatMap(entity => {
    if (!oldEntityIds.has(entity.id)) return [];
    const fromParent = oldParents.get(entity.id), toParent = newParents.get(entity.id);
    return fromParent === toParent ? [] : [{ entityId: entity.id,
      ...(fromParent === undefined ? {} : { fromParent }),
      ...(toParent === undefined ? {} : { toParent }) }];
  });
  return { schemaVersion: base.schemaVersion, entities, relationships, forbiddenRelationships, flows, containmentMoves };
}
