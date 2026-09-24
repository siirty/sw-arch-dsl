import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { parseModel } from "../dist/src/index.js";
import { createSourceResolver, findDeclaration } from "../scripts/source.mjs";
import { serveViewer } from "../scripts/view.mjs";

const modelText = `module Api @api {
  source path "src/service.ts"
  class Service @service {
    source symbol "Service"
    method run @run { source symbol "run" }
  }
  function create @create { source symbol "create" }
}`;
const baseCode = `export class Service {
  run(value: string): string {
    return value.trim();
  }
}
export function create(): Service {
  return new Service();
}
export function unrelated(): number { return 1; }
`;
const headCode = baseCode.replace("return value.trim();", "return value.trim().toUpperCase();")
  .replace("return 1;", "return 2;");
const run = (root, ...args) => {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "swarch-drilldown-"));
  await mkdir(join(root, "src"));
  await mkdir(join(root, "architecture"));
  await writeFile(join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022", strict: true }, include: ["src/**/*.ts"] }));
  await writeFile(join(root, "architecture/model.sg"), modelText);
  await writeFile(join(root, "src/service.ts"), baseCode);
  run(root, "init", "-q");
  run(root, "config", "user.email", "test@example.org");
  run(root, "config", "user.name", "Test");
  run(root, "add", ".");
  run(root, "commit", "-qm", "base");
  const base = run(root, "rev-parse", "HEAD");
  await writeFile(join(root, "src/service.ts"), headCode);
  run(root, "add", ".");
  run(root, "commit", "-qm", "head");
  return { root, base, head: run(root, "rev-parse", "HEAD") };
}
function model(text = modelText) {
  const parsed = parseModel([{ path: "architecture/model.sg", content: text }]);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
  return parsed.model;
}

test("mapped class, method and function open their exact source range; missing mappings report conformance errors", async () => {
  const { root } = await fixture();
  try {
    const resolver = await createSourceResolver(root, model());
    for (const [id, kind] of [["service", "class"], ["run", "method"], ["create", "function"]]) {
      const source = await resolver.get(id);
      assert.equal(source.kind, kind, JSON.stringify(source));
      assert.equal(source.path, "src/service.ts");
      assert.ok(source.lines.length);
      assert.equal(source.lines[0].number, source.range.start.line);
    }
    const stale = await createSourceResolver(root, model(modelText.replace('source symbol "run"', 'source symbol "gone"')));
    assert.equal((await stale.get("run")).error.code, "conformance.mapping_missing");
    assert.equal((await resolver.get("unknown")).error.code, "source.unknown");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("review reports only changed lines inside the selected symbol, with base and head source positions", async () => {
  const { root, base, head } = await fixture();
  try {
    const resolver = await createSourceResolver(root, model(), { base, head, modelPath: "architecture" });
    const method = await resolver.get("run");
    assert.equal(method.review.status, "changed");
    assert.deepEqual(method.review.changes.map(change => change.type), ["removed", "added"]);
    assert.match(method.review.changes[1].content, /toUpperCase/);
    assert.equal((await resolver.get("create")).review.status, "unchanged");
    const service = await resolver.get("service");
    assert.equal(service.review.status, "changed");
    assert.equal(service.review.changes.length, 2);
    assert.deepEqual(service.review.baseRange, findDeclaration(baseCode, "src/service.ts", ["Service"], "class"));
    await writeFile(join(root, "src/service.ts"), "// uncommitted change\n" + headCode);
    await assert.rejects(createSourceResolver(root, model(), { base, head, modelPath: "architecture" }), /clean checkout/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("viewer serves source for a model node and rejects stale mappings over HTTP", async () => {
  const { root } = await fixture();
  let server;
  try {
    server = await serveViewer(["--project", root, "--model", "architecture", "--port", "0"]);
    const url = `http://127.0.0.1:${server.address().port}`;
    const [source, missing, app] = await Promise.all([
      fetch(`${url}/source?id=run`), fetch(`${url}/source?id=absent`), fetch(`${url}/app.mjs`),
    ]);
    assert.equal(source.status, 200);
    assert.equal((await source.json()).kind, "method");
    assert.equal(missing.status, 422);
    assert.equal((await missing.json()).error.code, "source.unknown");
    assert.match(await app.text(), /Back to model/);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test("review conformance carries an assurance summary with a merged level", async () => {
  const { root, base, head } = await fixture();
  try {
    const resolver = await createSourceResolver(root, model(), { base, head, modelPath: "architecture" });
    const levels = new Set(["fully-verified", "partial", "indeterminate", "failed", "invalid"]);
    const assurance = resolver.conformance.assurance;
    assert.ok(assurance, "successful discovery must carry an assurance summary");
    assert.ok(levels.has(assurance.level), `unexpected level ${assurance.level}`);
    assert.ok(!("assuranceLevel" in assurance), "level must be merged, not left as a sibling");
    // The same payload shape the viewer's review.json consumes.
    const review = JSON.stringify({ conformance: resolver.conformance });
    assert.ok(levels.has(JSON.parse(review).conformance.assurance.level));
    // Without review mode the resolver shape matches too.
    const plain = await createSourceResolver(root, model());
    assert.ok(levels.has(plain.conformance.assurance.level));
  } finally { await rm(root, { recursive: true, force: true }); }
});
