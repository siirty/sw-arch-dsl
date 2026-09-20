import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { listContractObligations, listTestObligations, parseModel } from "../dist/src/index.js";

const path = "examples/invitation-contracts.sg";
const source = await readFile(new URL(`../${path}`, import.meta.url), "utf8");
const parsed = parseModel([{ path, content: source }]);
assert.equal(parsed.ok, true, parsed.ok ? "" : JSON.stringify(parsed.diagnostics));

test("four invitation requirements become stable test obligations with provenance", () => {
  const obligations = listTestObligations(parsed.model);
  assert.deepEqual(obligations.map(o => o.id), [
    "accepted-rejected", "membership-belongs-to-invitee", "no-unrelated-mail", "pending-required",
  ]);
  assert.deepEqual(obligations.map(o => o.kind), ["failure", "postcondition", "forbidden_effect", "precondition"]);
  assert.ok(obligations.every(o => o.entityId === "accept-invitation" && o.status === "unverified" &&
    o.verificationClass === "test-required" && o.verification.language === "invitation-checks/v0" &&
    o.modelLocation.file === path));
  assert.deepEqual(listContractObligations(parsed.model), obligations);
});

test("verification classes remain distinct and independent of author order", () => {
  const a = parseModel([{ path: "a.sg", content: `function f @f {
    contract invariant @z "Invariant" { verify documentation }
    contract side_effect @c "Writes state" { verify runtime "runtime/v1" "write_observed" }
    contract postcondition @b "Returns result" { verify static "static/v1" "result_shape" }
    contract failure @a "Rejects invalid" { verify test "test/v1" "rejects_invalid" }
  }` }]);
  assert.equal(a.ok, true);
  const obligations = listContractObligations(a.model);
  assert.deepEqual(obligations.map(o => [o.id, o.verificationClass, o.status]), [
    ["a", "test-required", "unverified"], ["b", "static", "unverified"], ["c", "runtime/property", "unverified"],
  ]);
  assert.deepEqual(listTestObligations(a.model).map(o => o.id), ["a"]);
  assert.deepEqual(listContractObligations({ ...a.model, entities: [...a.model.entities].reverse() }), obligations);
});

test("the CLI emits obligations without TypeScript discovery and rejects invalid models", () => {
  const cli = new URL("../scripts/swarch.mjs", import.meta.url).pathname;
  const run = model => spawnSync(process.execPath, [cli, "obligations", "--project", ".", "--model", model, "--format", "json"], { encoding: "utf8" });
  const valid = run(path);
  assert.equal(valid.status, 0, valid.stderr);
  const output = JSON.parse(valid.stdout);
  assert.equal(output.ok, true);
  assert.equal(output.obligations.length, 4);
  assert.ok(output.obligations.every(o => o.status === "unverified"));
  const invalid = run("examples/invitation-flow.sg"); // Needs invitation-types.sg as well.
  assert.equal(invalid.status, 2);
  assert.equal(JSON.parse(invalid.stdout).ok, false);
});
