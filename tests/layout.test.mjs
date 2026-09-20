import test from "node:test";
import assert from "node:assert/strict";
import { layoutGraph } from "../viewer/layout.mjs";

const node = (id, parent) => ({ entity: { id }, ...(parent ? { parent } : {}) });
const edge = (from, to) => ({ from, to, relationships: [{}] });
const intersects = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x &&
  a.y < b.y + b.height && a.y + a.height > b.y;

test("expanded groups enclose descendants and do not overlap other groups", () => {
  const graph = {
    nodes: [node("a"), node("a1", "a"), node("a2", "a"), node("b"), node("b1", "b")],
    edges: [edge("a1", "b1"), edge("a2", "b1")],
  };
  const first = layoutGraph(graph);
  const second = layoutGraph(graph);
  assert.deepEqual(first, second);
  assert.equal(intersects(first.boundaries.get("a"), first.boundaries.get("b")), false);
  for (const [parent, child] of [["a", "a1"], ["a", "a2"], ["b", "b1"]]) {
    const outer = first.boundaries.get(parent), inner = first.positions.get(child);
    assert.ok(inner.x > outer.x && inner.y > outer.y);
    assert.ok(inner.x + 230 < outer.x + outer.width);
    assert.ok(inner.y + 82 < outer.y + outer.height);
  }
});

test("linked roots are pulled together relative to an unconnected root", () => {
  const graph = { nodes: [node("a"), node("b"), node("c")], edges: [edge("a", "b")] };
  const { positions } = layoutGraph(graph);
  const distance = (a, b) => Math.hypot(positions.get(a).x - positions.get(b).x, positions.get(a).y - positions.get(b).y);
  assert.ok(distance("a", "b") < Math.max(distance("a", "c"), distance("b", "c")));
});
