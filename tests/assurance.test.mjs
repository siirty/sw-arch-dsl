import assert from "node:assert/strict";
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { checkConformance, discoverTypeScript, parseModel } from "../dist/src/index.js";

const fixture = fileURLToPath(new URL("./fixtures/ci-check/", import.meta.url));
const cli = fileURLToPath(new URL("../scripts/swarch.mjs", import.meta.url));
const run = (project, ...args) => spawnSync(process.execPath,
  [cli, "check", "--project", project, "--model", "architecture", "--format", "json", ...args],
  { encoding: "utf8" });

// A model whose mapped symbols exist but whose supported relationship is a
// module depends_on that discovery verifies: fully verified when complete.
const model = `module Greeting @greeting-module {
  source path "src/greet.ts"
  function greet @greet {
    source symbol "greet"
    input name @name: $string
    output @message: $string
  }
}
`;

test("checkConformance exposes a deterministic assurance summary", () => {
  const parsed = parseModel([{ path: "architecture/system.sg", content: model }]);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
  const discovered = discoverTypeScript(fixture);
  assert.equal(discovered.ok, true, JSON.stringify(discovered.diagnostics));
  const result = checkConformance(parsed.model, discovered.graph);
  assert.equal(result.ok, true);
  assert.equal(result.assurance.mappedEntities, 2);
  assert.equal(result.assurance.mappableEntities, 2);
  assert.equal(result.assurance.discoveredSourceFiles, 1);
  assert.equal(result.assurance.discoveredSymbols, 1);
  assert.equal(result.assurance.verifiedRelationships, result.assurance.declaredSupportedRelationships);
  assert.equal(result.assuranceLevel, "fully-verified");
  const again = checkConformance(parsed.model, discovered.graph);
  assert.deepEqual(again.assurance, result.assurance);
  assert.equal(again.assuranceLevel, result.assuranceLevel);
});

test("a wholly unmapped model is valid but indeterminate, not passed", () => {
  const unmapped = `module Greeting @greeting-module {
  function greet @greet {
    input name @name: $string
    output @message: $string
  }
}
`;
  const parsed = parseModel([{ path: "architecture/system.sg", content: unmapped }]);
  assert.equal(parsed.ok, true);
  const discovered = discoverTypeScript(fixture);
  const result = checkConformance(parsed.model, discovered.graph, { unmodeledExports: "off" });
  assert.equal(result.ok, true, "an illustrative model with no coverage findings is still valid");
  assert.equal(result.assurance.mappedEntities, 0);
  assert.equal(result.assurance.mappableEntities, 2);
  assert.equal(result.assuranceLevel, "indeterminate");
});

test("a violated supported relationship is failed, not indeterminate", () => {
  const drifted = model.replace("output @message: $string", "output @message: $boolean");
  const parsed = parseModel([{ path: "architecture/system.sg", content: drifted }]);
  assert.equal(parsed.ok, true);
  const discovered = discoverTypeScript(fixture);
  const result = checkConformance(parsed.model, discovered.graph);
  assert.equal(result.ok, false);
  assert.equal(result.assuranceLevel, "failed");
  assert.ok(result.assurance.signatureChecksRequested >= 1);
  assert.equal(result.assurance.signatureChecksVerified, 0);
});

