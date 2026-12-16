import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { evidenceStatus, reachable } from "../scripts/forgeos.mjs";

test("local path traversal respects kind, cycles and conditional declarations", () => {
  const packages = new Map([
    ["a", { dependencies: [{ to: "b", kind: "normal" }, { to: "c", kind: "build" }] }],
    ["b", { dependencies: [{ to: "a", kind: "normal" }, { to: "c", kind: "dev" }] }],
    ["c", { dependencies: [] }],
  ]);
  assert.equal(reachable(packages, "a").has("c"), false);
  packages.get("b").dependencies.push({ to: "c", kind: "normal", optional: true, target: "cfg(unix)" });
  const path = reachable(packages, "a").get("c");
  assert.equal(path.length, 2);
  assert.equal(path[1].target, "cfg(unix)");
});

test("behavioral records require the exact clean revision", () => {
  const revision = "a".repeat(40);
  const record = { revision, scenario: "AT-003", result: "passed", artifact: "run.log" };
  const sha256 = "b".repeat(64);
  assert.equal(evidenceStatus({ ...record, revision: sha256 }, sha256, false).status, "passed");
  assert.throws(() => evidenceStatus(null, revision, false));
  assert.equal(evidenceStatus(undefined, revision, false).status, "missing");
  assert.equal(evidenceStatus(record, revision, false).status, "passed");
  assert.equal(evidenceStatus(record, revision, true).status, "stale");
  assert.equal(evidenceStatus(record, "b".repeat(40), false).status, "stale");
  assert.equal(evidenceStatus({ ...record, result: "failed" }, revision, false).status, "failed");
  assert.throws(() => evidenceStatus({ ...record, scenario: "AT-030" }, revision, false));
});

const cargo = spawnSync("cargo", ["--version"]).status === 0;
test("ForgeOS CLI analyzes a Cargo workspace and excluded app", { skip: !cargo && !process.env.SWARCH_REQUIRE_CARGO }, async t => {
  const root = mkdtempSync(join(tmpdir(), "forgeos-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function write(path, data) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), data);
  }
  const git = (...args) => execFileSync("git", ["-C", root, ...args]);
  const run = (status, ...args) => {
    const r = spawnSync(process.execPath, ["scripts/swarch.mjs", "forgeos", ...args, "--project", root], { encoding: "utf8" });
    assert.equal(r.status, status, r.stderr);
    return status === 2 ? r.stderr : args.includes("html") ? r.stdout : JSON.parse(r.stdout);
  };
  write("Cargo.toml", '[workspace]\nmembers=["crates/*","apps/unit-converter"]\nexclude=["apps/expense-tracker"]\nresolver="2"');
  function pkg(dir, deps = "") {
    write(dir + "/Cargo.toml", `[package]\nname="${dir.split("/")[1]}"\nversion="0.1.0"\nedition="2021"\n${deps}`);
    write(dir + "/src/lib.rs", "");
  }
  for (const id of ["developer", "validator", "shell", "trust", "sandbox", "extra"]) pkg("crates/forgeos-" + id);
  pkg("apps/unit-converter");
  pkg("apps/expense-tracker");
  const runtime = "crates/forgeos-runtime";
  const developer = 'alias = { package="forgeos-developer", path="../forgeos-developer" }';
  pkg(runtime, "[dev-dependencies]\n" + developer);
  const ids = ["RUN-001","UI-002","VAL-004","APP-011","INV-003","INV-004","INV-010"];
  const catalog = ids.map(id => {
    const fields = { id, statement: "Test <script>", verification: "AT-003" };
    const hash = createHash("sha256").update(JSON.stringify(fields)).digest("hex");
    return `[[requirement]]\nid="${id}"\nstatement="Test <script>"\nverification="AT-003"\nrevision=1\nsha256="${hash}"\n`;
  }).join("");
  const path = "specifications/requirements/test.toml";
  write(path, catalog);
  git("init", "-q");
  const commit = () => {
    git("add", ".");
    git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-qm", "fixture");
  };
  commit();
  const report = run(0, "context");
  assert.equal(report.packages.length, 9);
  assert.deepEqual(report.unmapped, ["crates/forgeos-extra/Cargo.toml"]);
  assert.equal(report.scenario.evidence.status, "missing");
  assert.equal(run(0, "context", "@runtime").focus.requirements[0].id, "RUN-001");
  const {exercise}=await import("../benchmark/performance.mjs");
  const {loadProject}=await import("../scripts/context.mjs");
  await exercise(root,loadProject({project:root}),[
    {mode:"context",target:"@runtime"},
    {mode:"constraints",target:"@shell"},
    {mode:"brief",target:"Review runtime dependencies"}
  ]);
  const html = run(0, "impact", "--format", "html");
  assert.match(html, /href="#runtime"/);
  assert.match(html, /Test &lt;script&gt;/);
  write("notes.md", "unrelated");
  assert.deepEqual(run(0, "impact").impact.scenarios, []);
  commit();
  write(runtime + "/src/lib.rs", "// edit");
  assert.deepEqual(run(0, "impact").impact.scenarios, ["AT-003"]);
  const review = ["review", "--base", "HEAD^", "--head", "HEAD"];
  assert.match(run(2, ...review), /clean checkout/);
  commit();
  assert.deepEqual(run(0, ...review).impact.requirements, ["RUN-001"]);
  pkg(runtime, "[dependencies]\n" + developer);
  assert.equal(run(1, "impact").checks.find(c => c.from === "runtime").path.length, 1);
  pkg(runtime, '[dependencies]\nforgeos-extra={path="../forgeos-extra"}');
  pkg("crates/forgeos-extra", "[dependencies]\n" + developer);
  assert.equal(run(1, "impact").checks.find(c => c.from === "runtime").path.length, 2);
  write(path, catalog.replace("Test", "Changed"));
  assert.match(run(2, "impact"), /Invalid or duplicate/);
});
