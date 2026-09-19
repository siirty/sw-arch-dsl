import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parseModel, formatDiagnostic, serializeModel } from "../dist/src/index.js";
import { invitationModel } from "../dist/examples/invitation-flow.ir.js";

const file = (content, path = "model.sg") => ({ path, content });
function valid(files) {
  const result = parseModel(files);
  assert.equal(result.ok, true, result.diagnostics.map(formatDiagnostic).join("\n"));
  return result.model;
}
function invalid(content, code, path = "model.sg") {
  const result = parseModel([file(content, path)]);
  assert.equal(result.ok, false);
  const found = result.diagnostics.find(d => d.code === code);
  assert.ok(found, `Expected ${code}; got ${result.diagnostics.map(formatDiagnostic).join("\n")}`);
  assert.equal(found.location.file, path);
  assert.ok(found.location.start.line > 0 && found.location.start.column > 0);
  assert.ok(found.offending.length > 0);
  return found;
}

test("the two example files lower to the manually authored IR, independent of input order", async () => {
  const files = await Promise.all(["invitation-flow.sg", "invitation-types.sg"].map(async name =>
    file(await readFile(new URL(`../examples/${name}`, import.meta.url), "utf8"), `examples/${name}`)));
  const first = valid(files);
  const second = valid([...files].reverse());
  const semantic = model => serializeModel(model, { includeLocations: false });
  assert.equal(semantic(first), semantic(invitationModel));
  assert.equal(semantic(second), semantic(first));
  assert.equal(serializeModel(second), serializeModel(first));
  assert.ok(first.entities.every(e => e.location));
  assert.ok(first.relationships.every(e => e.location));
  assert.ok(first.flows[0].steps.every(e => e.location));
});

test("references resolve after declarations, across files, by ID, and within scopes", () => {
  const model = valid([
    file("module A @a { class T @inner { function f @f { calls @later @e } } }", "a.sg"),
    file("function later @later\ntype T @root-t\nclass C @c { input value @i: T }", "b.sg"),
  ]);
  assert.equal(model.relationships.find(r => r.id === "e").to, "later");
  assert.deepEqual(model.entities.find(e => e.id === "c").inputs[0].type, { kind: "entity", entity: "root-t" });
  const scoped = valid([file("module M @m { type T @t class C @c { input x @x: T } }")]);
  assert.deepEqual(scoped.entities.find(e => e.id === "c").inputs[0].type, { kind: "entity", entity: "t" });
  const duplicate = parseModel([file("type A @shared", "a.sg"), file("type B @shared", "b.sg")]);
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.diagnostics[0].code, "semantic.duplicate_id");
  assert.equal(duplicate.diagnostics[0].location.file, "b.sg");
});

test("name lookup stops after the first matching scope; absolute lookup selects root", () => {
  invalid("module M @m { module A @inner {} class C @c { uses A.T @edge } } module A @root { type T @t }", "semantic.unknown_node");
  const model = valid([file("module M @m { type T @inner class C @c { input a @a: T input b @b: ::T } } type T @root")]);
  assert.deepEqual(model.entities.find(e => e.id === "c").inputs.map(i => i.type.entity), ["inner", "root"]);
});

test("stable, located diagnostics cover syntax, duplicates, missing and invalid references", () => {
  const syntax = invalid("class C @c { input x @x $string }", "syntax.expected");
  assert.equal(syntax.location.start.column, 25);
  assert.equal(invalid("class C @c {} class D @c", "semantic.duplicate_id").location.start.column, 23);
  invalid("class C @c { uses Missing @e }", "semantic.unknown_node");
  invalid("class C @c { input x @x: Missing }", "semantic.unknown_node");
  invalid("function f @f class C @c { input x @x: f }", "semantic.type_target");
  invalid("class C @c C -> C: imaginary @e", "syntax.relationship_kind");
  invalid("class C @c { input x @x: $imaginary }", "semantic.unknown_builtin");
  invalid("class C @c { calls C @e }", "semantic.relationship_target");
  invalid("class C @c {} class C @d", "semantic.duplicate_name");
});

test("containment, methods, source context and boundary names are validated", () => {
  invalid("function f @f { class C @c }", "semantic.containment");
  invalid("module M @m { method f @f }", "semantic.containment");
  invalid("class C @c { source symbol \"C\" }", "semantic.source_context");
  invalid("class C @c { source path \"../outside\" }", "semantic.source_path");
  invalid("class C @c { input x @x: $string input x @y: $string }", "semantic.duplicate_input");
  invalid("class C @c { output @a: $string output @b: $integer }", "semantic.duplicate_output");
  const model = valid([file("module M @m { source path \"src//a/../b\" class C @c { source symbol \"C\" function f @f { source symbol \"f\" } } }")]);
  assert.deepEqual(model.entities.find(e => e.id === "f").source, { path: "src/b", symbol: ["C", "f"] });
  assert.equal(model.entities.find(e => e.id === "f").kind, "method");
});

