#!/usr/bin/env node
import { readdir, readFile, stat } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";

const usage = "Usage: swarch check [--project DIR] [--model FILE_OR_DIR] [--tsconfig FILE] [--unmodeled off|warning|error] [--cross-boundary off|warning|error] [--require-obligations none|test|all] [--require-coverage none|discovery|verified] [--format text|json] | swarch obligations [--project DIR] [--model FILE_OR_DIR] [--format text|json] | swarch diff --base REV --head REV [--project DIR] [--model FILE_OR_DIR] | swarch view [--project DIR] [--model FILE_OR_DIR] [--tsconfig FILE] [--base REV --head REV]";
const args = process.argv.slice(2);
if (args[0]==="brief"||args[0]==="serve") {
 try {
  if(args[0]==="serve")await (await import("./service.mjs")).serve(args.slice(1));
  else (await import("./brief.mjs")).runBrief(args.slice(1));
 }catch(e){console.error(e.message);process.exitCode=2}
} else if (args[0]==="knowledge") {
  const {runKnowledge}=await import("./knowledge.mjs");
  try {await runKnowledge(args.slice(1))} catch(error){console.error(error.message);process.exitCode=2;}
} else
if (args[0]==="explore") {
  const {runExplorer}=await import("./explorer.mjs");
  try {runExplorer(args.slice(1))} catch(error){console.error(error.message);process.exitCode=2;}
} else
if (["verify","impact","review"].includes(args[0])) {
  const {runVerification}=await import("./verification.mjs");
  try {runVerification(args)} catch(error){console.error(error.message);process.exitCode=2;}
} else
if (["context","dependencies","callers","constraints","tests"].includes(args[0])) {
  const {runContext}=await import("./context.mjs");
  try {runContext(args)} catch(error){console.error(error.message);process.exitCode=2;}
} else if (args[0] === "rust-index") {
  const { runRust } = await import("./rust-index.mjs");
  try { runRust(args.slice(1)); } catch(error) { console.error(error.message); process.exitCode = 2; }
} else if (args[0] === "forgeos") {
  const { runForgeOS } = await import("./forgeos.mjs");
  try { runForgeOS(args.slice(1)); }
  catch (error) { console.error(`forgeos.input: ${error.message}`); process.exitCode = 2; }
} else if (args[0] === "diff") {
  const { runDiff } = await import("./diff.mjs");
  await runDiff(args.slice(1));
} else if (args[0] === "view") {
  const { serveViewer } = await import("./view.mjs");
  try { await serveViewer(args.slice(1)); }
  catch (error) { console.error(`view.input: ${error}`); process.exitCode = 2; }
} else if (args[0] !== "check" && args[0] !== "obligations") {
  console.error(usage);
  process.exitCode = 2;
} else {
  const {checkConformance,discoverTypeScript,listContractObligations,parseModel} = await import("../dist/src/index.js");
  const obligationMode = args[0] === "obligations";
  const flags = { project: ".", model: "architecture", tsconfig: "tsconfig.json", unmodeled: "warning", "cross-boundary": "warning", "require-obligations": "none", "require-coverage": "none", format: "text" };
  let invalid;
  for (let i = 1; i < args.length; i += 2) {
    const name = args[i]?.replace(/^--/, "");
    if (!args[i]?.startsWith("--") || !Object.hasOwn(flags, name) ||
        (obligationMode && !["project", "model", "format"].includes(name)) || !args[i + 1]?.length) {
      invalid = `Unexpected option: ${args[i] ?? ""}`; break;
    }
    flags[name] = args[i + 1];
  }
  if (!["off", "warning", "error"].includes(flags.unmodeled) ||
      !["off", "warning", "error"].includes(flags["cross-boundary"]) ||
      !["text", "json"].includes(flags.format) ||
      !["none", "test", "all"].includes(flags["require-obligations"]) ||
      !["none", "discovery", "verified"].includes(flags["require-coverage"])) invalid ??= "Invalid option value.";
  if (invalid) {
    if (flags.format === "json") console.log(JSON.stringify({ schemaVersion: 2, ok: false, exitCode: 2, diagnostics: [{ code: "check.input", message: invalid }], checks: [], obligations: [] }));
    else console.error(`${invalid}\n${usage}`);
    process.exitCode = 2;
  } else {
    const root = resolve(flags.project);
    const modelPath = resolve(root, flags.model);
    const paths = [];
    async function collect(path) {
      const info = await stat(path);
      if (info.isDirectory()) {
        for (const entry of (await readdir(path)).sort()) await collect(resolve(path, entry));
      } else if (path.endsWith(".sg")) paths.push(path);
    }
    try {
      if (modelPath !== root && !modelPath.startsWith(root + sep)) throw new Error("Model path must be within the project root.");
      await collect(modelPath);
      if (!paths.length) throw new Error(`No .sg files found at ${flags.model}.`);
      const files = await Promise.all(paths.map(async path => ({
        path: relative(root, path).split(sep).join("/"), content: await readFile(path, "utf8"),
      })));
      const parsed = parseModel(files);
      if (obligationMode) {
        if (!parsed.ok) {
          if (flags.format === "json") console.log(JSON.stringify({ ok: false, exitCode: 2, diagnostics: parsed.diagnostics, obligations: [] }, null, 2));
          else for (const diagnostic of parsed.diagnostics) console.error(`${diagnostic.location.file}:${diagnostic.location.start.line}:${diagnostic.location.start.column}: ${diagnostic.code}: ${diagnostic.message}`);
          process.exitCode = 2;
        } else {
          const obligations = listContractObligations(parsed.model);
          if (flags.format === "json") console.log(JSON.stringify({ ok: true, exitCode: 0, obligations }, null, 2));
          else for (const item of obligations) console.log(`${item.id}\t${item.verificationClass}\t${item.kind}\t${item.statement}`);
          process.exitCode = 0;
        }
      } else {
        const discovered = parsed.ok ? discoverTypeScript(root, flags.tsconfig) : undefined;
        const result = parsed.ok && discovered?.ok
          ? checkConformance(parsed.model, discovered.graph, {
            unmodeledExports: flags.unmodeled, crossBoundaryImports: flags["cross-boundary"],
          })
          : undefined;
        // A non-vacuous-discovery policy turns vacuous coverage into exit 1. The gate
        // recomputes evidence coverage from the assurance summary itself: configured
        // coverage findings (unmodeled exports/boundary imports) otherwise flip the level
        // to "failed" and hide that the model established no evidence at all. A failed
        // discovery already exits 2; the discovery tier remains as a defensive backstop.
        const coverageGate = flags["require-coverage"] === "none" ? 0
          : !discovered?.ok ? 0
          : flags["require-coverage"] === "discovery"
            ? (result.assurance.discoveredSourceFiles === 0 ? 1 : 0)
            : (result.assuranceLevel === "indeterminate" ||
              (result.assuranceLevel === "failed" && result.diagnostics.every(d =>
                ["conformance.unmodeled_export", "conformance.unmodeled_boundary_import",
                  "conformance.relationship_unverified", "conformance.signature_unverified",
                  "conformance.contract_unverified"].includes(d.code)) ? 1 : 0));
        const coverageFinding = coverageGate ? {
          code: "policy.coverage_gate", subject: "assurance", status: "fail", severity: "error",
          verification: "static",
          message: flags["require-coverage"] === "discovery"
            ? "Required non-vacuous discovery: no implementation source files were examined."
            : `Required verified coverage: assurance is ${result.assuranceLevel}; the model is not fully mapped.`,
        } : undefined;
        const obligations = parsed.ok ? listContractObligations(parsed.model).map(item => ({
          ...item,
          required: flags["require-obligations"] === "all" ||
            (flags["require-obligations"] === "test" && item.verification.kind === "test"),
        })) : [];
        const requiredIds = new Set(obligations.filter(item => item.required).map(item => item.id));
        const checks = result?.checks.map(check => check.code === "conformance.contract_unverified" &&
          requiredIds.has(check.subject)
          ? { ...check, severity: "error", required: true,
              message: `${check.message} Required verification has no evidence.` }
          : check) ?? [];
        const diagnostics = result
          ? checks.filter(check => check.status !== "pass")
          : (parsed.ok ? discovered?.diagnostics ?? [] : parsed.diagnostics);
        if (coverageFinding) diagnostics.push(coverageFinding);
        const exitCode = !parsed.ok || !discovered?.ok ? 2
          : diagnostics.some(item => item.severity === "error") ? 1 : 0;
        if (flags.format === "json") {
          const assurance = result ? { ...result.assurance, level: result.assuranceLevel } : undefined;
          console.log(JSON.stringify({ schemaVersion: 2, ok: exitCode === 0, exitCode,
            ...(assurance ? { assurance } : {}), diagnostics, checks, obligations }, null, 2));
        } else {
          for (const d of diagnostics) {
            const where = d.modelLocation ?? d.location ?? d.sourceLocation;
            const at = where ? `${where.file}:${where.start.line}:${where.start.column}: ` : "";
            const source = d.modelLocation && d.sourceLocation
              ? ` [source: ${d.sourceLocation.file}:${d.sourceLocation.start.line}:${d.sourceLocation.start.column}]` : "";
            console.log(`${at}${d.severity ?? "error"} ${d.code}: ${d.message}${source}`);
          }
          if (result) {
            const a = result.assurance;
            const levelText = { "fully-verified": "fully verified", partial: "partially verified",
              indeterminate: "indeterminate (coverage insufficient)", failed: "failed", invalid: "invalid" }[result.assuranceLevel];
            console.log(`Conformance: ${exitCode === 0 ? "no errors" : "failed"} — assurance ${levelText} ` +
              `(${a.mappedEntities}/${a.mappableEntities} entities mapped; ` +
              `${a.verifiedRelationships}/${a.declaredSupportedRelationships} supported relationships verified; ` +
              `${a.discoveredSourceFiles} source files, ${a.discoveredSymbols} symbols discovered; ` +
              `${diagnostics.length} findings).`);
            if (result.assuranceLevel === "indeterminate" && exitCode === 0) {
              console.log("Warning: the model passed only because coverage was not required; evidence is partial.");
            }
          }
        }
        process.exitCode = exitCode;
      }
    } catch (error) {
      if (flags.format === "json") console.log(JSON.stringify({ schemaVersion: 2, ok: false, exitCode: 2, diagnostics: [{ code: `${args[0]}.input`, message: String(error) }], ...(obligationMode ? { obligations: [] } : { checks: [], obligations: [] }) }));
      else console.error(`${args[0]}.input: ${error}`);
      process.exitCode = 2;
    }
  }
}
