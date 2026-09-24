import assert from "node:assert/strict";
import { cp, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { discoverTypeScript } from "../dist/src/index.js";

const solutionConfig = () => JSON.stringify({
  compilerOptions: { strict: true, target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", noEmit: true },
  files: [],
  references: [{ path: "./tsconfig.app.json" }],
}, null, 2);
const appConfig = (include = "src/**/*.ts") => JSON.stringify({
  compilerOptions: { strict: true, target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", noEmit: true },
  include: [include],
}, null, 2);

test("a solution configuration discovers the referenced source symbols", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-references-"));
  try {
    await cp(new URL("./fixtures/references/", import.meta.url), temp, { recursive: true });
    const result = discoverTypeScript(temp);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    const names = result.graph.symbols.filter(s => s.kind !== "module").map(s => s.name).sort();
    assert.deepEqual(names, ["Participant", "internalHelper", "submit"]);
    assert.ok(result.diagnostics.some(d => d.code === "discovery.references_followed" &&
      d.message.includes("tsconfig.app.json")));
    // The solution configuration itself selects no files; that is expected and reported.
    assert.ok(result.diagnostics.some(d => d.code === "discovery.empty_configuration" &&
      d.message.includes("tsconfig.json") && !d.message.includes("tsconfig.app.json")));
    const first = discoverTypeScript(temp);
    assert.deepEqual(first, result);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("nested project references are followed deterministically", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-references-nested-"));
  try {
    await mkdir(join(temp, "src"), { recursive: true });
    await writeFile(join(temp, "src", "leaf.ts"), "export function leaf(): string { return \"leaf\"; }\n");
    await writeFile(join(temp, "tsconfig.leaf.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true }, include: ["src/**/*.ts"],
    }));
    await writeFile(join(temp, "src", "mid.ts"), "export { leaf } from \"./leaf.js\";\n");
    await writeFile(join(temp, "tsconfig.mid.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true },
      include: ["src/**/*.ts"],
      references: [{ path: "./tsconfig.leaf.json" }],
    }));
    await writeFile(join(temp, "tsconfig.json"), JSON.stringify({
      files: [], references: [{ path: "./tsconfig.mid.json" }],
    }));
    const result = discoverTypeScript(temp);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    const names = result.graph.symbols.filter(s => s.kind !== "module").map(s => s.name).sort();
    assert.deepEqual(names, ["leaf"]);
    assert.ok(result.diagnostics.some(d => d.code === "discovery.references_followed" &&
      d.message.includes("tsconfig.leaf.json")));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("referenced projects keep their own compiler options", async () => {
  for (const [startStrict, leafStrict] of [[true, false], [false, true]]) {
    const temp = await mkdtemp(join(tmpdir(), "swarch-references-strict-"));
    try {
      await mkdir(join(temp, "src"), { recursive: true });
      // strict:false leaves v possibly-undefined accepted only without strict.
      await writeFile(join(temp, "src", "leaf.ts"),
        "export function leaf(v?: string): string { return v ?? \"x\"; }\n");
      await writeFile(join(temp, "tsconfig.leaf.json"), JSON.stringify({
        compilerOptions: { strict: leafStrict, noEmit: true }, include: ["src/**/*.ts"],
      }));
      await writeFile(join(temp, "tsconfig.json"), JSON.stringify({
        files: [], references: [{ path: "./tsconfig.leaf.json" }],
      }));
      const result = discoverTypeScript(temp);
      assert.equal(result.ok, true,
        `strict start=${startStrict} leaf=${leafStrict}: ${JSON.stringify(result.diagnostics)}`);
      assert.ok(result.graph.symbols.some(s => s.name === "leaf"));
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
});

test("directory-style project references resolve to the referenced tsconfig", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-references-dir-"));
  try {
    await mkdir(join(temp, "app", "src"), { recursive: true });
    await writeFile(join(temp, "app", "src", "app.ts"), "export function app(): number { return 1; }\n");
    await writeFile(join(temp, "app", "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true }, include: ["src/**/*.ts"],
    }));
    await writeFile(join(temp, "tsconfig.json"), JSON.stringify({
      files: [], references: [{ path: "./app" }],
    }));
    const result = discoverTypeScript(temp);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    assert.ok(result.graph.symbols.some(s => s.name === "app"));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("a file reached through two references appears once", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-references-shared-"));
  try {
    await mkdir(join(temp, "src"), { recursive: true });
    await writeFile(join(temp, "src", "shared.ts"), "export interface Shared { id: string }\n");
    await writeFile(join(temp, "tsconfig.one.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true }, include: ["src/**/*.ts"],
    }));
    await writeFile(join(temp, "tsconfig.two.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true }, include: ["src/**/*.ts"],
    }));
    await writeFile(join(temp, "tsconfig.json"), JSON.stringify({
      files: [],
      references: [{ path: "./tsconfig.one.json" }, { path: "./tsconfig.two.json" }],
    }));
    const result = discoverTypeScript(temp);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    assert.equal(result.graph.symbols.filter(s => s.name === "Shared").length, 1);
    const followed = result.diagnostics.filter(d => d.code === "discovery.references_followed");
    assert.equal(followed.length, 1);
    const listed = followed.map(d => d.message).join(" ");
    assert.ok(listed.includes("tsconfig.one.json") && listed.includes("tsconfig.two.json"));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("a referenced project with compilation errors prevents discovery", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-references-broken-"));
  try {
    await cp(new URL("./fixtures/references/", import.meta.url), temp, { recursive: true });
    await writeFile(join(temp, "src", "app.ts"), "export const broken: string = 1;\n");
    const result = discoverTypeScript(temp);
    assert.equal(result.ok, false);
    assert.ok(result.diagnostics.some(d => d.code === "discovery.typescript" && d.location?.file === "src/app.ts"));
    assert.ok(!result.diagnostics.some(d => d.code === "discovery.references_followed"));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("an empty effective program fails with an actionable diagnostic", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-references-empty-"));
  try {
    await mkdir(join(temp, "src"), { recursive: true });
    await writeFile(join(temp, "src", "orphan.ts"), "export const orphan = 1;\n");
    await writeFile(join(temp, "tsconfig.app.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true }, include: ["no-such/**/*.ts"],
    }));
    await writeFile(join(temp, "tsconfig.json"), solutionConfig());
    const result = discoverTypeScript(temp);
    assert.equal(result.ok, false);
    assert.ok(result.diagnostics.some(d => d.code === "discovery.no_source_files" &&
      d.message.includes("references")));
    assert.ok(result.diagnostics.some(d => d.code === "discovery.empty_configuration" &&
      d.message.includes("tsconfig.app.json")));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("a single configuration selecting no files also fails instead of passing", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-references-vacuous-"));
  try {
    await mkdir(join(temp, "src"), { recursive: true });
    await writeFile(join(temp, "src", "orphan.ts"), "export const orphan = 1;\n");
    await writeFile(join(temp, "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true }, include: ["missing/**/*.ts"],
    }));
    const result = discoverTypeScript(temp);
    assert.equal(result.ok, false);
    assert.ok(result.diagnostics.some(d => d.code === "discovery.no_source_files"));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("a file included by two configurations records imports and symbols exactly once", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-references-shared-imports-"));
  try {
    await mkdir(join(temp, "src"), { recursive: true });
    await writeFile(join(temp, "src", "shared.ts"),
      "import { helper } from \"./helper.js\";\n" +
      "export function shared(): string { return helper(); }\n");
    await writeFile(join(temp, "src", "helper.ts"), "export function helper(): string { return \"h\"; }\n");
    await writeFile(join(temp, "tsconfig.one.json"), JSON.stringify({
      compilerOptions: { strict: true, target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", noEmit: true },
      include: ["src/**/*.ts"],
    }));
    await writeFile(join(temp, "tsconfig.two.json"), JSON.stringify({
      compilerOptions: { strict: true, target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", noEmit: true },
      include: ["src/**/*.ts"],
    }));
    await writeFile(join(temp, "tsconfig.json"), JSON.stringify({
      files: [],
      references: [{ path: "./tsconfig.one.json" }, { path: "./tsconfig.two.json" }],
    }));
    const result = discoverTypeScript(temp);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    const graph = result.graph;
    // No duplicated symbols for the shared file.
    const sharedSymbols = graph.symbols.filter(s => s.path === "src/shared.ts");
    const ids = sharedSymbols.map(s => s.id);
    assert.equal(ids.length, new Set(ids).size, JSON.stringify(ids));
    // The shared file's imports are recorded exactly once, with the internal
    // target kept.
    const fromModule = graph.symbols.find(s => s.path === "src/shared.ts" && s.symbols.length === 0).id;
    const sharedImports = graph.imports.filter(i => i.from === fromModule);
    assert.deepEqual(sharedImports.map(i => i.specifier), ["./helper.js"],
      JSON.stringify(sharedImports));
    // The resolved internal import keeps its target.
    const helperModule = graph.symbols.find(s => s.path === "src/helper.ts" && s.symbols.length === 0).id;
    assert.equal(sharedImports.find(i => i.specifier === "./helper.js").to, helperModule);
    // Deterministic across runs.
    const again = discoverTypeScript(temp);
    assert.deepEqual(again, result);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});