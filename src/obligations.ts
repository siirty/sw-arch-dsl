import type { ArchitectureModel, Contract, ModelLocation, Verification } from "./ir.js";
import type { VerificationClass } from "./conformance.js";

/** A declared request for verification, never evidence that it succeeded. */
export interface ContractObligation {
  readonly id: string;
  readonly entityId: string;
  readonly kind: Contract["kind"];
  readonly statement: string;
  readonly verification: Exclude<Verification, { readonly kind: "documentation" }>;
  readonly verificationClass: Exclude<VerificationClass, "documentation-only">;
  readonly status: "unverified";
  readonly modelLocation?: ModelLocation;
}

const classOf = (kind: "static" | "test" | "runtime"): ContractObligation["verificationClass"] =>
  kind === "test" ? "test-required" : kind === "runtime" ? "runtime/property" : "static";

/** Collect requests independently of source discovery or test execution. */
export function listContractObligations(model: ArchitectureModel): readonly ContractObligation[] {
  const result: ContractObligation[] = [];
  for (const entity of model.entities) {
    for (const contract of entity.contracts) {
      if (contract.verification.kind === "documentation") continue;
      result.push({
        id: contract.id, entityId: entity.id, kind: contract.kind,
        statement: contract.statement, verification: contract.verification,
        verificationClass: classOf(contract.verification.kind), status: "unverified",
        ...(contract.location ? { modelLocation: contract.location } : {}),
      });
    }
  }
  return result.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Return only requests that need test evidence, in stable contract-ID order. */
export function listTestObligations(model: ArchitectureModel): readonly ContractObligation[] {
  return listContractObligations(model).filter(item => item.verification.kind === "test");
}
