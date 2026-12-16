import { test } from "node:test";
import assert from "node:assert/strict";
import { link, compareSymbols } from "../scripts/rust-index.mjs";
test("only unambiguous semantic targets are linked", () => {
  const node = (name, line) => ({
    name,
    kind: "function",
    at: [line, 4],
    start: [line, 1],
    end: [line, 10],
    parent: null,
    cfg: [],
  });
  const file = {
    path: "src/lib.rs",
    content: "fn main(){ f() }\nfn f(){}\nfn g(){}",
    nodes: [node("main", 1), node("f", 2), node("g", 3)],
    edges: [{ from: 0, kind: "calls", at: [1, 12], name: "f" }],
  };
  const entries = [
    [0, 11, 0, "f"],
    [1, 3, 1, "f"],
  ];
  const graph = link([file], [[file.path, 1, entries]]);
  assert.equal(graph.edges[0].to, graph.nodes[1].id);
  assert.equal(link([file], []).edges[0].to, null);
  assert.equal(
    link([file], [[file.path, 1, [...entries, [2, 3, 1, "f"]]]]).edges[0].to,
    null,
  );
});
test("moves require a unique identical body fingerprint", () => {
  const a = { id: "old", fingerprint: "abc", kind: "function" },
    b = { ...a, id: "new" };
  assert.equal(compareSymbols([a], [b]).moves.length, 1);
  assert.equal(compareSymbols([a], [b, { ...b, id: "third" }]).moves.length, 0);
});
test("an indirect call sharing a span with the factory stays unresolved", () => {
  const file = {
    path: "lib.rs",
    content: "fn f(){}",
    nodes: [
      {
        kind: "function",
        name: "f",
        at: [1, 4],
        start: [1, 1],
        end: [1, 9],
        parent: null,
        cfg: [],
      },
    ],
    edges: [{ from: 0, kind: "calls", name: "<indirect>", at: [1, 4] }],
  };
  const g = link(
    [file],
    [
      [
        file.path,
        1,
        [
          [0, 3, 1, "f"],
          [0, 3, 0, "f"],
        ],
      ],
    ],
  );
  assert.equal(g.edges[0].to, null);
});
test("UTF-8 offsets and duplicate definitions outside indexed sources", () => {
  const file = {
    path: "lib.rs",
    content: "/*é*/fn f(){f()}",
    nodes: [
      {
        kind: "function",
        name: "f",
        at: [1, 9],
        start: [1, 6],
        end: [1, 17],
        parent: null,
        cfg: [],
      },
    ],
    edges: [{ from: 0, kind: "calls", name: "f", at: [1, 13] }],
  };
  const docs = [
    [
      file.path,
      1,
      [
        [0, 9, 1, "f"],
        [0, 13, 0, "f"],
      ],
    ],
  ];
  assert.equal(link([file], docs).edges[0].resolution, "semantic");
  docs.push(["not-loaded.rs", 1, [[0, 3, 1, "f"]]]);
  assert.equal(link([file], docs).edges[0].resolution, "ambiguous");
});