test("flows preserve order, actor shadowing and branch nesting", () => {
  const model = valid([file("class Owner @owner-entity flow sample @flow { actor Owner @owner step @s Owner branch optional @b { step @t ::Owner branch inner @n { step @u @owner } } step @v @owner-entity }")]);
  const flow = model.flows[0];
  assert.deepEqual(flow.steps.map(s => s.id), ["s", "b", "v"]);
  assert.deepEqual(flow.steps[0].target, { kind: "actor", actor: "owner" });
  assert.deepEqual(flow.steps[1].steps[0].target, { kind: "entity", entity: "owner-entity" });
  assert.deepEqual(flow.steps[1].steps[1].steps[0].target, { kind: "actor", actor: "owner" });
  invalid("flow a @a { actor A @actor step @s A } flow b @b { step @t @actor }", "semantic.actor_scope");
  invalid("flow a @a { branch x @b { step @s ::Missing } }", "syntax.flow_start");
});

test("named flows preserve explicit interactions, exclusive alternatives and terminal outcomes", async () => {
  const content = await readFile(new URL("../examples/invitation-paths.sg", import.meta.url), "utf8");
  const model = valid([file(content, "examples/invitation-paths.sg")]);
  assert.deepEqual(model.flows.map(flow => flow.name), ["invite", "retry_delivery"]);
  const invite = model.flows.find(flow => flow.id === "invite");
  assert.deepEqual(invite.steps.map(step => step.kind), ["visit", "interaction", "choice"]);
  assert.deepEqual(invite.steps[1], {
    kind: "interaction", id: "request", label: "request invitation",
    from: { kind: "actor", actor: "owner" }, to: { kind: "entity", entity: "create" },
    location: invite.steps[1].location,
  });
  const choice = invite.steps[2];
  assert.deepEqual(choice.branches.map(branch => [branch.name, branch.condition, branch.otherwise]), [
    ["existing_user", "The invitee already belongs to the trip.", undefined],
    ["new_user", undefined, true],
  ]);
  assert.equal(choice.branches[0].steps[0].name, "already_member");
  assert.equal(choice.branches[1].steps.at(-1).kind, "outcome");
  assert.deepEqual(choice.branches[1].steps[2].to, { kind: "entity", entity: "email-provider" });
  assert.deepEqual(model.relationships.filter(edge => edge.kind !== "contains"), []);
  assert.equal(serializeModel(model), serializeModel(valid([file(content, "examples/invitation-paths.sg")])));
  assert.ok(choice.branches.every(branch => branch.location && branch.steps.every(step => step.location)));
});

test("flow choices reject ambiguous alternatives and invalid interaction endpoints", () => {
  const common = "external A @a external B @b ";
  invalid(common + 'flow f @f { step @s A interact @i A -> Missing : "call" }', "semantic.unknown_node");
  invalid(common + 'flow f @f { step @s A interact @i A -> B : "  " }', "semantic.interaction_label");
  invalid(common + 'flow f @f { step @s A choice @c { branch yes @y when "ok" { outcome done @d } } }', "syntax.choice_branches");
  invalid(common + 'flow f @f { step @s A choice @c { branch yes @y { step @v B } branch no @n otherwise { step @w B } } }', "syntax.choice_condition");
  invalid(common + 'flow f @f { step @s A choice @c { branch yes @y otherwise { step @v B } branch no @n otherwise { step @w B } } }', "semantic.duplicate_otherwise");
  invalid(common + 'flow f @f { step @s A branch yes @y otherwise { step @v B } }', "syntax.otherwise");
  invalid(common + 'flow f @f { step @s A choice @c { branch yes @y when "ok" { step @v B } branch yes @n otherwise { step @w B } } }', "semantic.duplicate_branch");
  invalid(common + 'flow f @f { step @s A choice @c { branch yes @y when "ok" { step @v B } branch no @n when "" { step @w B } } }', "semantic.branch_condition");
  invalid(common + 'flow f @f { step @s A choice @c { branch yes @y when "ok" otherwise { step @v B } branch no @n when "no" { step @w B } } }', "syntax.branch_condition");
  invalid(common + 'flow f @f { step @s A outcome done @d step @later B }', "semantic.unreachable_flow");
  invalid(common + 'flow f @f { step @s A choice @c { branch yes @y when "ok" { outcome done @d } branch no @n otherwise { outcome failed @e } } step @later B }', "semantic.unreachable_flow");
  invalid(common + 'flow a @a-flow { actor X @x step @s X } flow b @b-flow { step @t B interact @i @x -> A : "call" }', "semantic.actor_scope");
  const continuing = valid([file(common + 'flow f @f { step @s A choice @c { branch yes @y when "ok" { outcome done @d } branch no @n otherwise { step @v B } } step @later B }')]);
  assert.equal(continuing.flows[0].steps.at(-1).id, "later");
});

test("multiline text, CRLF, UTF-16 columns, and JSON escapes retain source spans", () => {
  const source = 'class C @c {\r\n  doc """\r\n    A\r\n    B\r\n    """\r\n  function f @f { doc "\\uD83D\\uDE00" }\r\n}';
  const model = valid([file(source)]);
  assert.equal(model.entities.find(e => e.id === "c").documentation, "A\nB");
  const method = model.entities.find(e => e.id === "f");
  assert.equal(method.documentation, "😀");
  assert.equal(method.location.start.line, 6);
  assert.equal(source.slice(method.location.start.offset, method.location.end.offset), 'function f @f { doc "\\uD83D\\uDE00" }');
  const diagnostic = invalid("class C @c { doc \"😀\" input x @x $string }", "syntax.expected");
  assert.equal(diagnostic.location.start.column, 34);
  const brokenString = invalid('class C @c { doc "\\uZZZZ" }', "syntax.string");
  assert.equal(brokenString.offending, '"\\uZZZZ"');
});
