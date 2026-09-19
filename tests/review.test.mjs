import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { diffModels, parseModel, projectReview } from "../dist/src/index.js";
import { serveViewer } from "../scripts/view.mjs";

const baseModel = `module App @app {
  source path "src"
  function process @process {
    source symbol "process"
    doc "Normalize input."
  }
  type Old @old
}
@process -> @old : uses @dependency
flow process_request @flow {
  actor Client @client
  step @start Client
  interact @request Client -> @process : "submit input"
  outcome completed @done
}`;
const headModel = `module App @app {
  source path "src"
  function process @process {
    source symbol "process"
    doc "Normalize and uppercase input."
  }
  function missing @missing {
    source symbol "missing"
  }
  type New @new
}
@process -> @new : uses @dependency
flow process_request @flow {
  actor Client @client
  step @start Client
  interact @request Client -> @process : "submit and normalize input"
  outcome completed @done
}`;
function git(root, ...args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function parsed(text) {
  const result = parseModel([{ path: "architecture/model.sg", content: text }]);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  return result.model;
}

test("review maps stable-ID changes to the correct revision and collapsed ancestors", () => {
  const before = parsed(baseModel), after = parsed(headModel);
  const diff = diffModels(before, after);
  const base = projectReview(before, diff, "base"), head = projectReview(after, diff, "head");
  assert.equal(base.nodes.get("old"), "removed");
  assert.equal(head.nodes.get("new"), "added");
  assert.equal(head.nodes.get("process"), "modified");
  assert.equal(head.nodes.has("old"), false);
  assert.equal(head.relationships.get("dependency"), "modified");
  assert.equal(head.related.has("new"), true);
  assert.ok(head.descendants.get("app") >= 2);
  assert.deepEqual(diff.flows[0].affectedStepIds, ["request"]);
});

test("review endpoint joins semantic diff, head conformance and source under the same commits", async () => {
  const root = await mkdtemp(join(tmpdir(), "swarch-review-"));
  let server;
  try {
    await mkdir(join(root, "architecture"));
    await mkdir(join(root, "src"));
    await writeFile(join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, target: "ES2022" }, include: ["src/**/*.ts"] }));
    await writeFile(join(root, "architecture/model.sg"), baseModel);
    await writeFile(join(root, "src/api.ts"), 'export function process(input: string) { return input.trim(); }\n');
    git(root, "init", "-q");
    git(root, "config", "user.email", "test@example.org");
    git(root, "config", "user.name", "Test");
    git(root, "add", "."); git(root, "commit", "-qm", "base");
    const base = git(root, "rev-parse", "HEAD");
    await writeFile(join(root, "architecture/model.sg"), headModel);
    await writeFile(join(root, "src/api.ts"), 'export function process(input: string) { return input.trim().toUpperCase(); }\n');
    git(root, "add", "."); git(root, "commit", "-qm", "head");
    const head = git(root, "rev-parse", "HEAD");
    server = await serveViewer(["--project", root, "--model", "architecture", "--base", base, "--head", head]);
    const url = `http://127.0.0.1:${server.address().port}`;
    const [reviewResponse, modelResponse, sourceResponse, staleResponse, projectionResponse] = await Promise.all([
      fetch(`${url}/review.json`), fetch(`${url}/model.json`), fetch(`${url}/source?id=process`),
      fetch(`${url}/source?id=missing`), fetch(`${url}/review-projection.js`),
    ]);
    assert.equal(reviewResponse.status, 200);
    const review = await reviewResponse.json();
    assert.equal(review.base, base);
    assert.equal(review.head, head);
    assert.equal(review.diff.entities.find(item => item.id === "old").change, "removed");
    assert.equal(review.diff.entities.find(item => item.id === "new").change, "added");
    assert.deepEqual(review.diff.flows[0].affectedStepIds, ["request"]);
    assert.equal(review.conformance.checks.find(item => item.subject === "missing").status, "fail");
    assert.equal(review.conformance.ok, false);
    assert.equal(review.baseModel.entities.some(item => item.id === "old"), true);
    assert.equal((await modelResponse.json()).entities.some(item => item.id === "new"), true);
    const source = await sourceResponse.json();
    assert.equal(source.review.base, base);
    assert.equal(source.review.head, head);
    assert.equal(source.review.status, "changed");
    assert.equal(staleResponse.status, 422);
    assert.equal((await staleResponse.json()).error.code, "conformance.mapping_missing");
    assert.match(await projectionResponse.text(), /function projectReview/);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
