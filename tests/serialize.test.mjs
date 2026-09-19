import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parseModel, serializeModel } from "../dist/src/index.js";
import { invitationModel } from "../dist/examples/invitation-flow.ir.js";

const method = model => model.entities.find(entity => entity.id === "create-invitation");
const clone = () => structuredClone(invitationModel);

test("worked IR matches the complete, committed canonical JSON", async () => {
  const json = await readFile(new URL("../examples/invitation-flow.ir.json", import.meta.url), "utf8");
  assert.equal(serializeModel(invitationModel), json);
  assert.equal(serializeModel(JSON.parse(json)), json);
  assert.ok(json.endsWith("\n"));
});

function reverseKeys(value) {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).reverse().map(([key, entry]) => [key, reverseKeys(entry)]));
}

test("all unordered collections and object insertion orders have canonical output", () => {
  const original = clone();
  const create = method(original);
  create.decisions.push({ id: "another-decision", title: "A second choice", because: "A reason" });
  create.contracts.push({ id: "another-contract", kind: "invariant", statement: "A prose claim", verification: { kind: "documentation" } });
  original.flows[0].actors.push({ id: "another-actor", name: "Reader" });
  original.flows.push({ id: "another-flow", name: "inspect", actors: [], steps: [{ id: "inspect-step", kind: "visit", target: { kind: "entity", entity: "invitations" } }] });
  const permuted = reverseKeys(original);
  permuted.entities.reverse();
  permuted.relationships.reverse();
  permuted.flows.reverse();
  for (const entity of permuted.entities) {
    entity.decisions.reverse();
    entity.contracts.reverse();
  }
  for (const flow of permuted.flows) flow.actors.reverse();
  assert.equal(serializeModel(permuted), serializeModel(original));
});

test("signature, symbol, and flow ordering survives serialization at every depth", () => {
  const original = clone();
  method(original).outputs.push({ id: "second-output", type: { kind: "builtin", name: "boolean" } });
  const nested = { id: "nested-branch", kind: "branch", name: "retry", steps: [
    { id: "retry-mail", kind: "visit", target: { kind: "entity", entity: "mail-service" } },
    { id: "retry-provider", kind: "visit", target: { kind: "entity", entity: "email-provider" } },
  ] };
  original.flows[0].steps[3].steps.push(nested);
  const paths = [
    model => method(model).inputs,
    model => method(model).outputs,
    model => method(model).source.symbol,
    model => model.flows[0].steps,
    model => model.flows[0].steps[3].steps,
    model => model.flows[0].steps[3].steps[2].steps,
  ];
  for (const orderedArray of paths) {
    const changed = structuredClone(original);
    orderedArray(changed).reverse();
    assert.notEqual(serializeModel(changed), serializeModel(original));
    const roundtrip = JSON.parse(serializeModel(changed));
    assert.deepEqual(orderedArray(roundtrip), orderedArray(changed));
  }
});

test("choice alternatives and interaction order remain semantic in canonical JSON", async () => {
  const content = await readFile(new URL("../examples/invitation-paths.sg", import.meta.url), "utf8");
  const parsed = parseModel([{ path: "examples/invitation-paths.sg", content }]);
  assert.equal(parsed.ok, true);
  const original = parsed.model;
  const canonical = serializeModel(original);
  assert.equal(serializeModel(JSON.parse(canonical)), canonical);
  const reversedAlternatives = structuredClone(original);
  reversedAlternatives.flows.find(flow => flow.id === "invite").steps[2].branches.reverse();
  assert.notEqual(serializeModel(reversedAlternatives), canonical);
  const reversedInteractions = structuredClone(original);
  reversedInteractions.flows.find(flow => flow.id === "invite").steps[2].branches[1].steps.reverse();
  assert.notEqual(serializeModel(reversedInteractions), canonical);
  assert.equal(serializeModel(original), canonical);
});

test("coordinate-free projection removes locations while retaining source mappings and meaning", () => {
  const original = clone();
  const moved = clone();
  const span = {
    file: "model.sg",
    start: { line: 1, column: 1, offset: 0 },
    end: { line: 1, column: 5, offset: 4 },
  };
  method(moved).location = span;
  method(moved).source.range = { start: span.start, end: span.end };
  method(moved).inputs[0].location = span;
  method(moved).contracts[0].location = span;
  method(moved).decisions[0].location = span;
  moved.relationships[0].location = span;
  moved.flows[0].actors[0].location = span;
  moved.flows[0].steps[3].steps[0].location = span;
  assert.notEqual(serializeModel(moved), serializeModel(original));
  assert.equal(serializeModel(moved, { includeLocations: false }), serializeModel(original, { includeLocations: false }));
  const projected = JSON.parse(serializeModel(moved, { includeLocations: false }));
  assert.deepEqual(method(projected).source, { path: "src/invitations", symbol: ["InvitationService", "create"] });
  method(moved).source.path = "src/renamed";
  assert.notEqual(serializeModel(moved, { includeLocations: false }), serializeModel(original, { includeLocations: false }));
});

function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test("serialization does not mutate even a deeply frozen model", () => {
  const model = freeze(clone());
  const before = JSON.stringify(model);
  serializeModel(model);
  serializeModel(model, { includeLocations: false });
  assert.equal(JSON.stringify(model), before);
});

test("optional undefined properties are omitted and unsafe JSON values fail clearly", () => {
  const model = clone();
  model.entities[0].source = undefined;
  assert.equal(serializeModel(model), serializeModel(invitationModel));
  for (const value of [NaN, Infinity, 1n, Symbol("value"), () => {}, new Map(), new Date()]) {
    model.entities[0].documentation = value;
    assert.throws(() => serializeModel(model), TypeError);
  }
  model.entities[0].documentation = [undefined];
  assert.throws(() => serializeModel(model), TypeError);
});
