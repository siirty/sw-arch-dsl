import type {
  ArchitectureModel, Entity, ForbiddenRelationship, ModelLocation, Relationship, TypeReference,
} from "./ir.js";
import type {
  ImplementationEdge, ImplementationGraph, ImplementationLocation, ImplementationSymbol, Signature,
} from "./discovery.js";

export type VerificationClass = "static" | "test-required" | "runtime/property" | "documentation-only";
export type CheckStatus = "pass" | "fail" | "unverified";
export type Severity = "error" | "warning" | "info";
export interface ConformanceCheck {
  readonly code: string;
  readonly subject: string;
  readonly status: CheckStatus;
  readonly severity: Severity;
  readonly verification: VerificationClass;
  readonly message: string;
  readonly modelLocation?: ModelLocation;
  readonly sourceLocation?: ImplementationLocation;
}
export interface ConformanceOptions {
  /** Severity for exported implementation symbols without a model mapping. */
  readonly unmodeledExports?: "off" | "warning" | "error";
  /** Severity for internal imports crossing explicitly mapped module boundaries. */
  readonly crossBoundaryImports?: "off" | "warning" | "error";
}
/** What the run established, grouped by remediation path; never a single percentage. */
export interface AssuranceSummary {
  readonly mappedEntities: number;
  readonly mappableEntities: number;
  readonly verifiedRelationships: number;
  readonly declaredSupportedRelationships: number;
  readonly unsupportedRelationships: number;
  readonly unmappedRelationshipEndpoints: number;
  readonly signatureChecksVerified: number;
  readonly signatureChecksRequested: number;
  readonly contracts: Readonly<Record<VerificationClass, number>>;
  readonly unmodeledExports: number;
  readonly unmodeledBoundaryImports: number;
  readonly discoveredSymbols: number;
  readonly discoveredSourceFiles: number;
}
export type AssuranceLevel =
  | "fully-verified" | "partial" | "indeterminate" | "failed" | "invalid";
export interface ConformanceResult {
  readonly ok: boolean;
  readonly checks: readonly ConformanceCheck[];
  readonly diagnostics: readonly ConformanceCheck[];
  /** Amount and boundary of established evidence, separate from pass/fail. */
  readonly assurance: AssuranceSummary;
  readonly assuranceLevel: AssuranceLevel;
}

interface Mapping { readonly symbols: readonly ImplementationSymbol[]; readonly valid: boolean }
const order = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const isWithin = (path: string, parent: string): boolean => path === parent || path.startsWith(parent + "/");
const callable = (kind: string): boolean => kind === "function" || kind === "method";

/**
 * Compare authored claims with observed static evidence. A missing discovery edge is
 * only a failure for edge kinds and endpoint shapes supported by discovery v0.
 */
