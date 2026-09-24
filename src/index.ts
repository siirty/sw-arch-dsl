export const PROJECT_NAME = "sw-arch-dsl";
export { projectGraph } from "./view-projection.js";
export type { GraphProjection, VisibleNode, VisibleEdge } from "./view-projection.js";
export { projectFlow } from "./flow-projection.js";
export type { FlowPlayback, FlowSelection, PlaybackStep, BranchControl, BranchOption } from "./flow-projection.js";

export * from "./ir.js";
export { serializeModel } from "./serialize.js";
export type { SerializeOptions } from "./serialize.js";
export { diffModels } from "./diff.js";
export { projectReview } from "./review-projection.js";
export type { ReviewMarks } from "./review-projection.js";
export type { SemanticDiff, Change, ChangeKind, EntityField, RelationshipField, FlowField, FlowChange, ContainmentMove } from "./diff.js";
export { parseModel, formatDiagnostic } from "./parser.js";
export type { ModelFile, Diagnostic, ParseResult } from "./parser.js";
export { discoverTypeScript, IMPLEMENTATION_GRAPH_VERSION } from "./discovery.js";
export type {
  DiscoveryResult, DiscoveryDiagnostic, ImplementationGraph, ImplementationSymbol,
  ImplementationEdge, ImplementationImport, ImplementationLocation, Signature, Parameter,
} from "./discovery.js";
export { checkConformance } from "./conformance.js";
export { listContractObligations, listTestObligations } from "./obligations.js";
export type { ContractObligation } from "./obligations.js";
export {
  projectImplementationChanges, IMPLEMENTATION_CHANGE_REPORT_SCHEMA,
} from "./impl-changes.js";
export type {
  ImplementationChangeReport, ImplementationChange, ImplementationChangeKind,
} from "./impl-changes.js";
export type {
  ConformanceCheck, ConformanceOptions, ConformanceResult, CheckStatus, Severity, VerificationClass,
} from "./conformance.js";
