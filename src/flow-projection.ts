import type { ArchitectureModel, Branch, Flow, FlowStep, FlowTarget, ModelId } from "./ir.js";

export type FlowSelection = Readonly<Record<ModelId, string | boolean>>;

export type PlaybackStep =
  | { readonly kind: "visit"; readonly id: ModelId; readonly target: FlowTarget; readonly label: string }
  | { readonly kind: "interaction"; readonly id: ModelId; readonly from: FlowTarget; readonly to: FlowTarget; readonly label: string }
  | { readonly kind: "outcome"; readonly id: ModelId; readonly label: string }
  | { readonly kind: "decision"; readonly id: ModelId; readonly label: string; readonly selected: string };

export interface BranchOption {
  readonly id: ModelId;
  readonly name: string;
  readonly condition?: string;
  readonly otherwise?: true;
}

export interface BranchControl {
  readonly id: ModelId;
  readonly kind: "choice" | "optional";
  readonly options: readonly BranchOption[];
  readonly selected: ModelId | null;
}

export interface FlowPlayback {
  readonly flow: Flow;
  readonly steps: readonly PlaybackStep[];
  /** Decisions in the reached path, including those whose branch is skipped. */
  readonly controls: readonly BranchControl[];
  readonly participants: ReadonlySet<ModelId>;
  readonly interactions: readonly Extract<PlaybackStep, { kind: "interaction" }>[];
}

function targetId(target: FlowTarget): ModelId {
  return target.kind === "entity" ? target.entity : target.actor;
}

function option(branch: Branch): BranchOption {
  return { id: branch.id, name: branch.name,
    ...(branch.condition === undefined ? {} : { condition: branch.condition }),
    ...(branch.otherwise ? { otherwise: true as const } : {}) };
}

/**
 * A declared scenario path. Prose conditions are never evaluated: choices use
 * explicit branch IDs (the first authored branch is the initial preview) and
 * optional branches are skipped until selected. No runtime claims are made.
 */
export function projectFlow(model: ArchitectureModel, flowId: ModelId, selections: FlowSelection = {}): FlowPlayback {
  const flow = model.flows.find(item => item.id === flowId);
  if (!flow) throw new RangeError(`Unknown flow: ${flowId}`);
  const steps: PlaybackStep[] = [];
  const controls: BranchControl[] = [];
  const participants = new Set<ModelId>();
  const interactions: Extract<PlaybackStep, { kind: "interaction" }>[] = [];

  function append(items: readonly FlowStep[]): boolean {
    for (const item of items) {
      if (item.kind === "visit") {
        const step: PlaybackStep = { kind: "visit", id: item.id, target: item.target, label: `Visit ${targetId(item.target)}` };
        steps.push(step);
        participants.add(targetId(item.target));
      } else if (item.kind === "interaction") {
        const step: Extract<PlaybackStep, { kind: "interaction" }> = {
          kind: "interaction", id: item.id, from: item.from, to: item.to, label: item.label,
        };
        steps.push(step); interactions.push(step);
        participants.add(targetId(item.from)); participants.add(targetId(item.to));
      } else if (item.kind === "outcome") {
        steps.push({ kind: "outcome", id: item.id, label: item.name });
        return true;
      } else if (item.kind === "branch") {
        const selected = selections[item.id] ?? false;
        if (typeof selected !== "boolean") throw new RangeError(`Optional branch ${item.id} requires a boolean selection`);
        controls.push({ id: item.id, kind: "optional", options: [option(item)], selected: selected ? item.id : null });
        steps.push({ kind: "decision", id: item.id, label: item.name, selected: selected ? item.name : "Skip" });
        if (selected && append(item.steps)) return true;
      } else {
        const branchId = selections[item.id] ?? item.branches[0]?.id;
        const branch = item.branches.find(candidate => candidate.id === branchId);
        if (!branch) throw new RangeError(`Invalid selection for choice ${item.id}: ${String(branchId)}`);
        controls.push({ id: item.id, kind: "choice", options: item.branches.map(option), selected: branch.id });
        steps.push({ kind: "decision", id: item.id, label: "Choice", selected: branch.name });
        if (append(branch.steps)) return true;
      }
    }
    return false;
  }

  append(flow.steps);
  return { flow, steps, controls, participants, interactions };
}