export function checkConformance(
  model: ArchitectureModel, graph: ImplementationGraph, options: ConformanceOptions = {},
): ConformanceResult {
  const checks: ConformanceCheck[] = [];
  const emit = (check: ConformanceCheck): void => { checks.push(check); };
  const entities = new Map(model.entities.map(entity => [entity.id, entity]));
  const symbolsById = new Map(graph.symbols.map(symbol => [symbol.id, symbol]));
  const mapped = new Map<string, Mapping>();
  const claimedIds = new Set<string>();
  const symbols = [...graph.symbols].sort((a, b) => order(a.id, b.id));

  for (const entity of [...model.entities].sort((a, b) => order(a.id, b.id))) {
    if (!entity.source) continue;
    const { path, symbol } = entity.source;
    const candidates = symbols.filter(found =>
      isWithin(found.path, path) && found.symbols.length === symbol.length &&
      found.symbols.every((segment, i) => segment === symbol[i]),
    );
    const moduleDirectory = entity.kind === "module" && symbol.length === 0 &&
      !symbols.some(found => found.kind === "module" && found.path === path);
    const matches = moduleDirectory ? candidates.filter(found => found.kind === "module") : candidates;
    const valid = matches.length > 0 && (matches.length === 1 || moduleDirectory);
    mapped.set(entity.id, { symbols: valid ? matches : [], valid });
    if (!valid) {
      emit({
        code: matches.length ? "conformance.mapping_ambiguous" : "conformance.mapping_missing",
        subject: entity.id, status: "fail", severity: "error", verification: "static",
        message: matches.length
          ? `Source mapping for @${entity.id} matches ${matches.length} declarations; specify a file path.`
          : `Source mapping for @${entity.id} does not resolve: ${path}#${symbol.join(".")}.`,
        ...(entity.location ? { modelLocation: entity.location } : {}),
        ...(matches[0] ? { sourceLocation: matches[0].location } : {}),
      });
      continue;
    }
    for (const match of matches) claimedIds.add(match.id);
    emit({
      code: "conformance.mapping", subject: entity.id, status: "pass",
      severity: "info", verification: "static", message: `Mapped @${entity.id} to ${matches.map(s => s.id).join(", ")}.`,
      ...(entity.location ? { modelLocation: entity.location } : {}),
      sourceLocation: matches[0]!.location,
    });
    const mismatch = matches.find(found => found.kind !== entity.kind);
    emit({
      code: "conformance.kind", subject: entity.id,
      status: mismatch ? "fail" : "pass", severity: mismatch ? "error" : "info",
      verification: "static",
      message: mismatch
        ? `@${entity.id} declares ${entity.kind}, but ${mismatch.id} is ${mismatch.kind}.`
        : `@${entity.id} has the declared ${entity.kind} kind.`,
      ...(entity.location ? { modelLocation: entity.location } : {}),
      sourceLocation: (mismatch ?? matches[0])!.location,
    });
    if (callable(entity.kind) && matches.length === 1 && matches[0]!.kind === entity.kind &&
        (entity.inputs.length > 0 || entity.outputs.length > 0)) {
      compareSignature(entity, matches[0]!, entities, mapped, emit);
    }
  }

  const hasEdge = (kind: ImplementationEdge["kind"], from: Mapping, to: Mapping): ImplementationEdge | undefined =>
    graph.edges.find(edge => edge.kind === kind &&
      from.symbols.some(s => s.id === edge.from) && to.symbols.some(s => s.id === edge.to));
  const hasImport = (from: Mapping, to: Mapping) =>
    graph.imports.find(item => from.symbols.some(s => s.id === item.from) &&
      to.symbols.some(s => s.id === item.to));
  const supported = (edge: Relationship | ForbiddenRelationship, from: Entity, to: Entity):
    "contains" | "implements" | "calls" | "imports" | undefined => {
    if (edge.kind === "contains") return "contains";
    if (edge.kind === "implements" && from.kind === "class" && to.kind === "interface") return "implements";
    if (edge.kind === "calls" && callable(from.kind) && callable(to.kind)) return "calls";
    if (edge.kind === "depends_on" && from.kind === "module" && to.kind === "module") return "imports";
    return undefined;
  };
  function checkEdge(edge: Relationship | ForbiddenRelationship, forbidden: boolean): void {
    const from = entities.get(edge.from), to = entities.get(edge.to);
    const fm = mapped.get(edge.from), tm = mapped.get(edge.to);
    const verification = from && to ? supported(edge, from, to) : undefined;
    if (!verification || !fm?.valid || !tm?.valid) {
      emit({
        code: "conformance.relationship_unverified", subject: edge.id, status: "unverified",
        severity: "info", verification: "static",
        message: `@${edge.id} cannot be checked: ${!verification ? "relationship kind or endpoint shape is unsupported" : "both endpoints need resolved source mappings"}.`,
        ...(edge.location ? { modelLocation: edge.location } : {}),
      });
      return;
    }
    // A logical directory module owns all its discovered source modules.
    const observed = verification === "imports" ? hasImport(fm, tm)
      : verification === "contains"
        ? (hasEdge("contains", fm, tm) ??
          (from?.kind === "module" && tm.symbols.some(child =>
            fm.symbols.some(parent => parent.path === child.path && parent.kind === "module")
          ) ? { location: tm.symbols[0]?.location } : undefined))
        : hasEdge(verification, fm, tm);
    const uncertain = !observed && verification === "calls" ? graph.uncertainCalls?.find(call =>
      fm.symbols.some(s => s.id === call.from) && tm.symbols.some(s => s.id === call.to)) : undefined;
    const failed = forbidden ? Boolean(observed) : !observed;
    emit({
      code: uncertain ? "conformance.relationship_unverified"
        : forbidden ? "conformance.forbidden_relationship" : "conformance.relationship",
      subject: edge.id, status: uncertain ? "unverified" : failed ? "fail" : "pass",
      severity: uncertain ? "info" : failed ? "error" : "info", verification: "static",
      message: uncertain
        ? `@${edge.id}: a nested callback calls ${edge.to}; ${edge.kind} ${edge.from} → ${edge.to} cannot be verified as a direct call.`
        : `@${edge.id}: ${forbidden ? "forbidden" : "required"} ${edge.kind} ${edge.from} → ${edge.to} ${failed ? "violated" : "satisfied"} within static discovery coverage.`,
      ...(edge.location ? { modelLocation: edge.location } : {}),
      ...(observed?.location || uncertain?.location ? { sourceLocation: observed?.location ?? uncertain!.location! } :
        (fm.symbols[0] ? { sourceLocation: fm.symbols[0].location } : {})),
    });
  }
  for (const edge of [...model.relationships].sort((a, b) => order(a.id, b.id))) checkEdge(edge, false);
  for (const edge of [...(model.forbiddenRelationships ?? [])].sort((a, b) => order(a.id, b.id))) checkEdge(edge, true);

  for (const entity of model.entities) for (const contract of entity.contracts) {
    const verification: VerificationClass = contract.verification.kind === "test" ? "test-required"
      : contract.verification.kind === "runtime" ? "runtime/property"
      : contract.verification.kind === "documentation" ? "documentation-only" : "static";
    emit({
      code: "conformance.contract_unverified", subject: contract.id, status: "unverified",
      severity: "info", verification,
      message: `@${contract.id}: contract evaluation is not implemented.`,
      ...(contract.location ? { modelLocation: contract.location } : {}),
    });
  }
  if (options.unmodeledExports !== "off") {
    const severity = options.unmodeledExports ?? "warning";
    for (const symbol of symbols.filter(s => s.exported && !claimedIds.has(s.id))) emit({
      code: "conformance.unmodeled_export", subject: symbol.id,
      status: "fail", severity, verification: "static",
      message: `Exported ${symbol.kind} ${symbol.id} has no declared source mapping.`,
      sourceLocation: symbol.location,
    });
  }
  if (options.crossBoundaryImports !== "off") {
    const severity = options.crossBoundaryImports ?? "warning";
    const modules = model.entities.filter(e => e.kind === "module" && mapped.get(e.id)?.valid && e.source);
    const owner = (path: string): Entity | undefined => {
      const choices = modules.filter(e => isWithin(path, e.source!.path))
        .sort((a, b) => b.source!.path.length - a.source!.path.length || order(a.id, b.id));
      // Two equally specific declarations do not establish a unique boundary.
      return choices[0] && choices[0].source!.path.length !== choices[1]?.source!.path.length
        ? choices[0] : undefined;
    };
    for (const item of graph.imports) {
      if (!item.to) continue;
      const from = symbolsById.get(item.from), to = symbolsById.get(item.to);
      if (!from || !to) continue;
      const a = owner(from.path), b = owner(to.path);
      if (!a || !b || a.id === b.id) continue;
      if (model.relationships.some(edge => edge.kind === "depends_on" && edge.from === a.id && edge.to === b.id)) continue;
      emit({
        code: "conformance.unmodeled_boundary_import", subject: `${item.from}→${item.to}@${item.location.start.offset}`,
        status: "fail", severity, verification: "static",
        message: `Import crosses modeled modules @${a.id} → @${b.id} without depends_on.`,
        ...(a.location ? { modelLocation: a.location } : {}), sourceLocation: item.location,
      });
    }
  }
  const diagnostics = checks.filter(check => check.status !== "pass");
  const ok = !diagnostics.some(d => d.severity === "error" && d.status === "fail");
  const assurance = buildAssurance(model, graph, mapped, checks);
  const hasError = diagnostics.some(d => d.severity === "error" && d.status === "fail");
  const level: AssuranceLevel = !ok && diagnostics.some(d => d.code === "conformance.mapping_missing" || d.code === "conformance.mapping_ambiguous")
    ? "invalid"
    : !ok ? "failed"
    : assurance.discoveredSourceFiles === 0 ? "indeterminate"
    : assurance.mappedEntities === 0 ? "indeterminate"
    : assurance.verifiedRelationships >= assurance.declaredSupportedRelationships &&
      assurance.signatureChecksVerified >= assurance.signatureChecksRequested &&
      assurance.unmodeledExports === 0 && assurance.unmodeledBoundaryImports === 0
      ? "fully-verified" : "partial";
  return { ok, checks, diagnostics, assurance, assuranceLevel: level };
}

