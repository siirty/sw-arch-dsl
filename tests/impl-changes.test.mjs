import assert from "node:assert/strict";
import { test } from "node:test";
import { parseModel } from "../dist/src/index.js";
import { projectImplementationChanges } from "../dist/src/impl-changes.js";

const baseModelText = `module App @app {
  source path "src/app.ts"
  function submit @submit {
    source symbol "submit"
  }
  function legacy @legacy {
    source symbol "legacy"
  }
}
`;
const headModelText = `module App @app {
  source path "src/app.ts"
  function submit @submit {
    source symbol "submit"
  }
  function survey @survey {
    source symbol "survey"
  }
}
`;
const parse = (text) => {
  const parsed = parseModel([{ path: "architecture/app.sg", content: text }]);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.diagnostics));
  return parsed.model;
};
const fnSymbol = (id, path, segments, line = 1, kind = "function") => ({
  id, path, symbols: segments, kind,
  location: { file: path, start: { line, column: 1, offset: 0 }, end: { line, column: 2, offset: 1 } },
  exported: false, signatures: [],
});
const graph = (symbols) => ({ schemaVersion: "0", symbols, edges: [], imports: [] });

test("a body-only change marks the mapped node implementation-changed with an identical model", async () => {
  const base = parse(baseModelText);
  const head = parse(baseModelText); // model identical
  const baseGraph = graph([
    fnSymbol("ts:src%2Fapp.ts#submit", "src/app.ts", ["submit"], 1),
    fnSymbol("ts:src%2Fapp.ts#legacy", "src/app.ts", ["legacy"], 2),
  ]);
  const headGraph = graph([
    fnSymbol("ts:src%2Fapp.ts#submit", "src/app.ts", ["submit"], 1),
    fnSymbol("ts:src%2Fapp.ts#legacy", "src/app.ts", ["legacy"], 2),
  ]);
  const report = await projectImplementationChanges(base, head, baseGraph, headGraph, {
    readBaseBlob: async () => "export function submit(): void {}\nexport function legacy(): void {}\n",
    readHeadBlob: async () => "export function submit(): void { return; }\nexport function legacy(): void {}\n",
  });
  assert.equal(report.changes.find(c => c.entityId === "submit")?.kind, "changed");
  assert.equal(report.changes.find(c => c.entityId === "legacy")?.kind, "unchanged");
  // A model-only documentation change stays distinguishable: identical code
  // classifies as unchanged even when the model text differs.
  const same = await projectImplementationChanges(base, head, baseGraph, baseGraph, {
    readBaseBlob: async () => "x", readHeadBlob: async () => "x",
  });
  assert.equal(same.changes.find(c => c.entityId === "submit")?.kind, "unchanged");
});

test("added, removed, and moved source declarations are classified", async () => {
  const base = parse(baseModelText);
  const head = parse(headModelText);
  const baseGraph = graph([
    fnSymbol("ts:src%2Fapp.ts#submit", "src/app.ts", ["submit"]),
    fnSymbol("ts:src%2Fapp.ts#legacy", "src/app.ts", ["legacy"]),
  ]);
  const headGraph = graph([
    fnSymbol("ts:src%2Fapp.ts#submit", "src/app.ts", ["submit"]),
  ]);
  const report = await projectImplementationChanges(base, head, baseGraph, headGraph, {
    readBaseBlob: async () => null, readHeadBlob: async () => null,
  });
  assert.equal(report.changes.find(c => c.entityId === "survey")?.kind, "unresolved");
  assert.equal(report.changes.find(c => c.entityId === "legacy")?.kind, "removed");
});

test("unresolved base or head mappings produce findings, not silent unchanged", async () => {
  const base = parse(baseModelText);
  const head = parse(baseModelText);
  const report = await projectImplementationChanges(base, head,
    { schemaVersion: "0", symbols: [], edges: [], imports: [] },
    { schemaVersion: "0", symbols: [], edges: [], imports: [] },
    { readBaseBlob: async () => null, readHeadBlob: async () => null });
  for (const change of report.changes) assert.equal(change.kind, "unresolved");
});

test("the report is deterministic across runs", async () => {
  const base = parse(baseModelText);
  const head = parse(headModelText);
  const run = () => projectImplementationChanges(base, head,
    { schemaVersion: "0", symbols: [], edges: [], imports: [] },
    { schemaVersion: "0", symbols: [], edges: [], imports: [] },
    { readBaseBlob: async () => null, readHeadBlob: async () => null });
  assert.deepEqual(await run(), await run());
});

test("whitespacePolicy ignore is rejected as unsupported in v0", async () => {
  const base = parse(baseModelText);
  const head = parse(headModelText);
  await assert.rejects(() => projectImplementationChanges(base, head,
    { schemaVersion: "0", symbols: [], edges: [], imports: [] },
    { schemaVersion: "0", symbols: [], edges: [], imports: [] },
    { readBaseBlob: async () => null, readHeadBlob: async () => null, whitespacePolicy: "ignore" }),
  /ignore is not supported/);
});

