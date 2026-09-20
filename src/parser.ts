import {
  IR_VERSION, type Actor, type ArchitectureModel, type Branch, type BuiltinType, type Choice, type Contract,
  type Decision, type Entity, type EntityKind, type Flow, type FlowStep, type FlowTarget, type Interaction, type Outcome,
  type ForbiddenRelationship, type Input, type ModelLocation, type Output, type Position, type Relationship,
  type RelationshipKind, type SourceMapping, type TypeReference, type Visit,
} from "./ir.js";

export interface ModelFile { readonly path: string; readonly content: string }
export interface Diagnostic {
  readonly code: string;
  readonly message: string;
  readonly location: ModelLocation;
  readonly offending: string;
}
export type ParseResult =
  | { readonly ok: true; readonly model: ArchitectureModel; readonly diagnostics: readonly [] }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

type TokenKind = "word" | "id" | "builtin" | "string" | "punct" | "eof";
interface Token { kind: TokenKind; text: string; value: string; start: Position; end: Position; file: string }
interface Ref { token: Token; text: string; byId: boolean; absolute: boolean }
interface TypeAST { token: Token; ref?: Ref; builtin?: string }
interface FieldAST { token: Token; end: Token; id: Token; name?: Token | undefined; type: TypeAST; doc?: string }
interface SourceAST { token: Token; mode: "path" | "symbol"; path?: string; symbol?: string | undefined }
interface EdgeAST { token: Token; end: Token; id: Token; kind: string; forbidden?: boolean; from?: Ref | undefined; to: Ref; parent?: EntityAST | undefined; doc?: string }
interface DecisionAST { token: Token; end: Token; id: Token; title: string; because: string }
interface ContractAST { token: Token; end: Token; id: Token; kind: Contract["kind"]; statement: string; verification: Contract["verification"] }
interface EntityAST {
  token: Token; end: Token; id: Token; name: Token; kind: EntityKind; parent?: EntityAST | undefined;
  children: EntityAST[]; edges: EdgeAST[]; inputs: FieldAST[]; outputs: FieldAST[];
  decisions: DecisionAST[]; contracts: ContractAST[]; doc?: string; source?: SourceAST;
}
interface ActorAST { token: Token; end: Token; id: Token; name: Token; doc?: string | undefined }
interface VisitAST { kind: "visit"; token: Token; end: Token; id: Token; target: Ref }
interface InteractionAST { kind: "interaction"; token: Token; end: Token; id: Token; from: Ref; to: Ref; label: string }
interface BranchAST { kind: "branch"; token: Token; end: Token; id: Token; name: Token; condition?: string | undefined; otherwise?: true; steps: StepAST[] }
interface ChoiceAST { kind: "choice"; token: Token; end: Token; id: Token; branches: BranchAST[] }
interface OutcomeAST { kind: "outcome"; token: Token; end: Token; id: Token; name: Token }
type StepAST = VisitAST | InteractionAST | BranchAST | ChoiceAST | OutcomeAST;
interface FlowAST { token: Token; end: Token; id: Token; name: Token; doc?: string; actors: ActorAST[]; steps: StepAST[] }
interface DocumentAST { entities: EntityAST[]; edges: EdgeAST[]; flows: FlowAST[] }

const entityKinds = new Set<EntityKind>(["external", "module", "class", "interface", "function", "method", "enum", "type"]);
const relationKinds = new Set(["implements", "depends_on", "calls", "reads", "writes", "uses", "returns"]);
const contractKinds = new Set(["precondition", "postcondition", "invariant", "side_effect", "forbidden_effect", "failure"]);
const builtins = new Set(["boolean", "string", "integer", "number", "bytes", "void", "unknown"]);
const reserved = new Set([
  ...entityKinds, ...relationKinds, ...contractKinds, ...builtins,
  "contains", "doc", "source", "path", "symbol", "input", "output", "decision",
  "contract", "because", "verify", "documentation", "static", "test", "runtime",
  "flow", "actor", "step", "interact", "branch", "when", "choice", "otherwise", "outcome",
  "forbid",
]);