test("CLI requires non-vacuous discovery under --require-coverage discovery", async () => {
  const project = await mkdtemp(join(tmpdir(), "swarch-coverage-"));
  try {
    await cp(fixture, project, { recursive: true });
    const result = run(project, "--unmodeled", "off", "--cross-boundary", "off",
      "--require-coverage", "discovery");
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const output = JSON.parse(result.stdout);
    assert.equal(output.assurance.level, "fully-verified");
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test("an empty discovery graph fails the discovery coverage policy", async () => {
  const project = await mkdtemp(join(tmpdir(), "swarch-coverage-empty-"));
  try {
    await mkdir(join(project, "architecture"), { recursive: true });
    await mkdir(join(project, "src"), { recursive: true });
    await writeFile(join(project, "src", "orphan.ts"), "export const orphan = 1;\n");
    await writeFile(join(project, "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true }, include: ["no-such/**/*.ts"],
    }));
    await writeFile(join(project, "architecture", "system.sg"), model);
    const result = run(project, "--unmodeled", "off", "--cross-boundary", "off",
      "--require-coverage", "discovery");
    assert.equal(result.status, 2, result.stdout + result.stderr);
    const output = JSON.parse(result.stdout);
    assert.ok(output.diagnostics.some(d => d.code === "discovery.no_source_files"));
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test("--require-coverage verified fails an indeterminate model", async () => {
  const project = await mkdtemp(join(tmpdir(), "swarch-coverage-partial-"));
  try {
    await cp(fixture, project, { recursive: true });
    const path = join(project, "architecture/system.sg");
    // Remove all source mappings: the model is valid but verifies nothing.
    const original = await readFile(path, "utf8");
    await writeFile(path, unmappedVersion(original));
    const defaultResult = run(project, "--unmodeled", "error", "--cross-boundary", "error");
    const strictResult = run(project, "--unmodeled", "error", "--cross-boundary", "error",
      "--require-coverage", "verified");
    assert.equal(defaultResult.status, 1, defaultResult.stdout + defaultResult.stderr);
    assert.equal(strictResult.status, 1, strictResult.stdout + strictResult.stderr);
    const output = JSON.parse(strictResult.stdout);
    assert.ok(output.diagnostics.some(d => d.code === "policy.coverage_gate" &&
      d.message.includes("assurance is")));
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test("text mode states partial assurance instead of bare passed", async () => {
  const project = await mkdtemp(join(tmpdir(), "swarch-text-"));
  try {
    await cp(fixture, project, { recursive: true });
    const path = join(project, "architecture/system.sg");
    await writeFile(path, unmappedVersion(await readFile(path, "utf8")));
    const result = spawnSync(process.execPath,
      [cli, "check", "--project", project, "--model", "architecture", "--format", "text",
        "--unmodeled", "off", "--cross-boundary", "off"], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.ok(result.stdout.includes("assurance indeterminate"), result.stdout);
    assert.ok(!result.stdout.includes("Conformance: passed"), result.stdout);
    assert.ok(result.stdout.includes("evidence is partial"), result.stdout);
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

function unmappedVersion(original) {
  return original
    .replaceAll('  source path "src/greet.ts"\n', "")
    .replaceAll('    source symbol "greet"\n', "");
}

test("--require-coverage verified passes a fully-verified model", async () => {
  const project = await mkdtemp(join(tmpdir(), "swarch-coverage-verified-"));
  try {
    await cp(fixture, project, { recursive: true });
    // The committed fixture is fully mapped and fully verified: the strict tier
    // must accept it, not only fail weaker models.
    const strictResult = run(project, "--unmodeled", "error", "--cross-boundary", "error",
      "--require-coverage", "verified");
    assert.equal(strictResult.status, 0, strictResult.stdout + strictResult.stderr);
    const output = JSON.parse(strictResult.stdout);
    assert.equal(output.assurance.level, "fully-verified");
    assert.ok(!output.diagnostics.some(d => d.code === "policy.coverage_gate"),
      JSON.stringify(output.diagnostics));
    // The same run in text mode states the evidence level without the partial warning.
    const textResult = spawnSync(process.execPath,
      [cli, "check", "--project", project, "--model", "architecture", "--format", "text",
        "--unmodeled", "error", "--cross-boundary", "error",
        "--require-coverage", "verified"], { encoding: "utf8" });
    assert.equal(textResult.status, 0, textResult.stdout + textResult.stderr);
    assert.ok(textResult.stdout.includes("assurance fully verified"), textResult.stdout);
    assert.ok(!textResult.stdout.includes("evidence is partial"), textResult.stdout);
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});
