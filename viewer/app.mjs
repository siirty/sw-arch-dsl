import { projectGraph } from "/projection.js";

const viewport = document.querySelector("#viewport");
const canvas = document.querySelector("#canvas");
const nodeLayer = document.querySelector("#nodes");
const edgeLayer = document.querySelector("#edges");
const inspector = document.querySelector("#inspector");
const summary = document.querySelector("#summary");
const svgNS = "http://www.w3.org/2000/svg";
const width = 230;
const column = 365;
const rowHeight = 116;
let model;
let selected = decodeURIComponent(location.hash.slice(1));
const expanded = new Set();

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}
function section(title) {
  inspector.append(element("h2", "", title));
}
function named(id) {
  return model.entities.find(entity => entity.id === id)?.name ?? id;
}
function select(id, reveal = false) {
  if (reveal) {
    const projection = projectGraph(model, expanded);
    for (const ancestor of projection.ancestors.get(id)?.slice(0, -1) ?? []) expanded.add(ancestor);
  }
  selected = id;
  location.hash = encodeURIComponent(id);
  render();
  if (reveal) nodeLayer.querySelectorAll(".card").forEach(card => {
    if (card.dataset.id === id) card.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
}
function inspect() {
  inspector.replaceChildren();
  const entity = model.entities.find(item => item.id === selected);
  if (!entity) {
    inspector.append(element("div", "empty", "Select a node to see its purpose, contracts, source mapping, and relationships."));
    return;
  }
  inspector.append(element("div", "eyebrow", entity.kind), element("h1", "", entity.name), element("div", "identifier", entity.id));
  if (entity.documentation) inspector.append(element("p", "", entity.documentation));
  if (entity.source) {
    section("Source mapping");
    inspector.append(element("div", "code", entity.source.path + (entity.source.symbol.length ? ` → ${entity.source.symbol.join(".")}` : "")));
  }
  if (entity.inputs.length || entity.outputs.length) {
    section("Boundary");
    for (const input of entity.inputs) inspector.append(element("p", "", `In · ${input.name}: ${input.type.kind === "entity" ? named(input.type.entity) : input.type.name}`));
    for (const output of entity.outputs) inspector.append(element("p", "", `Out · ${output.name ?? "result"}: ${output.type.kind === "entity" ? named(output.type.entity) : output.type.name}`));
  }
  if (entity.decisions.length) {
    section("Design decisions");
    for (const decision of entity.decisions) {
      const box = element("div", "detail");
      box.append(element("strong", "", decision.title), element("p", "", decision.because));
      inspector.append(box);
    }
  }
  if (entity.contracts.length) {
    section("Contracts · requested verification");
    for (const contract of entity.contracts) {
      const box = element("div", "detail");
      box.append(element("strong", "", contract.kind), element("p", "", contract.statement),
        element("div", "identifier", contract.verification.kind + (contract.verification.language ? ` · ${contract.verification.language}` : "")));
      inspector.append(box);
    }
  }
  const relations = model.relationships.filter(item => item.from === selected || item.to === selected);
  if (relations.length) {
    section("Relationships");
    for (const relation of relations) {
      const outgoing = relation.from === selected;
      const target = outgoing ? relation.to : relation.from;
      const button = element("button", "relation", `${outgoing ? "→" : "←"} ${relation.kind} · ${named(target)}`);
      button.type = "button";
      button.append(element("small", "", relation.documentation ?? relation.id));
      button.addEventListener("click", () => select(target, true));
      inspector.append(button);
    }
  }
  const forbidden = (model.forbiddenRelationships ?? []).filter(item => item.from === selected || item.to === selected);
  if (forbidden.length) {
    section("Forbidden relationships");
    for (const relation of forbidden) inspector.append(element("p", "", `${named(relation.from)} must not ${relation.kind} ${named(relation.to)}`));
  }
  if (entity.location) {
    section("Model location");
    inspector.append(element("div", "code", `${entity.location.file}:${entity.location.start.line}:${entity.location.start.column}`));
  }
}

function render() {
  if (!model) return;
  const projection = projectGraph(model, expanded);
  summary.textContent = `${model.entities.length} entities · ${projection.nodes.length} visible · ${model.relationships.filter(r => r.kind !== "contains").length} links`;
  const byId = new Map(projection.nodes.map(node => [node.entity.id, node]));
  const children = new Map();
  for (const node of projection.nodes) {
    if (!node.parent) continue;
    const siblings = children.get(node.parent) ?? [];
    siblings.push(node.entity.id);
    children.set(node.parent, siblings);
  }
  const positions = new Map();
  let nextRow = 0;
  function place(node) {
    const kids = children.get(node.entity.id) ?? [];
    let y;
    if (kids.length) {
      for (const id of kids) place(byId.get(id));
      y = (positions.get(kids[0]).y + positions.get(kids.at(-1)).y) / 2;
    } else y = 42 + nextRow++ * rowHeight;
    positions.set(node.entity.id, { x: 48 + node.depth * column, y });
  }
  for (const node of projection.nodes) if (!node.parent) place(node);
  const graphWidth = Math.max(760, 330 + Math.max(0, ...projection.nodes.map(node => node.depth)) * column);
  const graphHeight = Math.max(400, 115 + nextRow * rowHeight);
  canvas.style.width = `${graphWidth}px`;
  canvas.style.height = `${graphHeight}px`;
  edgeLayer.setAttribute("viewBox", `0 0 ${graphWidth} ${graphHeight}`);
  edgeLayer.setAttribute("width", graphWidth);
  edgeLayer.setAttribute("height", graphHeight);
  nodeLayer.replaceChildren();
  edgeLayer.replaceChildren();
  const defs = document.createElementNS(svgNS, "defs");
  for (const [id, color] of [["arrow", "#a5b5c8"], ["arrow-active", "#3276d4"]]) {
    const marker = document.createElementNS(svgNS, "marker");
    for (const [key, value] of Object.entries({ id, markerWidth: "8", markerHeight: "8", refX: "7", refY: "4", orient: "auto", markerUnits: "userSpaceOnUse" })) marker.setAttribute(key, value);
    const arrow = document.createElementNS(svgNS, "path");
    arrow.setAttribute("d", "M 0 0 L 8 4 L 0 8 Z");
    arrow.setAttribute("fill", color);
    marker.append(arrow); defs.append(marker);
  }
  edgeLayer.append(defs);
  for (const edge of projection.edges) {
    const a = positions.get(edge.from), b = positions.get(edge.to);
    if (!a || !b) continue;
    const forward = a.x <= b.x;
    const x1 = a.x + (forward ? width : 0), x2 = b.x + (forward ? 0 : width);
    const y1 = a.y + 39, y2 = b.y + 39;
    const bend = Math.max(45, Math.abs(x2 - x1) * .45);
    const path = document.createElementNS(svgNS, "path");
    const active = selected === edge.from || selected === edge.to || edge.relationships.some(r => r.from === selected || r.to === selected);
    path.setAttribute("class", `edge${active ? " active" : ""}`);
    path.setAttribute("d", `M ${x1} ${y1} C ${x1 + (forward ? bend : -bend)} ${y1}, ${x2 - (forward ? bend : -bend)} ${y2}, ${x2} ${y2}`);
    path.setAttribute("marker-end", `url(#arrow${active ? "-active" : ""})`);
    edgeLayer.append(path);
    const label = document.createElementNS(svgNS, "text");
    label.setAttribute("class", "edge-label");
    label.setAttribute("x", String((x1 + x2) / 2));
    label.setAttribute("y", String((y1 + y2) / 2 - 7));
    label.setAttribute("text-anchor", "middle");
    label.textContent = `${edge.kinds.join(" + ")}${edge.relationships.length > 1 ? ` ×${edge.relationships.length}` : ""}`;
    edgeLayer.append(label);
  }
  for (const node of projection.nodes) {
    const { entity } = node;
    const at = positions.get(entity.id);
    const card = element("div", `card ${entity.kind}${selected === entity.id ? " selected" : ""}`);
    card.style.left = `${at.x}px`;
    card.style.top = `${at.y}px`;
    card.dataset.id = entity.id;
    card.role = "button"; card.tabIndex = 0;
    card.setAttribute("aria-label", `${entity.kind} ${entity.name}`);
    card.append(element("span", "kind", entity.kind), element("span", "name", entity.name));
    if (node.childCount || node.hiddenInternalCount) card.append(element("span", "meta", [node.childCount ? `${node.childCount} children` : "", node.hiddenInternalCount ? `${node.hiddenInternalCount} internal links` : ""].filter(Boolean).join(" · ")));
    card.addEventListener("click", () => select(entity.id));
    card.addEventListener("keydown", event => { if (event.target === card && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); select(entity.id); } });
    if (node.childCount) {
      const button = element("button", "toggle", expanded.has(entity.id) ? "−" : "+");
      button.type = "button";
      button.setAttribute("aria-label", `${expanded.has(entity.id) ? "Collapse" : "Expand"} ${entity.name}`);
      button.setAttribute("aria-expanded", String(expanded.has(entity.id)));
      button.addEventListener("click", event => { event.stopPropagation(); expanded.has(entity.id) ? expanded.delete(entity.id) : expanded.add(entity.id); render(); });
      card.append(button);
    }
    nodeLayer.append(card);
  }
  inspect();
}

document.querySelector("#collapse").addEventListener("click", () => { expanded.clear(); render(); viewport.scrollTo(0, 0); });
document.querySelector("#upload").addEventListener("change", async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const candidate = JSON.parse(await file.text());
    if (candidate.schemaVersion !== "0" || !Array.isArray(candidate.entities) || !Array.isArray(candidate.relationships)) throw new Error("Expected a normalized IR v0 JSON model.");
    model = candidate; expanded.clear(); selected = ""; location.hash = ""; render();
  } catch (error) { alert(`Could not open model: ${error.message}`); }
});
window.addEventListener("hashchange", () => {
  const id = decodeURIComponent(location.hash.slice(1));
  if (id !== selected && model) select(id, true);
});
try {
  const response = await fetch("/model.json");
  if (!response.ok) throw new Error("Model unavailable");
  model = await response.json();
  if (selected) {
    const projection = projectGraph(model, expanded);
    for (const ancestor of projection.ancestors.get(selected)?.slice(0, -1) ?? []) expanded.add(ancestor);
  }
  render();
} catch (error) { inspector.textContent = `Could not load model: ${error.message}`; }