function location(start: Token, end: Token = start): ModelLocation {
  return { file: start.file, start: start.start, end: end.end };
}
class ParseFault extends Error {
  constructor(readonly diagnostic: Diagnostic) { super(diagnostic.message); }
}
function fault(code: string, message: string, token: Token): never {
  throw new ParseFault({ code, message, location: location(token), offending: token.text });
}

/** Token offsets and columns use UTF-16 code units in the original input. */
function lex(file: ModelFile): Token[] {
  const text = file.content;
  const result: Token[] = [];
  let offset = 0, line = 1, column = 1;
  const position = (): Position => ({ offset, line, column });
  function advance(to: number): void {
    while (offset < to) {
      const c = text[offset++];
      if (c === "\r") {
        if (text[offset] === "\n") offset++;
        line++; column = 1;
      } else if (c === "\n") { line++; column = 1; }
      else column++;
    }
  }
  function emit(kind: TokenKind, start: Position, value: string): void {
    result.push({ kind, text: text.slice(start.offset, offset), value, start, end: position(), file: file.path });
  }
  while (offset < text.length) {
    const c = text[offset]!;
    if (/\s/.test(c)) { advance(offset + 1); continue; }
    if (text.startsWith("//", offset)) {
      const e = text.indexOf("\n", offset);
      advance(e < 0 ? text.length : e);
      continue;
    }
    const start = position();
    if (text.startsWith('"""', offset)) {
      advance(offset + 3);
      if (text[offset] !== "\n" && text[offset] !== "\r") {
        fault("syntax.multiline", "A multiline string must start with a line break.", { kind: "string", text: '"""', value: "", start, end: position(), file: file.path });
      }
      advance(offset + (text.startsWith("\r\n", offset) ? 2 : 1));
      const contentStart = offset;
      const matcher = /^[ \t]*"""[ \t]*(?:\r\n|\r|\n|$)/gm;
      matcher.lastIndex = contentStart;
      const match = matcher.exec(text);
      if (!match) fault("syntax.multiline", "Unterminated multiline string.", { kind: "string", text: '"""', value: "", start, end: position(), file: file.path });
      let content = text.slice(contentStart, match.index).replace(/\r\n|\r/g, "\n").replace(/\n$/, "");
      const lines = content.split("\n");
      const nonblank = lines.filter(l => l.trim() !== "");
      let indent = nonblank[0]?.match(/^[ \t]*/)?.[0] ?? "";
      for (const l of nonblank) while (indent && !l.startsWith(indent)) indent = indent.slice(0, -1);
      content = lines.map(l => l.trim() === "" ? "" : l.slice(indent.length)).join("\n");
      advance(match.index + match[0].indexOf('"""') + 3);
      emit("string", start, content);
      continue;
    }
    if (c === '"') {
      let end = offset + 1;
      for (; end < text.length; end++) {
        if (text[end] === "\\") { end++; continue; }
        if (text[end] === '"') { end++; break; }
        if (text[end] === "\n" || text[end] === "\r") break;
      }
      const raw = text.slice(offset, end);
      advance(end);
      try { emit("string", start, JSON.parse(raw) as string); }
      catch { fault("syntax.string", "Invalid or unterminated JSON string.", { kind: "string", text: raw, value: "", start, end: position(), file: file.path }); }
      continue;
    }
    if (c === "@" || c === "$") {
      const match = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(text.slice(offset + 1));
      if (!match) fault("syntax.identifier", `Expected an identifier after '${c}'.`, { kind: "punct", text: c, value: c, start, end: { ...start, offset: start.offset + 1, column: start.column + 1 }, file: file.path });
      advance(offset + match[0].length + 1);
      emit(c === "@" ? "id" : "builtin", start, match[0]);
      continue;
    }
    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(offset));
    if (word) { advance(offset + word[0].length); emit("word", start, word[0]); continue; }
    const punct = text.startsWith("->", offset) || text.startsWith("::", offset) ? text.slice(offset, offset + 2) : c;
    if (!["->", "::", "{", "}", ":", "."].includes(punct)) {
      fault("syntax.character", `Unexpected character '${c}'.`, { kind: "punct", text: c, value: c, start, end: { ...start, offset: start.offset + 1, column: start.column + 1 }, file: file.path });
    }
    advance(offset + punct.length); emit("punct", start, punct);
  }
  const pos = position();
  result.push({ kind: "eof", text: "", value: "", start: pos, end: pos, file: file.path });
  return result;
}

