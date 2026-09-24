import assert from "node:assert/strict";
import { test } from "node:test";
import { parseModel } from "../dist/src/index.js";
import {
  projectImplementationChanges,
  IMPLEMENTATION_CHANGE_REPORT_SCHEMA,
} from "../dist/src/impl-changes.js";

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
const fnSymbol = (id, path, segments, line = 1, kind = "function", endColumn = 2) => ({
  id, path, symbols: segments, kind,
  location: { file: path, start: { line, column: 1, offset: 0 }, end: { line, column: endColumn, offset: 1 } },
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

test("a directory mapping whose content changed classifies changed", async () => {
  // The HIGH review finding: a directory mapping's module tree changed but the
  // entity classified "unchanged" because a directory path has no blob.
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
    readBaseBlob: async (path) => path === "src/other.ts" ? "old\n" : "a\n",
    readHeadBlob: async (path) => path === "src/other.ts" ? "new\n" : "a\n",
  });
  assert.equal(report.changes.find(c => c.entityId === "app")?.kind, "changed");
});

test("a directory mapping moves when its modules' file set moves identically", async () => {
  const dirModel = `module App @app {
  source path "src"
}
`;
  const base = parse(dirModel);
  const head = parse(dirModel);
  const baseGraph = graph([
    fnSymbol("ts:src%2Fapp.ts#module", "src/app.ts", [], 1, "module"),
  ]);
  const headGraph = graph([
    fnSymbol("ts:src%2Frenamed.ts#module", "src/renamed.ts", [], 1, "module"),
  ]);
  const report = await projectImplementationChanges(base, head, baseGraph, headGraph, {
    readBaseBlob: async (path) => path === "src/app.ts" ? "a\n" : null,
    readHeadBlob: async (path) => path === "src/renamed.ts" ? "a\n" : null,
  });
  assert.equal(report.changes.find(c => c.entityId === "app")?.kind, "moved");
});

test("a directory mapping with no discovered modules classifies unresolved", async () => {
  const dirModel = `module App @app {
  source path "src"
}
`;
  const base = parse(dirModel);
  const head = parse(dirModel);
  const report = await projectImplementationChanges(base, head, graph([]), graph([]),
    { readBaseBlob: async () => null, readHeadBlob: async () => null });
  assert.equal(report.changes.find(c => c.entityId === "app")?.kind, "unresolved");
});

test("a wrong-kind symbol is not resolved from a same-name declaration", async () => {
  // LOW (a): the kind check keeps a same-name wrong-kind declaration from
  // satisfying the mapping (kind mismatch is not silently ignored).
  const model = `module App @app {
  source path "src/app.ts"
  interface thing @thing {
    source symbol "thing"
  }
}
`;
  const parsed = parse(model);
  const symbols = [
    fnSymbol("ts:src%2Fapp.ts#thing", "src/app.ts", ["thing"], 1, "function"),
  ];
  const report = await projectImplementationChanges(parsed, parsed, graph(symbols), graph(symbols),
    { readBaseBlob: async () => "export function thing(): void {}\n", readHeadBlob: async () => "export function thing(): void {}\n" });
  assert.equal(report.changes.find(c => c.entityId === "thing")?.kind, "unresolved");
  // The correctly kinded symbol still resolves.
  const okSymbols = [
    fnSymbol("ts:src%2Fapp.ts#thing", "src/app.ts", ["thing"], 1, "interface"),
  ];
  const ok = await projectImplementationChanges(parsed, parsed, graph(okSymbols), graph(okSymbols),
    { readBaseBlob: async () => "export interface thing {}\n", readHeadBlob: async () => "export interface thing {}\n" });
  assert.equal(ok.changes.find(c => c.entityId === "thing")?.kind, "unchanged");
});

test("a span ending at column 1 of the next line excludes that line", async () => {
  // MEDIUM (2): spanText must agree with scripts/source.mjs linesOfRange: an
  // end at column 1 of the following line excludes that line.
  const text = "line1\nline2\nline3\nline4\n";
  const spanSymbol = (line, endLine, endColumn) => ({
    id: "s", path: "src/app.ts", symbols: ["submit"], kind: "function",
    location: { file: "src/app.ts", start: { line, column: 1, offset: 0 }, end: { line: endLine, column: endColumn, offset: 0 } },
    exported: false, signatures: [],
  });
  const base = parse(baseModelText);
  const head = parse(baseModelText);
  const g = graph([spanSymbol(2, 3, 1)]);
  const same = await projectImplementationChanges(base, head, g, g,
    { readBaseBlob: async () => text, readHeadBlob: async () => text });
  // Lines 2..2 are compared, so an edit on line 3 (excluded) keeps "unchanged".
  assert.equal(same.changes.find(c => c.entityId === "submit")?.kind, "unchanged");
  const editLine3 = await projectImplementationChanges(base, head, g, g,
    { readBaseBlob: async () => text, readHeadBlob: async () => "line1\nline2\nline3edited\nline4\n" });
  assert.equal(editLine3.find ? undefined : undefined, undefined);
  assert.equal((await projectImplementationChanges(base, head, g, g,
    { readBaseBlob: async () => text, readHeadBlob: async () => "line1\nline2\nline3edited\nline4\n" }))
    .changes.find(c => c.entityId === "submit")?.kind, "unchanged");
  // An edit inside the span classifies changed.
  const edited = await projectImplementationChanges(base, head, g, g,
    { readBaseBlob: async () => text, readHeadBlob: async () => "line1\nline2edited\nline3\nline4\n" });
  assert.equal(edited.changes.find(c => c.entityId === "submit")?.kind, "changed");
});

