import { test } from "node:test";
import assert from "node:assert/strict";
import { query, renderBudget, countTokens } from "../scripts/context.mjs";
const nodes = ["start", "check", "send"].map((name, i) => ({
  name,
  symbol: name,
  id: "file::" + name,
  file: "crates/runtime/src/api.rs",
  at: [i + 1, 1],
  kind: "function",
}));
const project = {
  graph: {
    nodes,
    semantic: true,
    diagnostics: [],
    edges: [
      { from: "file::start", to: "file::check", kind: "calls", at: [3, 5] },
      { from: "file::check", to: "file::send", kind: "calls", at: [5, 6] },
    ],
  },
  report: {
    revision: "abc",
    checks: [
      { id: "offline", from: "runtime", to: "developer", status: "clear" },
    ],
    components: [{ id: "runtime", manifest: "crates/runtime/Cargo.toml" }],
    packages: [],
  },
  requirements: [
    {
      id: "RUN-001",
      statement: "Offline",
      components: ["runtime"],
      source: "run.toml",
    },
  ],
};
test("query walks bounded calls and reverse callers", () => {
  assert.equal(
    query(project, "dependencies", "start", 2).items.filter(
      (i) => i.kind === "calls",
    ).length,
    2,
  );
  assert.equal(
    query(project, "callers", "send", 1).items[0].from,
    "file::check",
  );
  assert.throws(() => query(project, "context", "missing", 1));
});
test("policy survives budget cuts, tiny budgets fail visibly", () => {
  const r = query(project, "context", "@runtime", 1);
  r.items.push(...Array(100).fill({ kind: "test", name: "render broadly" }));
  for (const format of ["json", "text"]) {
    const out = renderBudget(r, format, 180);
    assert.ok(countTokens(out) <= 180);
    assert.match(out, /offline/);
    assert.match(out, /omitted/);
    assert.throws(() => renderBudget(r, format, 5), /budget/);
  }
  assert.equal(query(project, "context", "RUN-001", 1).items[0].id, "RUN-001");
});
test("unmapped files keep declarations and tests, incomplete call targets fail", () => {
  const file = "crates/helper/src/lib.rs";
  const sub = {
    ...project,
    report: {
      ...project.report,
      packages: [{ manifest: "crates/helper/Cargo.toml", dependencies: [] }],
    },
    graph: {
      ...project.graph,
      nodes: [
        { ...nodes[0], file, symbol: null },
        { ...nodes[1], file, test: true },
      ],
      edges: [],
    },
  };
  assert.equal(query(sub, "tests", file).items.length, 1);
  assert.equal(query(sub, "context", file).items[0].kind, "function");
  assert.throws(() => query(sub, "callers", "start"), /semantic coverage/);
  assert.equal(query(sub, "callers", file).required.unmatched, 1);
});
