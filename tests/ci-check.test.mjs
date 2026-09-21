import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const fixture = fileURLToPath(new URL("./fixtures/ci-check/", import.meta.url));
const cli = fileURLToPath(new URL("../scripts/swarch.mjs", import.meta.url));
const run = (project, ...args) => spawnSync(process.execPath,
  [cli, "check", "--project", project, "--model", "architecture", "--format", "json",
    "--unmodeled", "error", "--cross-boundary", "error", ...args], { encoding: "utf8" });

test("CI command passes a complete fixture and reports stable JSON", () => {
  const result = run(fixture);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.schemaVersion, 2);
  assert.equal(output.ok, true);
  assert.equal(output.exitCode, 0);
  assert.deepEqual(output.obligations, []);
  assert.equal(output.assurance.level, "fully-verified");
  assert.ok(output.assurance.discoveredSourceFiles > 0);
  assert.equal(output.assurance.mappedEntities, output.assurance.mappableEntities);
  assert.ok(output.checks.some(c => c.subject === "greet" && c.code === "conformance.signature" &&
    c.status === "pass"));
});

test("CI command rejects drift with model and source coordinates", async () => {
  const project = await mkdtemp(join(tmpdir(), "swarch-ci-"));
  try {
    await cp(fixture, project, { recursive: true });
    const path = join(project, "architecture/system.sg");
    const original = await readFile(path, "utf8");
    await writeFile(path, original.replace("output @message: $string", "output @message: $boolean"));
    const result = run(project);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    const output = JSON.parse(result.stdout);
    const finding = output.diagnostics.find(d => d.code === "conformance.signature");
    assert.equal(finding.modelLocation.file, "architecture/system.sg");
    assert.equal(finding.sourceLocation.file, "src/greet.ts");
    assert.equal(finding.status, "fail");
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test("required test obligations fail without evidence and remain unverified", async () => {
  const project = await mkdtemp(join(tmpdir(), "swarch-ci-"));
  try {
    await cp(fixture, project, { recursive: true });
    const path = join(project, "architecture/system.sg");
    const original = await readFile(path, "utf8");
    await writeFile(path, original.replace("output @message: $string",
      `output @message: $string
    contract postcondition @greeting-result "Returns a greeting." {
      verify test "greeting/v0" "greets_user"
    }`));
    const defaultResult = run(project);
    assert.equal(defaultResult.status, 0, defaultResult.stdout + defaultResult.stderr);
    const strictResult = run(project, "--require-obligations", "test");
    assert.equal(strictResult.status, 1, strictResult.stdout + strictResult.stderr);
    const output = JSON.parse(strictResult.stdout);
    assert.equal(output.obligations[0].status, "unverified");
    assert.equal(output.obligations[0].required, true);
    const finding = output.diagnostics.find(d => d.subject === "greeting-result");
    assert.equal(finding.status, "unverified");
    assert.equal(finding.severity, "error");
    assert.equal(finding.modelLocation.file, "architecture/system.sg");
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});