class SyntaxParser {
  private i = 0;
  constructor(private readonly tokens: Token[]) {}
  private get current(): Token { return this.tokens[this.i]!; }
  private get previous(): Token { return this.tokens[this.i - 1]!; }
  private take(): Token { return this.tokens[this.i++]!; }
  private is(value: string): boolean { return this.current.value === value && this.current.kind !== "eof"; }
  private accept(value: string): boolean { if (this.is(value)) { this.take(); return true; } return false; }
  private expect(value: string): Token {
    if (!this.is(value)) fault("syntax.expected", `Expected '${value}'.`, this.current);
    return this.take();
  }
  private kind(kind: TokenKind): Token {
    if (this.current.kind !== kind) fault("syntax.expected", `Expected ${kind}.`, this.current);
    return this.take();
  }
  private name(): Token {
    const token = this.kind("word");
    if (reserved.has(token.value)) fault("syntax.reserved_name", `'${token.value}' is reserved and cannot be a name.`, token);
    return token;
  }
  private id(): Token { return this.kind("id"); }
  private string(): string { return this.kind("string").value; }
  private ref(): Ref {
    if (this.current.kind === "id") { const token = this.take(); return { token, text: token.value, byId: true, absolute: false }; }
    const absolute = this.accept("::");
    const start = absolute ? this.previous : this.current;
    let text = this.name().value;
    while (this.accept(".")) text += `.${this.name().value}`;
    return { token: { ...start, text: (absolute ? "::" : "") + text, end: this.previous.end }, text, byId: false, absolute };
  }
  private typeRef(): TypeAST {
    if (this.current.kind === "builtin") { const token = this.take(); return { token, builtin: token.value }; }
    const ref = this.ref(); return { token: ref.token, ref };
  }
  private docBlock(): string | undefined {
    if (!this.accept("{")) return undefined;
    this.expect("doc"); const doc = this.string(); this.expect("}"); return doc;
  }
  private field(output: boolean): FieldAST {
    const token = this.take();
    const name = this.current.kind === "id" && output ? undefined : this.name();
    const id = this.id(); this.expect(":"); const type = this.typeRef();
    const doc = this.docBlock();
    return { token, end: this.previous, id, name, type, ...(doc === undefined ? {} : { doc }) };
  }
  private source(): SourceAST {
    const token = this.take();
    if (this.accept("path")) {
      const path = this.string(); const symbol = this.accept("symbol") ? this.string() : undefined;
      return { token, mode: "path", path, symbol };
    }
    this.expect("symbol"); return { token, mode: "symbol", symbol: this.string() };
  }
  private edge(parent?: EntityAST, forbidden = false): EdgeAST {
    const token = forbidden ? this.expect("forbid") : this.current;
    let from: Ref | undefined;
    if (!parent) { from = this.ref(); this.expect("->"); }
    let to: Ref;
    let kindToken: Token;
    let kind: string;
    if (parent) {
      kindToken = this.current; kind = this.kind("word").value; to = this.ref();
    } else {
      to = this.ref(); this.expect(":"); kindToken = this.current; kind = this.kind("word").value;
    }
    if (!relationKinds.has(kind)) fault("syntax.relationship_kind", `Unknown relationship kind '${kind}'.`, kindToken);
    const id = this.id(); const doc = this.docBlock();
    return { token, end: this.previous, id, kind, from, to, parent, ...(forbidden ? { forbidden } : {}), ...(doc === undefined ? {} : { doc }) };
  }
  private decision(): DecisionAST {
    const token = this.take(), id = this.id(), title = this.string();
    this.expect("{"); this.expect("because"); const because = this.string(); const end = this.expect("}");
    return { token, end, id, title, because };
  }
  private contract(): ContractAST {
    const token = this.take(), kindToken = this.kind("word");
    if (!contractKinds.has(kindToken.value)) fault("syntax.contract_kind", `Unknown contract kind '${kindToken.value}'.`, kindToken);
    const kind = kindToken.value as Contract["kind"];
    const id = this.id(), statement = this.string(); this.expect("{"); this.expect("verify");
    const mechanism = this.kind("word");
    let verification: Contract["verification"];
    if (mechanism.value === "documentation") verification = { kind: "documentation" };
    else if (["static", "test", "runtime"].includes(mechanism.value)) {
      const language = this.string(), expression = this.string();
      if (!language || !expression) fault("semantic.empty_check", "Check language and expression must be nonempty.", mechanism);
      verification = { kind: mechanism.value as "static" | "test" | "runtime", language, expression };
    } else fault("syntax.verification", `Unknown verification mechanism '${mechanism.value}'.`, mechanism);
    const end = this.expect("}"); return { token, end, id, kind, statement, verification };
  }
  private entity(parent?: EntityAST): EntityAST {
    const token = this.take(), kind = token.value as EntityKind, name = this.name(), id = this.id();
    const entity: EntityAST = { token, end: this.previous, id, name, kind, parent, children: [], edges: [], inputs: [], outputs: [], decisions: [], contracts: [] };
    if (!this.accept("{")) return entity;
    while (!this.is("}")) {
      if (this.current.kind === "eof") fault("syntax.expected", "Expected '}' to close entity.", this.current);
      if (entityKinds.has(this.current.value as EntityKind)) entity.children.push(this.entity(entity));
      else if (this.is("doc")) { const at = this.take(); if (entity.doc !== undefined) fault("semantic.duplicate_doc", "Entity has more than one doc statement.", at); entity.doc = this.string(); }
      else if (this.is("source")) { const at = this.current; if (entity.source) fault("semantic.duplicate_source", "Entity has more than one source statement.", at); entity.source = this.source(); }
      else if (this.is("input")) entity.inputs.push(this.field(false));
      else if (this.is("output")) entity.outputs.push(this.field(true));
      else if (this.is("decision")) entity.decisions.push(this.decision());
      else if (this.is("contract")) entity.contracts.push(this.contract());
      else if (this.is("forbid")) entity.edges.push(this.edge(entity, true));
      else if (relationKinds.has(this.current.value)) {
        const kind = this.take(); const to = this.ref(), id = this.id(), doc = this.docBlock();
        entity.edges.push({ token: kind, end: this.previous, kind: kind.value, id, to, parent: entity, ...(doc === undefined ? {} : { doc }) });
      } else fault("syntax.entity_item", `Unknown entity item '${this.current.text}'.`, this.current);
    }
    entity.end = this.take(); return entity;
  }
  private step(): VisitAST {
    const token = this.take(), id = this.id(), target = this.ref();
    return { kind: "visit", token, end: this.previous, id, target };
  }
  private interaction(): InteractionAST {
    const token = this.take(), id = this.id(), from = this.ref();
    this.expect("->"); const to = this.ref(); this.expect(":");
    const labelToken = this.current, label = this.string();
    if (!label.trim()) fault("semantic.interaction_label", "An interaction needs a nonempty label.", labelToken);
    return { kind: "interaction", token, end: this.previous, id, from, to, label };
  }
  private outcome(): OutcomeAST {
    const token = this.take(), name = this.name(), id = this.id();
    return { kind: "outcome", token, end: this.previous, id, name };
  }
  private flowItem(): StepAST {
    if (this.is("step")) return this.step();
    if (this.is("interact")) return this.interaction();
    if (this.is("branch")) return this.branch();
    if (this.is("choice")) return this.choice();
    if (this.is("outcome")) return this.outcome();
    fault("syntax.flow_item", "Expected step, interact, branch, choice, outcome, or '}' in flow.", this.current);
  }
  private branch(inChoice = false): BranchAST {
    const token = this.take(), name = this.name(), id = this.id();
    const condition = this.accept("when") ? this.string() : undefined;
    const otherwise = this.accept("otherwise") ? true as const : undefined;
    if (condition !== undefined && !condition.trim()) fault("semantic.branch_condition", "A branch condition must be nonempty.", name);
    if (condition !== undefined && otherwise) fault("syntax.branch_condition", "Use either 'when' or 'otherwise', not both.", name);
    if (inChoice && condition === undefined && !otherwise) fault("syntax.choice_condition", "A choice branch needs 'when' or 'otherwise'.", name);
    if (!inChoice && otherwise) fault("syntax.otherwise", "'otherwise' is only valid inside a choice.", name);
    this.expect("{");
    if (this.is("}")) fault("syntax.branch_start", "A branch must contain at least one flow item.", this.current);
    const steps: StepAST[] = [];
    while (!this.is("}")) steps.push(this.flowItem());
    return { kind: "branch", token, end: this.take(), id, name, condition, ...(otherwise ? { otherwise } : {}), steps };
  }
  private choice(): ChoiceAST {
    const token = this.take(), id = this.id(); this.expect("{");
    const branches: BranchAST[] = [];
    while (this.is("branch")) branches.push(this.branch(true));
    if (branches.length < 2) fault("syntax.choice_branches", "A choice needs at least two branches.", this.current);
    return { kind: "choice", token, end: this.expect("}"), id, branches };
  }
  private flow(): FlowAST {
    const token = this.take(), name = this.name(), id = this.id(); this.expect("{");
    const flow: FlowAST = { token, end: this.previous, name, id, actors: [], steps: [] };
    if (this.accept("doc")) flow.doc = this.string();
    while (this.is("actor")) {
      const at = this.take(), actorName = this.name(), actorId = this.id(), doc = this.docBlock();
      flow.actors.push({ token: at, end: this.previous, name: actorName, id: actorId, doc });
    }
    if (!this.is("step")) fault("syntax.flow_start", "A flow must start with a step.", this.current);
    while (!this.is("}")) flow.steps.push(this.flowItem());
    flow.end = this.take(); return flow;
  }
  parse(): DocumentAST {
    const result: DocumentAST = { entities: [], edges: [], flows: [] };
    while (this.current.kind !== "eof") {
      if (entityKinds.has(this.current.value as EntityKind)) result.entities.push(this.entity());
      else if (this.is("flow")) result.flows.push(this.flow());
      else if (this.is("forbid")) result.edges.push(this.edge(undefined, true));
      else if (this.current.kind === "word" || this.current.kind === "id" || this.is("::")) result.edges.push(this.edge());
      else fault("syntax.top_level", `Unexpected top-level construct '${this.current.text}'.`, this.current);
    }
    return result;
  }
}