test("the report carries its schema version", async () => {
  // MEDIUM (3): versioned report shape.
  const base = parse(baseModelText);
  const head = parse(headModelText);
  const report = await projectImplementationChanges(base, head, graph([]), graph([]),
    { readBaseBlob: async () => null, readHeadBlob: async () => null });
  assert.equal(report.schema, "sw-arch.impl-changes/v0");
  assert.equal(IMPLEMENTATION_CHANGE_REPORT_SCHEMA, "sw-arch.impl-changes/v0");
});

test("an added entity classifies added even when blobs are unreadable", async () => {
  // Test gap: explicit "added" assertion with null blobs.
  const addedModel = `module App @app {
  source path "src/app.ts"
  function submit @submit {
    source symbol "submit"
  }
}
`;
  const base = parse("module Other @other {\n}\n");
  const head = parse(addedModel);
  const headGraph = graph([fnSymbol("ts:src%2Fapp.ts#submit", "src/app.ts", ["submit"])]);
  const report = await projectImplementationChanges(base, head, undefined, headGraph,
    { readBaseBlob: async () => null, readHeadBlob: async () => null });
  assert.equal(report.changes.find(c => c.entityId === "submit")?.kind, "added");
  assert.equal(report.changes.find(c => c.entityId === "submit")?.path, "src/app.ts");
});

test("whole-file fallback with unequal blobs classifies changed", async () => {
  // Test gap: pathChanged true path via whole-file fallback. The symbol's
  // recorded span cannot exist in the blob (line beyond the text), so the
  // whole backing file decides.
  const base = parse(baseModelText);
  const head = parse(baseModelText);
  const baseGraph = graph([fnSymbol("ts:src%2Fapp.ts#submit", "src/app.ts", ["submit"], 9, "function")]);
  const headGraph = graph(baseGraph.symbols);
  const report = await projectImplementationChanges(base, head, baseGraph, headGraph, {
    readBaseBlob: async () => "old body\n",
    readHeadBlob: async () => "new body\n",
  });
  assert.equal(report.changes.find(c => c.entityId === "submit")?.kind, "changed");
  assert.equal(report.changes.find(c => c.entityId === "legacy")?.kind, "unresolved");
});

test("a moved mapping classifies moved when blobs are unreadable", async () => {
  // Test gap: moved with unreadable blobs (previously "moved" came from spans;
  // now it comes from the per-file aggregation with null blobs).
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
    readBaseBlob: async () => null, readHeadBlob: async () => null,
  });
  assert.equal(report.changes.find(c => c.entityId === "submit")?.kind, "moved");
  assert.equal(report.changes.find(c => c.entityId === "legacy")?.kind, "moved");
});

test("an entity dropped at head but present at base classifies unresolved", async () => {
  // LOW (d): a head mapping that disappeared from the head graph does not
  // silently classify "unchanged" — it surfaces as unresolved.
  const base = parse(baseModelText);
  const head = parse(baseModelText);
  const baseGraph = graph([fnSymbol("ts:src%2Fapp.ts#submit", "src/app.ts", ["submit"], 1)]);
  const headGraph = graph([]);
  const report = await projectImplementationChanges(base, head, baseGraph, headGraph,
    { readBaseBlob: async () => null, readHeadBlob: async () => null });
  assert.equal(report.changes.find(c => c.entityId === "submit")?.kind, "unresolved");
  assert.equal(report.changes.find(c => c.entityId === "legacy")?.kind, "unresolved");
});

