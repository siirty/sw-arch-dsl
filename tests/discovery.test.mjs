import assert from "node:assert/strict";
import { mkdtemp, cp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { test } from "node:test";
import { discoverTypeScript } from "../dist/src/index.js";

const fixture = fileURLToPath(new URL("./fixtures/discovery/", import.meta.url));
const find = (graph, name, path) => graph.symbols.find(s => s.name === name && s.path === path);
const edge = (graph, kind, from, to) => graph.edges.some(e => e.kind === kind && e.from === from.id && e.to === to.id);

test("discovers deterministic declarations, signatures, imports, heritage and calls", () => {
  const first = discoverTypeScript(fixture);
  assert.equal(first.ok, true, JSON.stringify(first.diagnostics));
  const second = discoverTypeScript(fixture);
  assert.deepEqual(first, second);
  const graph = first.graph;
  const service = find(graph, "Service", "src/service.ts");
  const base = find(graph, "Base", "src/service.ts");
  const repository = find(graph, "Repository", "src/service.ts");
  const save = graph.symbols.find(s => s.name === "save" && s.symbols.join(".") === "Service.save");
  const run = find(graph, "run", "src/service.ts");
  const create = find(graph, "create", "src/service.ts");
  const start = find(graph, "start", "src/main.ts");
  const main = find(graph, "src/main.ts", "src/main.ts");
  const source = find(graph, "src/service.ts", "src/service.ts");
  const defaultFunction = find(graph, "default", "src/default.ts");
  assert.ok([service, base, repository, save, run, create, start, main, source].every(Boolean));
  assert.equal(defaultFunction.kind, "function");
  assert.equal(defaultFunction.exported, true);
  assert.equal(find(graph, "Result", "src/service.ts").kind, "type");
  assert.equal(find(graph, "Status", "src/service.ts").kind, "enum");
  assert.equal(save.kind, "method");
  assert.deepEqual(save.signatures.map(s => s.returns), ["boolean", "boolean"]);
  assert.deepEqual(save.signatures.map(s => s.parameters[0].type), ["string", "number"]);
  assert.deepEqual(save.signatures[0].parameters, [
    { name: "value", type: "string", optional: false, rest: false },
  ]);
  assert.equal(service.exported, true);
  assert.equal(save.exported, true);
  assert.equal(find(graph, "internal", "src/service.ts").exported, false);
  assert.ok(edge(graph, "extends", service, base));
  assert.ok(edge(graph, "implements", service, repository));
  assert.ok(edge(graph, "contains", service, save));
  assert.ok(edge(graph, "calls", save, run));
  assert.ok(edge(graph, "calls", create, save));
  assert.ok(edge(graph, "calls", start, create));
  assert.ok(edge(graph, "calls", start, defaultFunction));
  assert.deepEqual(graph.imports.filter(i => i.to).map(i => [i.from, i.to]),
    [[main.id, find(graph, "src/default.ts", "src/default.ts").id], [main.id, source.id], [main.id, source.id]]);
  assert.ok(graph.imports.some(i => i.specifier === "node:fs" && !i.to));
  assert.equal(save.location.file, "src/service.ts");
  assert.ok(save.location.end.offset > save.location.start.offset);
  assert.ok(graph.symbols.every(s => s.location.file === s.path));
});

test("renames change identity without changing unrelated symbol identities", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-discovery-"));
  try {
    await cp(fixture, temp, { recursive: true });
    const before = discoverTypeScript(temp);
    assert.equal(before.ok, true, JSON.stringify(before.diagnostics));
    const path = join(temp, "src/service.ts");
    const original = await readFile(path, "utf8");
    await writeFile(path, original.replaceAll("Service", "RenamedService"));
    const main = join(temp, "src/main.ts");
    await writeFile(main, (await readFile(main, "utf8")).replaceAll("Service", "RenamedService"));
    const after = discoverTypeScript(temp);
    assert.equal(after.ok, true, JSON.stringify(after.diagnostics));
    assert.notEqual(find(before.graph, "Service", "src/service.ts").id,
      find(after.graph, "RenamedService", "src/service.ts").id);
    assert.equal(find(before.graph, "Repository", "src/service.ts").id,
      find(after.graph, "Repository", "src/service.ts").id);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("invalid project returns diagnostics instead of a partial graph", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-discovery-"));
  try {
    assert.equal(discoverTypeScript(temp).ok, false);
    await cp(fixture, temp, { recursive: true });
    await writeFile(join(temp, "src/service.ts"), "export const broken: string = 1;\n");
    const result = discoverTypeScript(temp);
    assert.equal(result.ok, false);
    assert.ok(result.diagnostics.some(d => d.code === "discovery.typescript" && d.location?.file === "src/service.ts"));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
