import assert from "node:assert/strict";
import { cp, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { checkConformance, discoverTypeScript, parseModel, serializeModel } from "../dist/src/index.js";

const fixture = fileURLToPath(new URL("./fixtures/discovery/", import.meta.url));
const declaration = `
module ServiceModule @service-module {
  source path "src/service.ts"
  interface Repository @repo {
    source symbol "Repository"
  }
  class Service @service {
    source symbol "Service"
    implements Repository @impl
    method save @save {
      source symbol "save"
      input value @value: $string
      output @saved: $boolean
    }
  }
  function create @create {
    source symbol "create"
    calls Service.save @create-calls-save
    forbid calls Service.save @forbid-save
    reads Service @unsupported-read
  }
}
`;
function run(modelText, opts = { unmodeledExports: "off", crossBoundaryImports: "off" }) {
  const parsed = parseModel([{ path: "architecture/system.sg", content: modelText }]);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
  const discovered = discoverTypeScript(fixture);
  assert.equal(discovered.ok, true, JSON.stringify(discovered.diagnostics));
  return checkConformance(parsed.model, discovered.graph, opts);
}
const check = (result, subject) => result.checks.find(c => c.subject === subject && c.code !== "conformance.mapping");

test("checks mapped kinds, overload signature, direct calls, prohibitions, and unsupported edges", () => {
  const result = run(declaration);
  assert.equal(check(result, "save").status, "pass");
  assert.equal(check(result, "impl").status, "pass");
  assert.equal(check(result, "create-calls-save").status, "pass");
  assert.equal(check(result, "forbid-save").status, "fail");
  assert.equal(check(result, "unsupported-read").status, "unverified");
  assert.equal(check(result, "unsupported-read").verification, "static");
  assert.equal(result.ok, false);
  const forbidden = check(result, "forbid-save");
  assert.equal(forbidden.modelLocation.file, "architecture/system.sg");
  assert.equal(forbidden.sourceLocation.file, "src/service.ts");
});

test("missing and ambiguous mappings and signature drift are errors with locations", () => {
  const missing = run(declaration.replace('source symbol "save"', 'source symbol "gone"'));
  assert.equal(check(missing, "save").code, "conformance.mapping_missing");
  assert.equal(missing.ok, false);
  const changed = run(declaration.replace("input value @value: $string", "input value @value: $boolean")
    .replace("forbid calls Service.save @forbid-save", ""));
  assert.equal(changed.checks.find(c => c.subject === "save" && c.code === "conformance.signature").status, "fail");
  assert.equal(changed.ok, false);
  const parsed = parseModel([{ path: "architecture/system.sg", content: declaration.replace('source path "src/service.ts"', 'source path "src"') }]);
  assert.equal(parsed.ok, true);
  const discovered = discoverTypeScript(fixture);
  assert.equal(discovered.ok, true);
  const service = discovered.graph.symbols.find(s => s.name === "Service");
  const duplicate = { ...service, path: "src/other.ts", id: service.id.replace("service.ts", "other.ts") };
  const ambiguous = checkConformance(parsed.model, {
    ...discovered.graph, symbols: [...discovered.graph.symbols, duplicate],
  }, { unmodeledExports: "off", crossBoundaryImports: "off" });
  assert.equal(ambiguous.checks.find(c => c.subject === "service-module" && c.code === "conformance.mapping").status, "pass");
  assert.equal(check(ambiguous, "service").code, "conformance.mapping_ambiguous");
});

test("reports absent supported calls and does not claim unsupported types are verified", () => {
  const absent = run(declaration.replace("forbid calls Service.save @forbid-save", "")
    .replace("input value @value: $string", "input value @value: $integer")
    .replace("input value @value: $integer", "input value @value: $integer\n      calls create @missing-call"));
  assert.equal(check(absent, "missing-call").status, "fail");
  assert.equal(absent.checks.find(c => c.subject === "save" && c.code === "conformance.signature_unverified").status, "unverified");
  assert.equal(absent.ok, false);
});

test("a nested callback call cannot establish a passing prohibition", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-callback-"));
  try {
    await writeFile(join(temp, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true }, include: ["*.ts"] }));
    await writeFile(join(temp, "app.ts"), "export function target() {}\nexport function caller() { (() => target())(); }\n");
    const parsed = parseModel([{ path: "architecture/model.sg", content: `
function caller @caller { source path "app.ts" symbol "caller" forbid calls target @no-call }
function target @target { source path "app.ts" symbol "target" }
` }]);
    assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
    const discovered = discoverTypeScript(temp);
    assert.equal(discovered.ok, true, JSON.stringify(discovered.diagnostics));
    const result = checkConformance(parsed.model, discovered.graph);
    assert.equal(check(result, "no-call").status, "unverified");
    assert.equal(check(result, "no-call").sourceLocation.file, "app.ts");
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("root prohibitions are separate from positive edges and serialize in stable ID order", () => {
  const parsed = parseModel([{ path: "architecture/model.sg", content: `
module Main @main { source path "src/main.ts" }
module Service @service { source path "src/service.ts" }
forbid Main -> Service : depends_on @z
forbid Main -> Service : depends_on @a
` }]);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
  assert.equal(parsed.model.relationships.length, 0);
  assert.deepEqual(parsed.model.forbiddenRelationships.map(e => e.id), ["a", "z"]);
  const serialized = JSON.parse(serializeModel({
    ...parsed.model, forbiddenRelationships: [...parsed.model.forbiddenRelationships].reverse(),
  }));
  assert.deepEqual(serialized.forbiddenRelationships.map(e => e.id), ["a", "z"]);
});

test("reports exported symbols and unmodeled cross-boundary imports at configurable severity", () => {
  const model = declaration.replace("forbid calls Service.save @forbid-save", "") + `
module MainModule @main-module {
  source path "src/main.ts"
}
`;
  const result = run(model, { unmodeledExports: "warning", crossBoundaryImports: "warning" });
  assert.equal(result.ok, true);
  assert.ok(result.diagnostics.some(d => d.code === "conformance.unmodeled_export"));
  const imported = result.diagnostics.find(d => d.code === "conformance.unmodeled_boundary_import");
  assert.ok(imported);
  assert.equal(imported.sourceLocation.file, "src/main.ts");
  const strict = run(model, { unmodeledExports: "error", crossBoundaryImports: "error" });
  assert.equal(strict.ok, false);
  const allowed = run(model + "MainModule -> ServiceModule : depends_on @main-dep\n",
    { unmodeledExports: "off", crossBoundaryImports: "error" });
  assert.equal(check(allowed, "main-dep").status, "pass");
  assert.equal(allowed.ok, true);
  const forbidden = run(model + "forbid MainModule -> ServiceModule : depends_on @no-import\n",
    { unmodeledExports: "off", crossBoundaryImports: "off" });
  assert.equal(check(forbidden, "no-import").status, "fail");
  assert.equal(check(forbidden, "no-import").sourceLocation.file, "src/main.ts");
});

test("CLI emits JSON, returns suitable exit codes, and rejects invalid source models", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-check-"));
  try {
    await cp(fixture, temp, { recursive: true });
    await mkdir(join(temp, "architecture"));
    const modelFile = join(temp, "architecture", "system.sg");
    await writeFile(modelFile, declaration.replace("forbid calls Service.save @forbid-save", ""));
    const cli = fileURLToPath(new URL("../scripts/swarch.mjs", import.meta.url));
    const invoke = (...args) => spawnSync(process.execPath, [cli, "check", "--project", temp,
      "--unmodeled", "off", "--cross-boundary", "off", "--format", "json", ...args], { encoding: "utf8" });
    let result = invoke();
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(JSON.parse(result.stdout).ok, true);
    await writeFile(modelFile, declaration);
    result = invoke();
    assert.equal(result.status, 1);
    assert.ok(JSON.parse(result.stdout).diagnostics.some(d => d.code === "conformance.forbidden_relationship"));
    await writeFile(modelFile, 'class Broken @broken { source path "src/does-not-exist.ts" }\n');
    result = invoke();
    assert.equal(result.status, 1);
    assert.ok(JSON.parse(result.stdout).diagnostics.some(d => d.code === "conformance.mapping_missing"));
    await writeFile(modelFile, "class Broken @broken {");
    result = invoke();
    assert.equal(result.status, 2);
    assert.equal(JSON.parse(result.stdout).checks.length, 0);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