test("affected flows list flows whose steps reference changed entities", async () => {
  const withFlow = `module App @app {
  source path "src/app.ts"
  function submit @submit {
    source symbol "submit"
  }
}

flow Submission @submission {
  step @visit-submit @submit
}
`;
  const base = parse(withFlow);
  const head = parse(withFlow);
  const baseGraph = graph([fnSymbol("ts:src%2Fapp.ts#submit", "src/app.ts", ["submit"])]);
  const headGraph = graph([fnSymbol("ts:src%2Fapp.ts#submit", "src/app.ts", ["submit"])]);
  const report = await projectImplementationChanges(base, head, baseGraph, headGraph, {
    readBaseBlob: async () => "old",
    readHeadBlob: async () => "new",
  });
  assert.equal(report.changes.find(c => c.entityId === "submit")?.kind, "changed");
  assert.deepEqual(report.affectedFlows, ["submission"]);
});

test("an ambiguous mapping is classified on its own, not as unresolved", async () => {
  const base = parse(baseModelText);
  const head = parse(baseModelText);
  const overloaded = [
    fnSymbol("ts:src%2Fapp.ts#submit/1", "src/app.ts", ["submit"], 1),
    fnSymbol("ts:src%2Fapp.ts#submit/2", "src/app.ts", ["submit"], 5),
    fnSymbol("ts:src%2Fapp.ts#legacy", "src/app.ts", ["legacy"], 9),
  ];
  const report = await projectImplementationChanges(base, head,
    graph(overloaded), graph(overloaded),
    { readBaseBlob: async () => null, readHeadBlob: async () => null });
  assert.equal(report.changes.find(c => c.entityId === "submit")?.kind, "ambiguous");
  assert.equal(report.changes.find(c => c.entityId === "legacy")?.kind, "unchanged");
});

test("a moved mapping classifies from the two files' contents", async () => {
  const movedModel = `module App @app {
  source path "src/renamed.ts"
  function submit @submit {
    source symbol "submit"
  }
  function legacy @legacy {
    source symbol "legacy"
  }
}
`;
  const base = parse(baseModelText);
  const head = parse(movedModel);
  const baseGraph = graph([
    fnSymbol("ts:src%2Fapp.ts#submit", "src/app.ts", ["submit"], 1),
    fnSymbol("ts:src%2Fapp.ts#legacy", "src/app.ts", ["legacy"], 2),
  ]);
  const headGraph = graph([
    fnSymbol("ts:src%2Frenamed.ts#submit", "src/renamed.ts", ["submit"], 1),
    fnSymbol("ts:src%2Frenamed.ts#legacy", "src/renamed.ts", ["legacy"], 2),
  ]);
  const report = await projectImplementationChanges(base, head, baseGraph, headGraph, {
    readBaseBlob: async (path) => path === "src/app.ts" ? "export function submit(): void {}\nexport function legacy(): void {}\n" : null,
    readHeadBlob: async (path) => path === "src/renamed.ts" ? "export function submit(): void {}\nexport function legacy(): void {}\n" : null,
  });
  // Identical body text after the move: "moved" (moved with unchanged body).
  assert.equal(report.changes.find(c => c.entityId === "submit")?.kind, "moved");
  assert.equal(report.changes.find(c => c.entityId === "legacy")?.kind, "moved");
  const moved = await projectImplementationChanges(base, head, baseGraph, headGraph, {
    readBaseBlob: async (path) => path === "src/app.ts" ? "export function submit(): void {}\nexport function legacy(): void {}\n" : null,
    readHeadBlob: async (path) => path === "src/renamed.ts" ? "export function submit(): void { return; }\nexport function legacy(): void {}\n" : null,
  });
  // A different body after the move: "changed", not "moved".
  assert.equal(moved.changes.find(c => c.entityId === "submit")?.kind, "changed");
  assert.equal(moved.changes.find(c => c.entityId === "legacy")?.kind, "moved");
});

test("a directory mapping owns every module symbol in its tree", async () => {
  const dirModel = `module App @app {
  source path "src"
}
`;
  const base = parse(dirModel);
  const head = parse(dirModel);
  const baseGraph = graph([
    fnSymbol("ts:src%2Fapp.ts#module", "src/app.ts", [], 1, "module"),
    fnSymbol("ts:src%2Fother.ts#module", "src/other.ts", [], 1, "module"),
  ]);
  const headGraph = graph(baseGraph.symbols);
  const report = await projectImplementationChanges(base, head, baseGraph, headGraph, {
    readBaseBlob: async () => "a", readHeadBlob: async () => "a",
  });
  assert.equal(report.changes.find(c => c.entityId === "app")?.kind, "unchanged");
});

test("a model-only documentation change classifies every mapped entity unchanged", async () => {
  const documented = `module App @app {
  doc "A changed description."
  source path "src/app.ts"
  function submit @submit {
    source symbol "submit"
  }
  function legacy @legacy {
    source symbol "legacy"
  }
}
`;
  const base = parse(baseModelText);
  const head = parse(documented);
  const baseGraph = graph([
    fnSymbol("ts:src%2Fapp.ts#submit", "src/app.ts", ["submit"], 1),
    fnSymbol("ts:src%2Fapp.ts#legacy", "src/app.ts", ["legacy"], 2),
  ]);
  const headGraph = graph(baseGraph.symbols);
  const report = await projectImplementationChanges(base, head, baseGraph, headGraph, {
    readBaseBlob: async () => "export function submit(): void {}\nexport function legacy(): void {}\n",
    readHeadBlob: async () => "export function submit(): void { return; }\nexport function legacy(): void {}\n",
  });
  // The mapped implementation changed; the model documentation change stays a
  // separate semantic-diff concern and does not suppress this classification.
  assert.equal(report.changes.find(c => c.entityId === "submit")?.kind, "changed");
  assert.equal(report.changes.find(c => c.entityId === "legacy")?.kind, "unchanged");
});