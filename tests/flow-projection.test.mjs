import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parseModel, projectFlow, projectGraph } from "../dist/src/index.js";

async function fixture(name) {
  const content = await readFile(new URL(`../examples/${name}`, import.meta.url), "utf8");
  const parsed = parseModel([{ path: `examples/${name}`, content }]);
  assert.equal(parsed.ok, true, parsed.ok ? "" : JSON.stringify(parsed.diagnostics));
  return parsed.model;
}

test("multiple named flows have deterministic ordered transitions and explicit paths", async () => {
  const model = await fixture("invitation-paths.sg");
  const initial = projectFlow(model, "invite");
  assert.deepEqual(initial.steps.map(step => step.id), ["start", "request", "account-state", "already-member"]);
  assert.equal(initial.controls[0].selected, "existing");
  assert.equal(initial.controls[0].options[0].condition, "The invitee already belongs to the trip.");
  const newUser = projectFlow(model, "invite", { "account-state": "new-user" });
  assert.deepEqual(newUser.steps.map(step => step.id), ["start", "request", "account-state", "save", "mail-request", "deliver", "invitation-sent"]);
  assert.deepEqual(newUser.interactions.map(step => [step.id, step.from, step.to]), [
    ["request", { kind: "actor", actor: "owner" }, { kind: "entity", entity: "create" }],
    ["save", { kind: "entity", entity: "create" }, { kind: "entity", entity: "insert" }],
    ["mail-request", { kind: "entity", entity: "create" }, { kind: "entity", entity: "send" }],
    ["deliver", { kind: "entity", entity: "send" }, { kind: "entity", entity: "email-provider" }],
  ]);
  assert.deepEqual([...newUser.participants].sort(), ["create", "email-provider", "insert", "owner", "send"]);
  assert.deepEqual(projectFlow(model, "retry-delivery").steps.map(step => step.id),
    ["retry-start", "retry-send", "retry-provider", "delivery-requested"]);
  assert.deepEqual(projectFlow(model, "invite", { "account-state": "new-user" }), newUser);
  assert.throws(() => projectFlow(model, "missing"), /Unknown flow/);
  assert.throws(() => projectFlow(model, "invite", { "account-state": "missing" }), /Invalid selection/);
});

test("nested optional continuations skip by default, and terminal outcomes stop their selected path", () => {
  const content = `class A @a class B @b flow sample @flow {
    step @start A
    branch optional @optional {
      interact @optional-call A -> B : "optional"
      branch nested @nested { outcome stopped @stop }
    }
    interact @after A -> B : "continue"
  }`;
  const result = parseModel([{ path: "nested.sg", content }]);
  assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.diagnostics));
  const skipped = projectFlow(result.model, "flow");
  assert.deepEqual(skipped.steps.map(step => step.id), ["start", "optional", "after"]);
  assert.deepEqual(skipped.controls.map(item => item.id), ["optional"]);
  const entered = projectFlow(result.model, "flow", { optional: true });
  assert.deepEqual(entered.steps.map(step => step.id), ["start", "optional", "optional-call", "nested", "after"]);
  assert.deepEqual(entered.controls.map(item => item.id), ["optional", "nested"]);
  const stopped = projectFlow(result.model, "flow", { optional: true, nested: true });
  assert.deepEqual(stopped.steps.map(step => step.id), ["start", "optional", "optional-call", "nested", "stop"]);
  assert.throws(() => projectFlow(result.model, "flow", { optional: "yes" }), /boolean selection/);
});

test("flow participants retain stable IDs for projecting collapsed graph endpoints", async () => {
  const model = await fixture("viewer-demo.sg");
  const playback = projectFlow(model, "invite-flow", { "flow-account": "flow-new" });
  const graph = projectGraph(model, new Set());
  assert.equal(graph.ancestors.get("mail-send")?.[0], "messaging");
  assert.equal(graph.ancestors.get("invite-create")?.[0], "invitations");
  assert.ok(playback.interactions.some(item => item.id === "flow-send" && item.to.entity === "mail-send"));
  assert.ok(playback.participants.has("flow-owner"));
  assert.deepEqual(projectFlow(model, "trip-flow").steps.map(item => item.id),
    ["trip-start", "trip-request", "trip-command", "trip-store", "trip-created"]);
});
