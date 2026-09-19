import assert from "node:assert/strict";
import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { diffModels, parseModel } from "../dist/src/index.js";

const execFile = promisify(execFileCallback);
const source = content => [{ path: "architecture/model.sg", content }];
function model(content) {
  const result = parseModel(source(content));
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  return result.model;
}

test("declaration reordering and model locations do not change the semantic diff", () => {
  const before = model('module A @a { class C @c { input x @i: $string } } class B @b B -> A : depends_on @edge');
  const after = parseModel([
    { path: "architecture/second.sg", content: "class B @b\n B -> A : depends_on @edge" },
    { path: "architecture/first.sg", content: "module A @a {\n class C @c { input x @i: $string }\n}" },
  ]);
  assert.equal(after.ok, true, JSON.stringify(after.diagnostics));
  const diff = diffModels(before, after.model);
  assert.deepEqual(diff, { schemaVersion: "0", entities: [], relationships: [], forbiddenRelationships: [], flows: [], containmentMoves: [] });
});

test("stable identities classify rename, containment move and relationship edit independently", () => {
  const before = model("module A @a { class Old @child } module B @b class Target @target A -> Target : uses @dependency");
  const after = model("module A @a module B @b { class New @child } class Target @target B -> Target : uses @dependency");
  const diff = diffModels(before, after);
  assert.deepEqual(diff.entities.map(change => [change.id, change.fields]), [["child", ["name"]]]);
  assert.deepEqual(diff.containmentMoves, [{ entityId: "child", fromParent: "a", toParent: "b" }]);
  assert.deepEqual(diff.relationships.map(change => [change.id, change.fields]), [
    ["contains:child", ["from"]], ["dependency", ["from"]],
  ]);
  assert.ok(diff.relationships.every(change => change.documentationOnly === false));
});

test("a root move and ID replacement remain explicit rather than inferred from names", () => {
  const before = model("module A @a { class C @old } class D @d");
  const after = model("module A @a class C @new class D @d");
  const diff = diffModels(before, after);
  assert.deepEqual(diff.entities.map(({ id, change }) => [id, change]), [["new", "added"], ["old", "removed"]]);
  assert.deepEqual(diff.relationships.map(({ id, change }) => [id, change]), [["contains:old", "removed"]]);
  assert.deepEqual(diff.containmentMoves, []);
  const moved = diffModels(before, model("module A @a class C @old class D @d"));
  assert.deepEqual(moved.containmentMoves, [{ entityId: "old", fromParent: "a" }]);
});

test("documentation changes are distinct from source, signature, and contract changes", () => {
  const before = model('class C @c { doc "Old" source path "src/c.ts" input x @i: $string decision @why "Reason" { because "Old rationale" } contract invariant @rule "Always" { verify documentation } }');
  const prose = model('class C @c { doc "New" source path "src/c.ts" input x @i: $string { doc "Input docs" } decision @why "Reason" { because "New rationale" } contract invariant @rule "Always" { verify documentation } }');
  assert.deepEqual(diffModels(before, prose).entities.map(change => [change.fields, change.documentationOnly]), [
    [["documentation", "decisions"], true],
  ]);
  const changed = model('class C @c { doc "New" source path "src/d.ts" input x @i: $integer decision @why "Reason" { because "New rationale" } contract invariant @rule "Sometimes" { verify documentation } }');
  assert.deepEqual(diffModels(before, changed).entities[0].fields,
    ["source", "inputs", "documentation", "decisions", "contracts"]);
  assert.equal(diffModels(before, changed).entities[0].documentationOnly, false);
});

test("signature order, forbidden edges, and named flow additions are independent changes", () => {
  const before = model("class A @a { input first @first: $string input second @second: $integer } class B @b forbid A -> B : depends_on @rule");
  const after = model("class A @a { input second @second: $integer input first @first: $string } class B @b flow scenario @flow { step @start A } A -> B : depends_on @dependency");
  const diff = diffModels(before, after);
  assert.deepEqual(diff.entities.map(({ id, fields }) => [id, fields]), [["a", ["inputs"]]]);
  assert.deepEqual(diff.forbiddenRelationships.map(({ id, change }) => [id, change]), [["rule", "removed"]]);
  assert.deepEqual(diff.relationships.map(({ id, change }) => [id, change]), [["dependency", "added"]]);
  assert.deepEqual(diff.flows.map(({ id, change }) => [id, change]), [["flow", "added"]]);
});

test("flow changes identify nested path, branch order, and interaction edits", () => {
  const prelude = "class A @a class B @b ";
  const before = model(prelude + 'flow scenario @flow { step @start A choice @choice { branch yes @yes when "yes" { interact @send A -> B : "send" outcome done @done } branch no @no otherwise { step @other B } } }');
  const after = model(prelude + 'flow renamed @flow { step @start A choice @choice { branch no @no otherwise { step @other B } branch yes @yes when "yes" { interact @send A -> B : "retry" outcome done @done } } }');
  const [change] = diffModels(before, after).flows;
  assert.deepEqual(change.fields, ["name", "steps"]);
  assert.deepEqual(change.affectedStepIds, ["choice", "no", "send", "yes"]);
  assert.equal(change.documentationOnly, false);
});

test("Git CLI parses both committed revisions and reports invalid models", async t => {
  const root = await mkdtemp(join(tmpdir(), "swarch-diff-"));
  t.after(async () => { const { rm } = await import("node:fs/promises"); await rm(root, { recursive: true, force: true }); });
  const git = async (...args) => (await execFile("git", args, { cwd: root })).stdout.trim();
  await git("init", "-q");
  await git("config", "user.name", "Test");
  await git("config", "user.email", "test@example.com");
  await mkdir(join(root, "architecture"));
  const file = join(root, "architecture", "model.sg");
  await writeFile(file, "class Old @class\n");
  await git("add", "architecture/model.sg");
  await git("commit", "-qm", "base");
  const base = await git("rev-parse", "HEAD");
  await writeFile(file, "class New @class\n");
  await git("commit", "-qam", "head");
  const cli = resolve("scripts/swarch.mjs");
  const args = [cli, "diff", "--project", root, "--model", "architecture", "--base", base, "--head", "HEAD"];
  const result = JSON.parse((await execFile(process.execPath, args)).stdout);
  assert.equal(result.base, base);
  assert.deepEqual(result.diff.entities.map(change => [change.id, change.fields]), [["class", ["name"]]]);

  await writeFile(file, "class Broken @class { input x @x: Missing }");
  await git("commit", "-qam", "invalid");
  const failure = await execFile(process.execPath, args).catch(error => error);
  assert.equal(failure.code, 2);
  const output = JSON.parse(failure.stdout);
  assert.equal(output.error, "diff.input");
  assert.equal(output.diagnostics[0].code, "semantic.unknown_node");
  assert.equal(output.diagnostics[0].location.file, "architecture/model.sg");
});