test("a base-ambiguous removed entity classifies ambiguous, not removed", async () => {
  // LOW (e): an entity removed from the model whose base mapping was ambiguous.
  const removedModel = `module App @app {
  source path "src/app.ts"
  function legacy @legacy {
    source symbol "legacy"
  }
}
`;
  const base = parse(baseModelText); // has submit + legacy
  const head = parse(removedModel); // has legacy only
  const baseGraph = graph([
    fnSymbol("ts:src%2Fapp.ts#submit/1", "src/app.ts", ["submit"], 1),
    fnSymbol("ts:src%2Fapp.ts#submit/2", "src/app.ts", ["submit"], 5),
    fnSymbol("ts:src%2Fapp.ts#legacy", "src/app.ts", ["legacy"], 9),
  ]);
  const headGraph = graph([
    fnSymbol("ts:src%2Fapp.ts#legacy", "src/app.ts", ["legacy"], 9),
  ]);
  const report = await projectImplementationChanges(base, head, baseGraph, headGraph,
    { readBaseBlob: async () => null, readHeadBlob: async () => null });
  assert.equal(report.changes.find(c => c.entityId === "submit")?.kind, "ambiguous");
  assert.equal(report.changes.find(c => c.entityId === "legacy")?.kind, "unchanged");
});

test("a wrong-kind removed entity classifies ambiguous, not removed", async () => {
  // LOW (a) at base: a wrong-kind same-name declaration cannot classify removed
  // from a mismatched declaration.
  const removedModel = `module App @app {
  source path "src/app.ts"
  function legacy @legacy {
    source symbol "legacy"
  }
}
`;
  const base = parse(baseModelText);
  const head = parse(removedModel);
  const baseGraph = graph([
    fnSymbol("ts:src%2Fapp.ts#submit", "src/app.ts", ["submit"], 1, "interface"),
    fnSymbol("ts:src%2Fapp.ts#legacy", "src/app.ts", ["legacy"], 9),
  ]);
  const headGraph = graph([
    fnSymbol("ts:src%2Fapp.ts#legacy", "src/app.ts", ["legacy"], 9),
  ]);
  const report = await projectImplementationChanges(base, head, baseGraph, headGraph,
    { readBaseBlob: async () => null, readHeadBlob: async () => null });
  assert.equal(report.changes.find(c => c.entityId === "submit")?.kind, "ambiguous");
});

test("affected flows exclude unresolved and ambiguous entities", async () => {
  // LOW (c): only established changes (changed/added/removed/moved) count.
  const withFlows = `module App @app {
  source path "src/app.ts"
  function submit @submit {
    source symbol "submit"
  }
  function survey @survey {
    source symbol "survey"
  }
  function legacy @legacy {
    source symbol "legacy"
  }
}

flow VisitSubmit @visit-flow {
  step @visit-submit @submit
}
flow VisitSurvey @survey-flow {
  step @visit-survey @survey
}
flow VisitLegacy @legacy-flow {
  step @visit-legacy @legacy
}
`;
  const base = parse(withFlows);
  const head = parse(withFlows);
  const report = await projectImplementationChanges(base, head, graph([]), graph([]),
    { readBaseBlob: async () => null, readHeadBlob: async () => null });
  assert.deepEqual(report.affectedFlows, []);
});

test("affected flows include moved and removed entities", async () => {
  const movedModel = `module App @app {
  source path "src/renamed.ts"
  function submit @submit {
    source symbol "submit"
  }
  function legacy @legacy {
    source symbol "legacy"
  }
}

flow VisitSubmit @visit-flow {
  step @visit-submit @submit
}
flow VisitLegacy @legacy-flow {
  step @visit-legacy @legacy
}
`;
  const base = parse(baseModelText + "\nflow VisitSubmit @visit-flow {\n  step @visit-submit @submit\n}\nflow VisitLegacy @legacy-flow {\n  step @visit-legacy @legacy\n}\n");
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
    readBaseBlob: async () => null, readHeadBlob: async () => null,
  });
  assert.deepEqual(report.affectedFlows, ["legacy-flow", "visit-flow"]);
});

test("affected flows include directory-mapped changed entities", async () => {
  // The HIGH finding's downstream impact: a changed directory mapping must flag
  // its flow.
  const dirModel = `module App @app {
  source path "src"
}

flow VisitApp @app-flow {
  step @visit-app @app
}
`;
  const base = parse(dirModel);
  const head = parse(dirModel);
  const baseGraph = graph([
    fnSymbol("ts:src%2Fapp.ts#module", "src/app.ts", [], 1, "module"),
  ]);
  const headGraph = graph(baseGraph.symbols);
  const report = await projectImplementationChanges(base, head, baseGraph, headGraph, {
    readBaseBlob: async () => "old\n", readHeadBlob: async () => "new\n",
  });
  assert.equal(report.changes.find(c => c.entityId === "app")?.kind, "changed");
  assert.deepEqual(report.affectedFlows, ["app-flow"]);
});