function buildAssurance(
  model: ArchitectureModel, graph: ImplementationGraph,
  mapped: Map<string, Mapping>, checks: readonly ConformanceCheck[],
): AssuranceSummary {
  const count = (predicate: (check: ConformanceCheck) => boolean): number =>
    checks.filter(predicate).length;
  const relationshipChecks = checks.filter(check => check.code === "conformance.relationship");
  const signatureChecks = checks.filter(check =>
    check.code === "conformance.signature" || check.code === "conformance.signature_unverified");
  return {
    mappedEntities: model.entities.filter(entity => mapped.get(entity.id)?.valid).length,
    mappableEntities: model.entities.length,
    verifiedRelationships: relationshipChecks.filter(check => check.status === "pass").length,
    declaredSupportedRelationships: relationshipChecks.length,
    unsupportedRelationships: count(check =>
      check.code === "conformance.relationship_unverified" && check.message.includes("unsupported")),
    unmappedRelationshipEndpoints: count(check =>
      check.code === "conformance.relationship_unverified" && check.message.includes("source mappings")),
    signatureChecksVerified: signatureChecks.filter(check => check.status === "pass").length,
    signatureChecksRequested: signatureChecks.length,
    contracts: Object.fromEntries((["static", "test-required", "runtime/property", "documentation-only"] as const)
      .map(verificationClass => [verificationClass, count(check =>
        check.code === "conformance.contract_unverified" && check.verification === verificationClass)])) as
      Record<VerificationClass, number>,
    unmodeledExports: count(check => check.code === "conformance.unmodeled_export"),
    unmodeledBoundaryImports: count(check => check.code === "conformance.unmodeled_boundary_import"),
    discoveredSymbols: graph.symbols.filter(symbol => symbol.kind !== "module").length,
    discoveredSourceFiles: new Set(graph.symbols.map(symbol => symbol.path)).size,
  };
}

