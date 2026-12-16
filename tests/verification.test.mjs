import { test } from "node:test";
import assert from "node:assert/strict";
import {
  flows,
  bindFlows,
  evaluate,
  parseCargo,
  traceImpact,
} from "../scripts/verification.mjs";
test("playback follows modeled alternatives and missing sources remain visible", () => {
  const declared = bindFlows([]);
  assert.equal(declared.length, 4);
  assert.ok(
    declared.every((f) => f.missing.length > 0 && f.origin === "declared"),
  );
  const replay = declared.find((f) => f.id === "replay");
  assert.equal(replay.paths.conflict.at(-1).state, "Conflict");
  assert.ok(!replay.paths.retry.some((s) => s.state === "Running"));
  assert.equal(replay.paths.fresh.at(-1).state, "Completed");
});
test("cargo imports require exact unique results", () => {
  assert.equal(parseCargo("test x ... ok", "x"), "passed");
  assert.equal(parseCargo("test x ... FAILED", "x"), "failed");
  assert.throws(() => parseCargo("test xx ... ok", "x"));
  assert.throws(() => parseCargo("test x ... ok\ntest x ... FAILED", "x"));
});
test("only current matching results verify mapped test execution", () => {
  const test = flows[0].test,
    revision = "a".repeat(40);
  const req = {
    id: "RUN-011",
    sha256: "b".repeat(64),
    revision: 1,
    components: ["runtime"],
  };
  const record = {
    test,
    revision,
    result: "passed",
    artifact: "c".repeat(64),
    requirements: [req],
  };
  const state = (records, dirty = false, missing = []) =>
    evaluate(req, [{ ...flows[0], requirements: [req.id], missing }], records, {
      revision,
      dirty,
    });
  assert.equal(state([]), "missing");
  assert.equal(state([record]), "passed");
  assert.equal(state([record], true), "stale");
  assert.equal(state([{ ...record, revision: "d".repeat(40) }]), "stale");
  assert.equal(state([{ ...record, result: "failed" }]), "failed");
  assert.equal(state([record], false, ["missing"]), "indeterminate");
});
test("reverse impact keeps shortest production witness and ignores dev-only consumers", () => {
  const packages = [
    {
      manifest: "a/Cargo.toml",
      dependencies: [{ to: "b/Cargo.toml", kind: "normal" }],
    },
    { manifest: "b/Cargo.toml", dependencies: [] },
    {
      manifest: "c/Cargo.toml",
      dependencies: [{ to: "a/Cargo.toml", kind: "dev" }],
    },
  ];
  const paths = traceImpact(packages, ["b/src/lib.rs"]);
  assert.deepEqual(paths.get("a/Cargo.toml"), [
    "b/src/lib.rs",
    "b/Cargo.toml",
    "a/Cargo.toml",
  ]);
  assert.equal(paths.has("c/Cargo.toml"), false);
  assert.equal(traceImpact(packages, ["README.md"]).size, 0);
});
import { readRecords } from "../scripts/verification.mjs";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
test("import requires a matching log and observed result", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "evidence-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "records");
  const log = "test " + flows[0].test + " ... FAILED";
  const row = {
    test: flows[0].test,
    result: "failed",
    revision: "a".repeat(40),
    requirements: [{ id: "RUN-011", revision: 1, sha256: "b".repeat(64) }],
    artifact: createHash("sha256").update(log).digest("hex"),
  };
  writeFileSync(file, JSON.stringify([row]));
  assert.throws(() => readRecords(file));
  writeFileSync(file + "." + row.artifact + ".log", log);
  assert.equal(readRecords(file)[0].result, "failed");
  writeFileSync(file, JSON.stringify([{ ...row, result: "passed" }]));
  assert.throws(() => readRecords(file), /Log/);
});
