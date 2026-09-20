/** Versioned, language-neutral model. See docs/dsl-v0.md for invariants. */
export const IR_VERSION = "0" as const;

/** Opaque, model-wide identity; never recompute it from a name or source path. */
export type ModelId = string;

/** One-based lines/columns; zero-based UTF-16 offsets. End is exclusive. */
export interface Position {
  readonly line: number;
  readonly column: number;
  readonly offset: number;
}

export interface SourceRange {
  readonly start: Position;
  readonly end: Position;
}

/** Location in the MODEL document, independent of the implementation mapping. */
export interface ModelLocation extends SourceRange {
  readonly file: string;
}

export interface Identified {
  readonly id: ModelId;
  readonly location?: ModelLocation;
}

/** Fully expanded mapping; symbol segments are interpreted by a language adapter. */
export interface SourceMapping {
  readonly path: string;
  readonly symbol: readonly string[];
  /** Optional implementation range, supplied by discovery rather than the parser. */
  readonly range?: SourceRange;
}

export type EntityKind =
  | "external" | "module" | "class" | "interface"
  | "function" | "method" | "enum" | "type";

export type RelationshipKind =
  | "contains" | "implements" | "depends_on" | "calls"
  | "reads" | "writes" | "uses" | "returns";

export type TypeReference =
  | { readonly kind: "entity"; readonly entity: ModelId }
  | { readonly kind: "builtin"; readonly name: BuiltinType };

export type BuiltinType = "boolean" | "string" | "integer" | "number" | "bytes" | "void" | "unknown";

export interface Input extends Identified {
  readonly name: string;
  readonly type: TypeReference;
  readonly documentation?: string;
}

export interface Output extends Identified {
  readonly name?: string;
  readonly type: TypeReference;
  readonly documentation?: string;
}

/** Rationale is always prose and conveys no verification result. */
export interface Decision extends Identified {
  readonly title: string;
  readonly because: string;
}

/** A requested verification mechanism, never evidence that a check has passed. */
export type Verification =
  | { readonly kind: "documentation" }
  | {
      readonly kind: "static" | "test" | "runtime";
      readonly language: string;
      readonly expression: string;
    };

export interface Contract extends Identified {
  readonly kind: "precondition" | "postcondition" | "invariant" | "side_effect" | "forbidden_effect" | "failure";
  readonly statement: string;
  readonly verification: Verification;
}

/** Static declarations are claims to check against code, not discovered facts. */
export interface Entity extends Identified {
  readonly kind: EntityKind;
  readonly name: string;
  readonly documentation?: string;
  readonly source?: SourceMapping;
  readonly inputs: readonly Input[];
  readonly outputs: readonly Output[];
  readonly decisions: readonly Decision[];
  readonly contracts: readonly Contract[];
}

/** The contains edges are the only source of truth for entity hierarchy. */
export interface Relationship extends Identified {
  readonly kind: RelationshipKind;
  readonly from: ModelId;
  readonly to: ModelId;
  readonly documentation?: string;
}

/** A prohibition, kept separate from asserted graph edges. */
export interface ForbiddenRelationship extends Identified {
  readonly kind: Exclude<RelationshipKind, "contains">;
  readonly from: ModelId;
  readonly to: ModelId;
  readonly documentation?: string;
}

export interface Actor extends Identified {
  readonly name: string;
  readonly documentation?: string;
}

export type FlowTarget =
  | { readonly kind: "entity"; readonly entity: ModelId }
  | { readonly kind: "actor"; readonly actor: ModelId };

export interface Visit extends Identified {
  readonly kind: "visit";
  readonly target: FlowTarget;
}

/** A scenario transition, not an assertion that a static relationship exists. */
export interface Interaction extends Identified {
  readonly kind: "interaction";
  readonly from: FlowTarget;
  readonly to: FlowTarget;
  readonly label: string;
}

/** Named continuation: optional by itself, exclusive within a choice. */
export interface Branch extends Identified {
  readonly kind: "branch";
  readonly name: string;
  /** Human-readable condition; not an executable predicate. */
  readonly condition?: string;
  /** Fallback alternative within a choice. Never used for an optional branch. */
  readonly otherwise?: true;
  readonly steps: readonly FlowStep[];
}

/** Exactly one branch is selected; conditions describe choices rather than execute. */
export interface Choice extends Identified {
  readonly kind: "choice";
  readonly branches: readonly Branch[];
}

/** Terminates the selected scenario path. */
export interface Outcome extends Identified {
  readonly kind: "outcome";
  readonly name: string;
}

export type FlowStep = Visit | Interaction | Branch | Choice | Outcome;

export interface Flow extends Identified {
  readonly name: string;
  readonly documentation?: string;
  readonly actors: readonly Actor[];
  /** Ordered scenario items; adjacency does not assert a static call edge. */
  readonly steps: readonly FlowStep[];
}

/** Resolved model set spanning any number of .sg documents. */
export interface ArchitectureModel {
  readonly schemaVersion: typeof IR_VERSION;
  readonly entities: readonly Entity[];
  readonly relationships: readonly Relationship[];
  /** Omitted in v0 models with no prohibitions. */
  readonly forbiddenRelationships?: readonly ForbiddenRelationship[];
  readonly flows: readonly Flow[];
}