function byId<T extends { id: string }>(items: T[]): T[] {
  return items.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Parse a caller-supplied model set. Files share one namespace, regardless of order. */
export function parseModel(files: readonly ModelFile[]): ParseResult {
  const errors: Diagnostic[] = [];
  const documents: DocumentAST[] = [];
  for (const file of files) {
    try { documents.push(new SyntaxParser(lex(file)).parse()); }
    catch (e) { if (e instanceof ParseFault) errors.push(e.diagnostic); else throw e; }
  }
  if (errors.length) return { ok: false, diagnostics: errors };
  const entitiesAST = documents.flatMap(d => d.entities);
  const edgesAST = documents.flatMap(d => d.edges);
  const flowsAST = documents.flatMap(d => d.flows);
  const allEntities: EntityAST[] = [];
  function flatten(e: EntityAST): void { allEntities.push(e); edgesAST.push(...e.edges); e.children.forEach(flatten); }
  entitiesAST.forEach(flatten);
  const ids = new Map<string, Token>();
  function error(code: string, message: string, at: Token): void {
    errors.push({ code, message, location: location(at), offending: at.text });
  }
  function register(token: Token): void {
    const prior = ids.get(token.value);
    if (prior) error("semantic.duplicate_id", `Duplicate ID @${token.value}; first declared at ${prior.file}:${prior.start.line}:${prior.start.column}.`, token);
    else ids.set(token.value, token);
  }
  const entityById = new Map<string, EntityAST>();
  const children = new Map<string | null, Map<string, EntityAST>>();
  function addEntity(e: EntityAST): void {
    register(e.id);
    if (!entityById.has(e.id.value)) entityById.set(e.id.value, e);
    const parent = e.parent?.id.value ?? null;
    let scope = children.get(parent);
    if (!scope) { scope = new Map(); children.set(parent, scope); }
    const prior = scope.get(e.name.value);
    if (prior) error("semantic.duplicate_name", `Duplicate sibling name '${e.name.value}'.`, e.name);
    else scope.set(e.name.value, e);
    const allowed = !e.parent || e.parent.kind === "module" ||
      ((e.parent.kind === "class" || e.parent.kind === "interface") && !["external", "module"].includes(e.kind));
    if (!allowed) error("semantic.containment", `${e.parent!.kind} cannot contain ${e.kind}.`, e.token);
    if (e.kind === "method" && e.parent?.kind !== "class" && e.parent?.kind !== "interface")
      error("semantic.containment", "A method needs a class or interface parent.", e.token);
    const inputNames = new Set<string>(), outputNames = new Set<string>();
    let unnamedOutput = false;
    for (const f of e.inputs) {
      register(f.id);
      if (inputNames.has(f.name!.value)) error("semantic.duplicate_input", `Duplicate input '${f.name!.value}'.`, f.name!);
      inputNames.add(f.name!.value);
    }
    for (const f of e.outputs) {
      register(f.id);
      if (f.name && outputNames.has(f.name.value)) error("semantic.duplicate_output", `Duplicate output '${f.name.value}'.`, f.name);
      if (f.name) outputNames.add(f.name.value);
      if (!f.name && unnamedOutput) error("semantic.duplicate_output", "Only one unnamed output is permitted.", f.id);
      if (!f.name) unnamedOutput = true;
    }
    e.decisions.forEach(d => register(d.id));
    e.contracts.forEach(c => register(c.id));
  }
  allEntities.forEach(addEntity);
  for (const edge of edgesAST) register(edge.id);
  for (const flow of flowsAST) {
    register(flow.id);
    const actorNames = new Set<string>();
    for (const actor of flow.actors) {
      register(actor.id);
      if (actorNames.has(actor.name.value)) error("semantic.duplicate_actor", `Duplicate actor name '${actor.name.value}'.`, actor.name);
      actorNames.add(actor.name.value);
    }
    const walk = (steps: StepAST[]): void => {
      const branchNames = new Set<string>();
      for (const step of steps) {
        register(step.id);
        if (step.kind === "branch") {
          if (branchNames.has(step.name.value)) error("semantic.duplicate_branch", `Duplicate sibling branch name '${step.name.value}'.`, step.name);
          branchNames.add(step.name.value);
          walk(step.steps);
        } else if (step.kind === "choice") {
          const alternatives = new Set<string>();
          let fallback = false;
          for (const branch of step.branches) {
            register(branch.id);
            if (alternatives.has(branch.name.value)) error("semantic.duplicate_branch", `Duplicate choice branch name '${branch.name.value}'.`, branch.name);
            alternatives.add(branch.name.value);
            if (branch.otherwise && fallback) error("semantic.duplicate_otherwise", "A choice can have only one otherwise branch.", branch.name);
            if (branch.otherwise) fallback = true;
            walk(branch.steps);
          }
        }
      }
    };
    walk(flow.steps);
    function sequenceTerminal(steps: StepAST[]): boolean {
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i]!;
        let terminal = step.kind === "outcome";
        if (step.kind === "branch") sequenceTerminal(step.steps);
        if (step.kind === "choice") terminal = step.branches.map(branch => sequenceTerminal(branch.steps)).every(Boolean);
        if (terminal) {
          if (steps[i + 1]) error("semantic.unreachable_flow", "No flow item can follow a terminal outcome on every path.", steps[i + 1]!.token);
          return true;
        }
      }
      return false;
    }
    sequenceTerminal(flow.steps);
  }
  const flowNames = new Set<string>();
  for (const flow of flowsAST) {
    if (flowNames.has(flow.name.value)) error("semantic.duplicate_flow", `Duplicate flow name '${flow.name.value}'.`, flow.name);
    flowNames.add(flow.name.value);
  }
  function resolve(ref: Ref, scope?: EntityAST): EntityAST | undefined {
    if (ref.byId) {
      const match = entityById.get(ref.text);
      if (!match) error("semantic.unknown_node", `Unknown entity @${ref.text}.`, ref.token);
      return match;
    }
    const segments = ref.text.split(".");
    let first: EntityAST | undefined;
    if (!ref.absolute) {
      for (let current = scope; current; current = current.parent) {
        first = children.get(current.id.value)?.get(segments[0]!);
        if (first) break;
      }
    }
    first ??= children.get(null)?.get(segments[0]!);
    if (!first) { error("semantic.unknown_node", `Unknown entity '${segments[0]}'.`, ref.token); return undefined; }
    let target = first;
    for (const segment of segments.slice(1)) {
      const next = children.get(target.id.value)?.get(segment);
      if (!next) { error("semantic.unknown_node", `Unknown child '${segment}' in '${ref.text}'.`, ref.token); return undefined; }
      target = next;
    }
    return target;
  }
  function typeOf(type: TypeAST, scope: EntityAST): TypeReference | undefined {
    if (type.builtin) {
      if (!builtins.has(type.builtin)) { error("semantic.unknown_builtin", `Unknown builtin type $${type.builtin}.`, type.token); return undefined; }
      return { kind: "builtin", name: type.builtin as BuiltinType };
    }
    const target = resolve(type.ref!, scope);
    if (target && !["class", "interface", "enum", "type"].includes(target.kind)) error("semantic.type_target", `A type reference cannot target ${target.kind}.`, type.token);
    return target ? { kind: "entity", entity: target.id.value } : undefined;
  }
  function normalizePath(path: string, at: Token): string {
    if (!path || path.startsWith("/") || path.includes("\\") || /^[A-Za-z]:/.test(path)) {
      error("semantic.source_path", "Source path must be repository-relative and use '/' separators.", at); return path;
    }
    const parts: string[] = [];
    for (const part of path.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") { if (!parts.length) error("semantic.source_path", "Source path escapes the repository root.", at); else parts.pop(); }
      else parts.push(part);
    }
    if (!parts.length) error("semantic.source_path", "Source path cannot resolve to the repository root.", at);
    return parts.join("/");
  }
  const normalizedEntities: Entity[] = [];
  function lowerEntity(e: EntityAST, inherited?: SourceMapping): void {
    let context = inherited;
    let source: SourceMapping | undefined;
    if (e.source?.mode === "path") {
      const symbol = e.source.symbol;
      if (symbol === "") error("semantic.source_symbol", "Source symbol cannot be empty.", e.source.token);
      source = { path: normalizePath(e.source.path!, e.source.token), symbol: symbol === undefined ? [] : [symbol] };
      context = source;
    } else if (e.source) {
      if (!inherited) error("semantic.source_context", "A source symbol requires an ancestor source path.", e.source.token);
      if (!e.source.symbol) error("semantic.source_symbol", "Source symbol cannot be empty.", e.source.token);
      if (inherited) { source = { path: inherited.path, symbol: [...inherited.symbol, e.source.symbol!] }; context = source; }
    }
    const lowerField = (f: FieldAST): Input | Output => ({
      id: f.id.value, ...(f.name ? { name: f.name.value } : {}),
      type: typeOf(f.type, e) ?? { kind: "builtin", name: "unknown" },
      ...(f.doc === undefined ? {} : { documentation: f.doc }), location: location(f.token, f.end),
    });
    normalizedEntities.push({
      id: e.id.value, name: e.name.value,
      kind: e.kind === "function" && (e.parent?.kind === "class" || e.parent?.kind === "interface") ? "method" : e.kind,
      ...(e.doc === undefined ? {} : { documentation: e.doc }), ...(source ? { source } : {}),
      inputs: e.inputs.map(f => lowerField(f) as Input), outputs: e.outputs.map(f => lowerField(f) as Output),
      decisions: byId(e.decisions.map((d): Decision => ({ id: d.id.value, title: d.title, because: d.because, location: location(d.token, d.end) }))),
      contracts: byId(e.contracts.map((c): Contract => ({ id: c.id.value, kind: c.kind, statement: c.statement, verification: c.verification, location: location(c.token, c.end) }))),
      location: location(e.token, e.end),
    });
    e.children.forEach(child => lowerEntity(child, context));
  }
  entitiesAST.forEach(e => lowerEntity(e));
  const relationships: Relationship[] = [];
  const forbiddenRelationships: ForbiddenRelationship[] = [];
  for (const e of allEntities) if (e.parent) {
    relationships.push({ id: `contains:${e.id.value}`, kind: "contains", from: e.parent.id.value, to: e.id.value, location: location(e.token, e.end) });
  }
  for (const edge of edgesAST) {
    const from = edge.parent ?? resolve(edge.from!);
    const to = resolve(edge.to, edge.parent);
    if (to && ((edge.kind === "implements" && to.kind !== "interface") ||
      (edge.kind === "calls" && !["function", "method"].includes(to.kind)) ||
      (edge.kind === "returns" && !["class", "interface", "enum", "type"].includes(to.kind)))) {
      error("semantic.relationship_target", `${edge.kind} cannot target ${to.kind}.`, edge.to.token);
    }
    if (from && to) (edge.forbidden ? forbiddenRelationships : relationships).push({
      id: edge.id.value, kind: edge.kind as RelationshipKind, from: from.id.value, to: to.id.value,
      ...(edge.doc === undefined ? {} : { documentation: edge.doc }), location: location(edge.token, edge.end),
    });
  }
  const flows: Flow[] = flowsAST.map(flow => {
    const actors: Actor[] = flow.actors.map(a => ({ id: a.id.value, name: a.name.value, ...(a.doc === undefined ? {} : { documentation: a.doc }), location: location(a.token, a.end) }));
    const byActorName = new Map(actors.map(a => [a.name, a]));
    const byActorId = new Map(actors.map(a => [a.id, a]));
    function targetOf(ref: Ref): FlowTarget {
      const actor = ref.byId ? byActorId.get(ref.text) : !ref.absolute && !ref.text.includes(".") ? byActorName.get(ref.text) : undefined;
      if (actor) return { kind: "actor", actor: actor.id };
      if (ref.byId && !entityById.has(ref.text)) {
        const owner = flowsAST.find(f => f.actors.some(a => a.id.value === ref.text));
        if (owner && owner !== flow) error("semantic.actor_scope", `Actor @${ref.text} belongs to another flow.`, ref.token);
        else error("semantic.unknown_node", `Unknown flow target @${ref.text}.`, ref.token);
        return { kind: "entity", entity: ref.text };
      }
      const entity = ref.byId ? entityById.get(ref.text) : resolve(ref);
      return { kind: "entity", entity: entity?.id.value ?? ref.text };
    }
    function branchOf(s: BranchAST): Branch {
      return { kind: "branch", id: s.id.value, name: s.name.value,
        ...(s.condition === undefined ? {} : { condition: s.condition }),
        ...(s.otherwise ? { otherwise: true as const } : {}),
        steps: stepsOf(s.steps), location: location(s.token, s.end) };
    }
    function stepsOf(steps: StepAST[]): FlowStep[] {
      return steps.map(s => {
        if (s.kind === "branch") return branchOf(s);
        if (s.kind === "choice") return { kind: "choice", id: s.id.value,
          branches: s.branches.map(branchOf), location: location(s.token, s.end) } satisfies Choice;
        if (s.kind === "interaction") return { kind: "interaction", id: s.id.value,
          from: targetOf(s.from), to: targetOf(s.to), label: s.label,
          location: location(s.token, s.end) } satisfies Interaction;
        if (s.kind === "outcome") return { kind: "outcome", id: s.id.value,
          name: s.name.value, location: location(s.token, s.end) } satisfies Outcome;
        return { kind: "visit", id: s.id.value, target: targetOf(s.target),
          location: location(s.token, s.end) } satisfies Visit;
      });
    }
    return { id: flow.id.value, name: flow.name.value, ...(flow.doc === undefined ? {} : { documentation: flow.doc }),
      actors: byId(actors), steps: stepsOf(flow.steps), location: location(flow.token, flow.end) };
  });
  if (errors.length) return { ok: false, diagnostics: errors };
  return { ok: true, diagnostics: [], model: {
    schemaVersion: IR_VERSION, entities: byId(normalizedEntities), relationships: byId(relationships),
    ...(forbiddenRelationships.length ? { forbiddenRelationships: byId(forbiddenRelationships) } : {}), flows: byId(flows),
  } };
}

export function formatDiagnostic(diagnostic: Diagnostic): string {
  const { file, start } = diagnostic.location;
  return `${file}:${start.line}:${start.column}: ${diagnostic.code}: ${diagnostic.message}`;
}