function compareSignature(
  entity: Entity, found: ImplementationSymbol, entities: Map<string, Entity>,
  mapped: Map<string, Mapping>, emit: (check: ConformanceCheck) => void,
): void {
  function expected(type: TypeReference): string | undefined {
    if (type.kind === "builtin") {
      if (["string", "boolean", "number", "void"].includes(type.name)) return type.name;
      // TypeScript's number cannot prove integer; bytes and unknown have no v0 equivalence.
      return undefined;
    }
    const target = entities.get(type.entity);
    if (!target || !mapped.get(target.id)?.valid) return undefined;
    // Unqualified TypeScript type strings can be ambiguous when names are repeated.
    return [...entities.values()].filter(e => e.name === target.name).length === 1 ? target.name : undefined;
  }
  function examine(signature: Signature): "pass" | "fail" | "unverified" {
    if (signature.parameters.length !== entity.inputs.length) return "fail";
    let unknown = false;
    for (let i = 0; i < entity.inputs.length; i++) {
      const field = entity.inputs[i]!, param = signature.parameters[i]!;
      if (field.name !== param.name) return "fail";
      const type = expected(field.type);
      if (type === undefined) unknown = true;
      else if (type !== param.type) return "fail";
    }
    if (entity.outputs.length > 1) return "unverified";
    if (entity.outputs[0]) {
      const type = expected(entity.outputs[0].type);
      if (type === undefined) unknown = true;
      else if (type !== signature.returns) return "fail";
    }
    return unknown ? "unverified" : "pass";
  }
  const verdicts = found.signatures.map(examine);
  const status = verdicts.includes("pass") ? "pass" : verdicts.includes("unverified") ? "unverified" : "fail";
  emit({
    code: status === "unverified" ? "conformance.signature_unverified" : "conformance.signature",
    subject: entity.id, status, severity: status === "fail" ? "error" : "info",
    verification: "static",
    message: status === "pass" ? `@${entity.id} matches a declared TypeScript signature.`
      : status === "unverified" ? `@${entity.id} uses a type or output shape that cannot be compared safely.`
      : `@${entity.id} does not match any TypeScript signature on ${found.id}.`,
    ...(entity.location ? { modelLocation: entity.location } : {}), sourceLocation: found.location,
  });
}
