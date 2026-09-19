import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { invitationModel as model } from "../dist/examples/invitation-flow.ir.js";

test("the worked model has unique identities and complete, acyclic references", () => {
  const ids = new Set();
  function identified(value) {
    assert.ok(value.id);
    assert.ok(!ids.has(value.id), `duplicate ID ${value.id}`);
    ids.add(value.id);
  }
  const entities = new Map(model.entities.map(entity => [entity.id, entity]));
  for (const entity of model.entities) {
    identified(entity);
    for (const boundary of [...entity.inputs, ...entity.outputs]) {
      identified(boundary);
      if (boundary.type.kind === "entity") {
        assert.ok(["class", "interface", "enum", "type"].includes(entities.get(boundary.type.entity)?.kind));
      }
    }
    entity.decisions.forEach(identified);
    entity.contracts.forEach(identified);
  }
  const parents = new Map();
  for (const edge of model.relationships) {
    identified(edge);
    assert.ok(entities.has(edge.from));
    assert.ok(entities.has(edge.to));
    if (edge.kind === "contains") {
      assert.equal(edge.id, `contains:${edge.to}`);
      assert.ok(!parents.has(edge.to));
      parents.set(edge.to, edge.from);
    }
  }
  for (const id of entities.keys()) {
    const ancestors = new Set([id]);
    for (let parent = parents.get(id); parent; parent = parents.get(parent)) {
      assert.ok(!ancestors.has(parent), `containment cycle at ${parent}`);
      ancestors.add(parent);
    }
  }
  for (const flow of model.flows) {
    identified(flow);
    flow.actors.forEach(identified);
    const actors = new Set(flow.actors.map(actor => actor.id));
    function steps(items) {
      for (const step of items) {
        identified(step);
        if (step.kind === "branch") steps(step.steps);
        else if (step.target.kind === "actor") assert.ok(actors.has(step.target.actor));
        else assert.ok(entities.has(step.target.entity));
      }
    }
    steps(flow.steps);
  }
});

test("invitation semantics include boundaries, rationale, calls, and a separate branching scenario", () => {
  const create = model.entities.find(entity => entity.id === "create-invitation");
  assert.equal(create.kind, "method");
  assert.deepEqual(create.inputs.map(input => [input.name, input.type.entity]), [["tripId", "trip-id"], ["email", "email"]]);
  assert.equal(create.outputs[0].type.entity, "invitation");
  assert.equal(create.decisions[0].title, "Store invitation tokens hashed");
  assert.equal(create.decisions[0].because, "A database leak must not expose redeemable invitation tokens.");
  assert.deepEqual(create.contracts[0].verification, { kind: "test", language: "invitation-checks/v0", expression: "stored_token_is_hashed" });
  assert.deepEqual(model.relationships.filter(edge => edge.kind !== "contains").map(edge => [edge.from, edge.kind, edge.to]), [
    ["create-invitation", "writes", "invitation-repository"],
    ["create-invitation", "calls", "mail-send-invitation"],
    ["mail-service", "depends_on", "email-provider"],
  ]);
  const flow = model.flows[0];
  assert.deepEqual(flow.steps.slice(0, 3).map(step => step.target), [
    { kind: "actor", actor: "owner" },
    { kind: "entity", entity: "create-invitation" },
    { kind: "entity", entity: "invitation-repository" },
  ]);
  const branch = flow.steps[3];
  assert.equal(branch.name, "new_user");
  assert.deepEqual(branch.steps.map(step => step.target.entity), ["mail-service", "email-provider"]);
});

test("the example model location points to the complete method declaration", async () => {
  const source = await readFile(new URL("../examples/invitation-flow.sg", import.meta.url), "utf8");
  const { location, source: mapping } = model.entities.find(entity => entity.id === "create-invitation");
  for (const position of [location.start, location.end]) {
    const lines = source.slice(0, position.offset).split("\n");
    assert.equal(lines.length, position.line);
    assert.equal(lines.at(-1).length + 1, position.column);
  }
  const declaration = source.slice(location.start.offset, location.end.offset);
  assert.ok(declaration.startsWith("function create @create-invitation {"));
  assert.ok(declaration.endsWith("\n    }"));
  assert.ok(declaration.includes("stored_token_is_hashed"));
  assert.equal(location.file, "examples/invitation-flow.sg");
  assert.deepEqual(mapping, { path: "src/invitations", symbol: ["InvitationService", "create"] });
});
