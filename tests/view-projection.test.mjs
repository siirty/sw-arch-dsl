import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parseModel, projectGraph } from "../dist/src/index.js";

const content = await readFile(new URL("../examples/viewer-demo.sg", import.meta.url), "utf8");
const parsed = parseModel([{ path: "examples/viewer-demo.sg", content }]);

test("nontrivial viewer example is valid and projects cross-boundary links", () => {
  assert.equal(parsed.ok, true, parsed.ok ? "" : JSON.stringify(parsed.diagnostics));
  const model = parsed.model;
  assert.ok(model.entities.length > 20);
  const projection = projectGraph(model, new Set());
  assert.equal(projection.nodes.length, 5);
  assert.ok(projection.edges.some(edge => edge.from === "invitations" && edge.to === "trips"));
  assert.ok(projection.edges.some(edge => edge.from === "messaging" && edge.to === "gateway"));
  assert.deepEqual(projection.ancestors.get("invite-create"), ["invitations", "invite-service", "invite-create"]);
  assert.ok(projection.nodes.every(node => node.depth === 0));
});

test("expanded children have stable IDs and hidden endpoints project to visible ancestors", () => {
  assert.equal(parsed.ok, true);
  const projection = projectGraph(parsed.model, new Set(["web", "invitations"]));
  assert.ok(projection.nodes.some(node => node.entity.id === "controller" && node.parent === "web"));
  assert.ok(projection.nodes.some(node => node.entity.id === "invite-service"));
  assert.ok(projection.edges.some(edge => edge.from === "controller" && edge.to === "invite-service" && edge.relationships.some(r => r.id === "controller-to-invite")));
  const collapsed = projectGraph(parsed.model, new Set());
  assert.ok(collapsed.edges.some(edge => edge.from === "web" && edge.to === "invitations" && edge.relationships.some(r => r.id === "controller-to-invite")));
  assert.ok(collapsed.nodes.find(node => node.entity.id === "trips").hiddenInternalCount > 0);
  assert.ok(!collapsed.edges.some(edge => edge.kinds.includes("contains")));
  assert.equal(projectGraph(parsed.model, new Set()).nodes.map(n => n.entity.id).join(), collapsed.nodes.map(n => n.entity.id).join());
});
