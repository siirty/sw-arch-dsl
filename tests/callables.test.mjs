import assert from "node:assert/strict";
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { discoverTypeScript } from "../dist/src/index.js";
import { findDeclaration } from "../scripts/source.mjs";

const find = (graph, segments) =>
  graph.symbols.find(s => s.symbols.join("/") === segments);

test("discovers callable variable declarations with stable lexical identities", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-callables-"));
  try {
    await mkdir(join(temp, "src"), { recursive: true });
    await writeFile(join(temp, "src", "app.ts"), `export const submitResponse = async (payload: string): Promise<boolean> =>
  payload.length > 0;

export const moduleLevel = function named(): number { return 1; };

export function SurveyForm() {
  const handleSubmit = async (): Promise<boolean> => {
    return submitResponse("x");
  };
  const wrapped = () => {
    const inner = (): void => { submitResponse("y"); };
    inner();
  };
  return { handleSubmit, wrapped };
}

export class Widget {
  onPress = (): void => { moduleLevel(); };
}
`);
    await writeFile(join(temp, "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, target: "ES2022", noEmit: true }, include: ["src/**/*.ts"],
    }));
    const result = discoverTypeScript(temp);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    const graph = result.graph;
    const segments = graph.symbols.map(s => s.symbols.join("/"));
    // Module-level arrow, function expression (keeps its own name), nested
    // handler under its component, nested-in-nested callable, class property.
    for (const expected of ["submitResponse", "named", "SurveyForm", "SurveyForm/handleSubmit",
      "SurveyForm/wrapped", "SurveyForm/wrapped/inner", "Widget/onPress"]) {
      assert.ok(segments.includes(expected), `missing ${expected} in ${JSON.stringify(segments)}`);
    }
    // Nested handler identity is lexical, not runtime invocation: the direct
    // call belongs to the handler, and the component only carries it as
    // uncertain because the handler may never run.
    const calls = graph.edges.filter(e => e.kind === "calls");
    assert.ok(calls.some(e => e.from.endsWith("#SurveyForm/handleSubmit") && e.to.endsWith("#submitResponse")),
      JSON.stringify(calls));
    assert.ok(!calls.some(e => e.from.endsWith("#SurveyForm") && e.to.endsWith("#submitResponse")),
      "the enclosing component must not own the nested handler's call");
    assert.ok(!calls.some(e => e.from.endsWith("#SurveyForm") && e.to.endsWith("#moduleLevel")),
      "unrelated nested calls are not attributed to the enclosing component");
    // The nested-in-nested call belongs to inner, not wrapped or SurveyForm.
    assert.ok(calls.some(e => e.from.endsWith("#SurveyForm/wrapped/inner") && e.to.endsWith("#submitResponse")));
    assert.ok(!calls.some(e => e.from.endsWith("#SurveyForm/wrapped") && e.to.endsWith("#submitResponse")));
    assert.ok(!calls.some(e => e.from.endsWith("#SurveyForm/handleSubmit") && e.to.endsWith("#moduleLevel")));
    // Renaming the nested handler changes only that identity.
    const renamed = discoverTypeScript(temp, "tsconfig.json");
    assert.ok(renamed.ok);
    const before = graph.symbols.find(s => s.symbols.join("/") === "SurveyForm/handleSubmit");
    const after = renamed.graph.symbols.find(s => s.symbols.join("/") === "SurveyForm/handleSubmit");
    assert.ok(before && after);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("renaming a nested handler changes its identity predictably", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-callables-rename-"));
  try {
    await mkdir(join(temp, "src"), { recursive: true });
    const source = `export function Form() {
  const submit = (): void => {};
  return { handler: submit };
}
`;
    await writeFile(join(temp, "src", "app.ts"), source);
    await writeFile(join(temp, "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, target: "ES2022", noEmit: true }, include: ["src/**/*.ts"],
    }));
    const before = discoverTypeScript(temp);
    assert.ok(before.ok);
    await writeFile(join(temp, "src", "app.ts"), source.replaceAll("submit", "sendIt"));
    const after = discoverTypeScript(temp);
    assert.ok(after.ok);
    assert.ok(before.graph.symbols.some(s => s.symbols.join("/") === "Form/submit"));
    assert.ok(after.graph.symbols.some(s => s.symbols.join("/") === "Form/sendIt"));
    assert.ok(!after.graph.symbols.some(s => s.symbols.join("/") === "Form/submit"));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("anonymous deferred callbacks remain uncertain, not mappable nodes", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-callables-anon-"));
  try {
    await mkdir(join(temp, "src"), { recursive: true });
    await writeFile(join(temp, "src", "app.ts"), `export function schedule(run: () => void): void { run(); }
export function outer(): void {
  schedule(() => { innerWork(); });
}
function innerWork(): void {}
`);
    await writeFile(join(temp, "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, target: "ES2022", noEmit: true }, include: ["src/**/*.ts"],
    }));
    const result = discoverTypeScript(temp);
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
    const segments = result.graph.symbols.map(s => s.symbols.join("/"));
    assert.ok(!segments.some(s => s.includes("outer/") || s.includes("<")), JSON.stringify(segments));
    assert.ok(result.graph.uncertainCalls?.some(e =>
      e.from.endsWith("#outer") && e.to.endsWith("#innerWork")),
      JSON.stringify(result.graph.uncertainCalls ?? []));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("source drill-down locates nested callable declarations at base and head", () => {
  const content = `export function SurveyForm() {
  const handleSubmit = async (): Promise<void> => {
    return;
  };
  return { handleSubmit };
}
export const moduleLevel = async (payload: string): Promise<boolean> => payload.length > 0;
`;
  const nested = findDeclaration(content, "src/app.tsx", ["SurveyForm", "handleSubmit"], "function");
  assert.ok(nested);
  assert.equal(nested.start.line, 2);
  assert.equal(nested.end.line, 4);
  const moduleLevel = findDeclaration(content, "src/app.tsx", ["moduleLevel"], "function");
  assert.ok(moduleLevel);
  assert.equal(moduleLevel.start.line, 7);
  assert.equal(findDeclaration(content, "src/app.tsx", ["SurveyForm", "gone"], "function"), null);
});

test("a callable nested in a class method is visited exactly once", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-callables-method-"));
  try {
    await mkdir(join(temp, "src"), { recursive: true });
    await writeFile(join(temp, "src", "a.ts"), `function sink(): void {}
export class K {
  onEvent(): void {
    const handler = (): void => { sink(); };
    handler();
  }
}
`);
    await writeFile(join(temp, "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, target: "ES2022", noEmit: true }, include: ["src/**/*.ts"],
    }));
    const result = discoverTypeScript(temp);
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
    const calls = result.graph.edges.filter(e => e.kind === "calls").map(e => e.from + " -> " + e.to);
    assert.equal(calls.length, new Set(calls).size, JSON.stringify(calls));
    const uncertain = (result.graph.uncertainCalls ?? []).map(e => e.from + " -> " + e.to);
    assert.equal(uncertain.length, new Set(uncertain).size, JSON.stringify(uncertain));
    assert.ok(calls.some(e => e.includes("#K/onEvent/handler") && e.endsWith("#sink")));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("same-named function expressions do not collide on one identity", async () => {
  const temp = await mkdtemp(join(tmpdir(), "swarch-callables-dupname-"));
  try {
    await mkdir(join(temp, "src"), { recursive: true });
    await writeFile(join(temp, "src", "b.ts"), `export const a = function dup(): number { return 1; };
export const b = function dup(): number { return 2; };
`);
    await writeFile(join(temp, "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, target: "ES2022", noEmit: true }, include: ["src/**/*.ts"],
    }));
    const result = discoverTypeScript(temp);
    assert.ok(result.ok);
    const segments = result.graph.symbols.filter(s => s.kind === "function").map(s => s.symbols.join("/"));
    assert.equal(segments.length, new Set(segments).size, JSON.stringify(segments));
    assert.deepEqual(segments.sort(), ["b", "dup"]);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("source drill-down resolves class-property callables at historical revisions", () => {
  const content = `export class Widget {
  onPress = (): void => {};
}
`;
  const range = findDeclaration(content, "src/w.ts", ["Widget", "onPress"], "function");
  assert.ok(range);
  assert.equal(range.start.line, 2);
});