import { projectGraph } from "/projection.js";
import { projectFlow } from "/flow-projection.js";
import { projectReview } from "/review-projection.js";
import { layoutGraph } from "/layout.mjs";

const viewport = document.querySelector("#viewport");
const canvas = document.querySelector("#canvas");
const graph = document.querySelector("#graph");
const nodeLayer = document.querySelector("#nodes");
const edgeLayer = document.querySelector("#edges");
const inspector = document.querySelector("#inspector");
const summary = document.querySelector("#summary");
const flowPanel = document.querySelector("#flow-panel");
const flowSelect = document.querySelector("#flow-select");
const branchControls = document.querySelector("#branch-controls");
const timeline = document.querySelector("#flow-timeline");
const reviewPanel = document.querySelector("#review-panel");
const reviewChanges = document.querySelector("#review-changes");
const reviewFindings = document.querySelector("#review-findings");
const svgNS = "http://www.w3.org/2000/svg";
const width = 230;
const minZoom = 0.35;
const maxZoom = 2.5;
let zoom = 1;
let graphWidth = 760;
let graphHeight = 400;
let model;
let selected = decodeURIComponent(location.hash.slice(1));
const expanded = new Set();
const nodeOffsets = new Map();
let graphCache;
let dragging;
let panning;
let flowId = "";
let branchSelections = {};
let stepIndex = 0;
let timer;
let sourceOpenId = "";
let sourceResult;
let sourceRequest = 0;
let serverModel = true;
let review;
let headModel;
let reviewSide = "head";
let reviewSelection;

function pause() {
  if (timer) clearInterval(timer);
  timer = undefined;
  document.querySelector("#play").textContent = "Play";
}

function targetId(target) {
  return target.kind === "actor" ? target.actor : target.entity;
}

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
  return model.entities.find(entity => entity.id === id)?.name
    ?? model.flows?.find(flow => flow.id === flowId)?.actors.find(actor => actor.id === id)?.name ?? id;
}
function displayName(item) { return item?.name ?? item?.id ?? "unknown"; }
function changeLabel(group, change) {
  const value = change.after ?? change.before;
  if (group === "relationships" || group === "forbiddenRelationships")
    return `${value.kind} · ${value.from} → ${value.to}`;
  return displayName(value);
}
function changeDetail(group, change) {
  const value = change.after ?? change.before;
  return group === "entities" ? `${value.kind} · @${change.id}`
    : group === "flows" ? `flow · @${change.id}` : `@${change.id}`;
}
function setReviewSide(side) {
  if (!review) return;
  pause(); reviewSide = side;
  model = side === "base" ? review.baseModel : headModel;
  selected = ""; reviewSelection = undefined; location.hash = "";
  sourceOpenId = ""; sourceResult = undefined; sourceRequest++;
  expanded.clear(); flowId = ""; branchSelections = {}; stepIndex = 0;
  nodeOffsets.clear();
  renderReview(); render();
}
function openReviewItem(group, change) {
  const side = change.change === "removed" ? "base" : "head";
  if (reviewSide !== side) setReviewSide(side);
  if (group === "entities") { select(change.id, true); return; }
  if (group === "flows") {
    pause(); selected = ""; reviewSelection = { group, change };
    flowId = change.id; branchSelections = {}; stepIndex = 0; render();
    flowPanel.scrollIntoView({ block: "nearest" }); return;
  }
  reviewSelection = { group, change };
  selected = ""; location.hash = ""; render();
}
function appendChangeDetails(group, change) {
  inspector.append(element("h2", "", `Model change · ${change.change}${change.documentationOnly ? " · prose only" : ""}`));
  if (change.change !== "modified") return;
  for (const field of change.fields ?? []) {
    const box = element("div", "review-field");
    box.append(element("strong", "", field));
    for (const [label, snapshot] of [["Base", change.before], ["Head", change.after]]) {
      const value = snapshot?.[field];
      const line = element("pre", "", `${label}: ${value === undefined ? "(absent)" : JSON.stringify(value, null, 2)}`);
      box.append(line);
    }
    inspector.append(box);
  }
  if (group === "flows" && change.affectedStepIds?.length)
    inspector.append(element("p", "", `Affected steps: ${change.affectedStepIds.join(", ")}`));
}
function reviewEntry(label, detail, className, action) {
  const button = element("button", `review-entry ${className}`, label);
  button.type = "button";
  button.append(element("small", "", detail));
  button.addEventListener("click", action);
  return button;
}
function renderReview() {
  reviewPanel.hidden = !review;
  document.querySelector(".review-legend").hidden = !review;
  if (!review) return;
  document.querySelector("#review-revisions").textContent = `${review.base.slice(0, 12)} → ${review.head.slice(0, 12)}`;
  for (const side of ["head", "base"])
    document.querySelector(`#review-${side}`).setAttribute("aria-pressed", String(side === reviewSide));
  const diff = review.diff;
  const changes = [diff.entities, diff.relationships, diff.forbiddenRelationships, diff.flows];
  const count = changes.reduce((sum, items) => sum + items.length, 0);
  const findings = review.conformance.checks.filter(check => check.status !== "pass");
  const errors = findings.filter(check => check.status === "fail" && check.severity === "error").length;
  const warnings = findings.filter(check => check.status === "fail" && check.severity === "warning").length;
  const unverified = findings.filter(check => check.status === "unverified").length;
  const stats = [
    `${count} changed items`, `${diff.entities.length} nodes`,
    `${diff.relationships.length + diff.forbiddenRelationships.length} relationships`,
    `${diff.flows.length} flows`, `${diff.containmentMoves.length} moves`,
    review.conformance.discoveryFailed ? "Conformance unavailable" : `${errors} errors`,
    `${warnings} warnings`, `${unverified} unverified`,
  ];
  document.querySelector("#review-summary").replaceChildren(...stats.map(stat => element("span", "review-stat", stat)));
  // Assurance first: the reviewer reads scope of evidence before any finding.
  const assurance = review.conformance.assurance;
  if (assurance) {
    const levelText = { "fully-verified": "fully verified", partial: "partially mapped",
      indeterminate: "illustrative only (insufficient coverage)", failed: "failed", invalid: "invalid" }[assurance.level];
    const line = element("p", "review-note assurance-summary",
      `Assurance: ${levelText} — ${assurance.mappedEntities}/${assurance.mappableEntities} entities mapped, ` +
      `${assurance.verifiedRelationships}/${assurance.declaredSupportedRelationships} supported relationships verified, ` +
      `${assurance.discoveredSourceFiles} source files discovered.`);
    line.setAttribute("role", "status");
    reviewFindings.replaceChildren(element("h2", "", "Head conformance"), line);
    reviewFindings.dataset.hasAssurance = "1";
  } else {
    reviewFindings.replaceChildren(element("h2", "", "Head conformance"));
  }
  reviewChanges.replaceChildren(element("h2", "", "Declared changes"));
  for (const [group, items] of [["entities", diff.entities], ["relationships", diff.relationships],
    ["forbiddenRelationships", diff.forbiddenRelationships], ["flows", diff.flows]]) {
    for (const change of items) reviewChanges.append(reviewEntry(
      `${change.change} ${changeLabel(group, change)}`, changeDetail(group, change), change.change,
      () => openReviewItem(group, change)));
  }
  for (const move of diff.containmentMoves) reviewChanges.append(reviewEntry(
    `moved ${headModel.entities.find(entity => entity.id === move.entityId)?.name ?? move.entityId}`,
    `${move.fromParent ?? "root"} → ${move.toParent ?? "root"}`, "changed",
    () => openReviewItem("entities", diff.entities.find(item => item.id === move.entityId)
      ?? { id: move.entityId, change: "modified", fields: [], before: review.baseModel.entities.find(item => item.id === move.entityId),
        after: headModel.entities.find(item => item.id === move.entityId) })));
  if (!count && !diff.containmentMoves.length) reviewChanges.append(element("p", "review-note", "No declared model changes. Implementation changes may still exist."));
  if (!reviewFindings.dataset.hasAssurance) reviewFindings.replaceChildren(element("h2", "", "Head conformance"));
  delete reviewFindings.dataset.hasAssurance;
  if (review.conformance.discoveryFailed) {
    for (const diagnostic of review.conformance.diagnostics)
      reviewFindings.append(element("p", "review-entry fail", `Discovery failed · ${diagnostic.message}`));
  } else if (!findings.length) reviewFindings.append(element("p", "review-note", "No conformance findings within static coverage."));
  for (const check of findings) reviewFindings.append(reviewEntry(
    `${check.status} · ${check.message}`, `${check.verification} · ${check.code} · @${check.subject}`,
    check.status, () => {
      if (reviewSide !== "head") setReviewSide("head");
      const entity = headModel.entities.find(item => item.id === check.subject || item.contracts.some(c => c.id === check.subject));
      if (entity) select(entity.id, true);
      else {
        const relation = [...(headModel.relationships ?? []), ...(headModel.forbiddenRelationships ?? [])].find(item => item.id === check.subject);
        reviewSelection = { check, relation }; selected = ""; location.hash = ""; render();
      }
    }));
}
document.querySelector("#review-head").addEventListener("click", () => setReviewSide("head"));
document.querySelector("#review-base").addEventListener("click", () => setReviewSide("base"));
function select(id, reveal = false, updateUrl = true) {
  reviewSelection = undefined;
  const changed = selected !== id;
  if (changed) { sourceOpenId = ""; sourceResult = undefined; sourceRequest++; }
  if (reveal) {
    const projection = projectGraph(model, expanded);
    for (const ancestor of projection.ancestors.get(id)?.slice(0, -1) ?? []) expanded.add(ancestor);
  }
  selected = id;
  if (updateUrl && changed) history.pushState(null, "", `#${encodeURIComponent(id)}`);
  render();
  if (reveal) revealCard(id);
}
function revealCard(id) {
  const card = [...nodeLayer.querySelectorAll(".card")].find(item => item.dataset.id === id);
  if (!card) return;
  const left = card.offsetLeft * zoom, top = card.offsetTop * zoom;
  if (left < viewport.scrollLeft) viewport.scrollLeft = left - 25;
  else if (left + card.offsetWidth * zoom > viewport.scrollLeft + viewport.clientWidth)
    viewport.scrollLeft = left + card.offsetWidth * zoom - viewport.clientWidth + 25;
  if (top < viewport.scrollTop) viewport.scrollTop = top - 25;
  else if (top + card.offsetHeight * zoom > viewport.scrollTop + viewport.clientHeight)
    viewport.scrollTop = top + card.offsetHeight * zoom - viewport.clientHeight + 25;
}
function sizeGraph() {
  graph.style.width = `${graphWidth}px`;
  graph.style.height = `${graphHeight}px`;
  graph.style.transform = `scale(${zoom})`;
  canvas.style.width = `${graphWidth * zoom}px`;
  canvas.style.height = `${graphHeight * zoom}px`;
  document.querySelector("#zoom-level").textContent = `${Math.round(zoom * 100)}%`;
  document.querySelector("#zoom-out").disabled = zoom <= minZoom;
  document.querySelector("#zoom-in").disabled = zoom >= maxZoom;
}
function setZoom(value, clientX, clientY) {
  const next = Math.round(Math.max(minZoom, Math.min(maxZoom, value)) * 1000) / 1000;
  if (next === zoom) return;
  const bounds = viewport.getBoundingClientRect();
  const x = clientX === undefined ? viewport.clientWidth / 2 : clientX - bounds.left;
  const y = clientY === undefined ? viewport.clientHeight / 2 : clientY - bounds.top;
  const logicalX = (viewport.scrollLeft + x) / zoom;
  const logicalY = (viewport.scrollTop + y) / zoom;
  zoom = next;
  sizeGraph();
  viewport.scrollLeft = logicalX * zoom - x;
  viewport.scrollTop = logicalY * zoom - y;
}
viewport.addEventListener("wheel", event => {
  event.preventDefault();
  setZoom(zoom * Math.exp(-event.deltaY * 0.001), event.clientX, event.clientY);
}, { passive: false });
document.querySelector("#zoom-in").addEventListener("click", () => setZoom(zoom * 1.25));
document.querySelector("#zoom-out").addEventListener("click", () => setZoom(zoom / 1.25));
document.querySelector("#zoom-reset").addEventListener("click", () => setZoom(1));
function startDrag(event, id, layout, projection) {
  if (event.button !== 0 || event.target.closest(".toggle")) return;
  pause();
  const descendants = projection.nodes.filter(node => projection.ancestors.get(node.entity.id)?.includes(id));
  const minX = Math.min(...(descendants.length ? descendants.map(node => layout.positions.get(node.entity.id).x) : [layout.positions.get(id).x]));
  const minY = Math.min(...(descendants.length ? descendants.map(node => layout.positions.get(node.entity.id).y) : [layout.positions.get(id).y]));
  dragging = {
    id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
    offset: nodeOffsets.get(id) ?? { x: 0, y: 0 }, minX, minY, moved: false,
    affected: new Set([id, ...descendants.map(node => node.entity.id)]),
    positions: layout.positions,
  };
}
function edgeGeometry(a, b) {
  const horizontal = Math.abs(a.x - b.x) > Math.abs(a.y - b.y);
  const forward = horizontal ? a.x <= b.x : a.y <= b.y;
  const x1 = horizontal ? a.x + (forward ? width : 0) : a.x + width / 2;
  const x2 = horizontal ? b.x + (forward ? 0 : width) : b.x + width / 2;
  const y1 = horizontal ? a.y + 39 : a.y + (forward ? 78 : 0);
  const y2 = horizontal ? b.y + 39 : b.y + (forward ? 0 : 78);
  const bend = Math.max(35, (horizontal ? Math.abs(x2 - x1) : Math.abs(y2 - y1)) * .45);
  return { d: horizontal
    ? `M ${x1} ${y1} C ${x1 + (forward ? bend : -bend)} ${y1}, ${x2 - (forward ? bend : -bend)} ${y2}, ${x2} ${y2}`
    : `M ${x1} ${y1} C ${x1} ${y1 + (forward ? bend : -bend)}, ${x2} ${y2 - (forward ? bend : -bend)}, ${x2} ${y2}`,
  x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 7 };
}
function paintDrag() {
  if (!dragging?.moved) return;
  const deltaX = nodeOffsets.get(dragging.id).x - dragging.offset.x;
  const deltaY = nodeOffsets.get(dragging.id).y - dragging.offset.y;
  const translate = `translate(${deltaX}px, ${deltaY}px)`;
  for (const card of nodeLayer.querySelectorAll(".card"))
    if (dragging.affected.has(card.dataset.id)) card.style.transform = translate;
  for (const boundary of nodeLayer.querySelectorAll(".group-boundary"))
    if (dragging.affected.has(boundary.dataset.id)) boundary.style.transform = translate;
  const position = id => {
    const point = dragging.positions.get(id);
    return point && dragging.affected.has(id) ? { x: point.x + deltaX, y: point.y + deltaY } : point;
  };
  for (const path of edgeLayer.querySelectorAll(".edge, .flow-edge")) {
    if (!dragging.affected.has(path.dataset.from) && !dragging.affected.has(path.dataset.to)) continue;
    const a = position(path.dataset.from), b = position(path.dataset.to);
    if (path.classList.contains("flow-edge")) setFlowPath(path, a, b, Number(path.dataset.index));
    else {
      const geometry = edgeGeometry(a, b);
      path.setAttribute("d", geometry.d);
      const label = path.nextElementSibling;
      label.setAttribute("x", String(geometry.x)); label.setAttribute("y", String(geometry.y));
    }
  }
}
viewport.addEventListener("pointerdown", event => {
  if (event.button !== 0 || event.target.closest(".card")) return;
  panning = {
    pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
    scrollLeft: viewport.scrollLeft, scrollTop: viewport.scrollTop,
  };
  viewport.setPointerCapture(event.pointerId);
  viewport.classList.add("panning");
  event.preventDefault();
});
window.addEventListener("pointermove", event => {
  if (panning && event.pointerId === panning.pointerId) {
    viewport.scrollLeft = panning.scrollLeft - (event.clientX - panning.startX);
    viewport.scrollTop = panning.scrollTop - (event.clientY - panning.startY);
    event.preventDefault();
    return;
  }
  if (!dragging || event.pointerId !== dragging.pointerId) return;
  const screenDx = event.clientX - dragging.startX, screenDy = event.clientY - dragging.startY;
  if (!dragging.moved && Math.hypot(screenDx, screenDy) < 5) return;
  const dx = screenDx / zoom, dy = screenDy / zoom;
  if (!dragging.moved) viewport.setPointerCapture(event.pointerId);
  dragging.moved = true;
  nodeOffsets.set(dragging.id, {
    x: dragging.offset.x + Math.max(dx, 40 - dragging.minX),
    y: dragging.offset.y + Math.max(dy, 40 - dragging.minY),
  });
  if (!dragging.frame) dragging.frame = requestAnimationFrame(() => {
    if (dragging) { dragging.frame = undefined; paintDrag(); }
  });
});
function endDrag(event) {
  if (panning && event.pointerId === panning.pointerId) {
    panning = undefined;
    viewport.classList.remove("panning");
    if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
  }
  if (!dragging || event.pointerId !== dragging.pointerId) return;
  if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
  if (dragging.frame) cancelAnimationFrame(dragging.frame);
  const changed = dragging.moved;
  dragging = undefined;
  if (changed) { graphCache = undefined; render(); }
}
window.addEventListener("pointerup", endDrag);
window.addEventListener("pointercancel", endDrag);
async function openSource(id) {
  sourceOpenId = id;
  sourceResult = undefined;
  const request = ++sourceRequest;
  inspect();
  try {
    const response = await fetch(`/source?id=${encodeURIComponent(id)}`);
    const result = await response.json();
    if (request === sourceRequest && selected === id && sourceOpenId === id) {
      sourceResult = result;
      inspect();
    }
  } catch (error) {
    if (request === sourceRequest && selected === id && sourceOpenId === id) {
      sourceResult = { error: { code: "source.network", message: error.message } };
      inspect();
    }
  }
}
function sourceDetails(id) {
  const panel = element("div", "source-panel");
  const back = element("button", "source-back", "← Back to model");
  back.type = "button";
  back.addEventListener("click", () => { sourceOpenId = ""; sourceResult = undefined; sourceRequest++; inspect(); });
  panel.append(back);
  if (!sourceResult) { panel.append(element("p", "", "Resolving source…")); return panel; }
  if (sourceResult.error) {
    panel.append(element("h2", "", "Source unavailable"),
      element("p", "source-error", `${sourceResult.error.code}: ${sourceResult.error.message}`));
    return panel;
  }
  const { path, range, lines, review } = sourceResult;
  panel.append(element("h2", "", "Implementation"),
    element("div", "code", `${path}:${range.start.line}:${range.start.column}–${range.end.line}:${range.end.column}`));
  const added = new Set(review?.changes.filter(change => change.type === "added").map(change => change.headLine));
  const listing = element("div", "source-listing");
  for (const line of lines) {
    const row = element("div", `source-line${added.has(line.number) ? " changed" : ""}`);
    row.append(element("span", "line-number", line.number), element("span", "", line.content || " "));
    listing.append(row);
  }
  panel.append(listing);
  if (review) {
    panel.append(element("h2", "", `Source diff · ${review.status}`),
      element("p", "identifier", `${review.base.slice(0, 12)} → ${review.head.slice(0, 12)}`));
    if (review.basePath !== path) panel.append(element("p", "", `Previous path: ${review.basePath}`));
    if (!review.changes.length) panel.append(element("p", "", "No changed lines in this symbol."));
    else {
      const changes = element("div", "source-listing");
      for (const change of review.changes) {
        const line = element("div", `source-line ${change.type}`);
        line.append(element("span", "line-number", `${change.type === "added" ? "+" : "−"}${change.headLine ?? change.baseLine}`),
          element("span", "", change.content || " "));
        changes.append(line);
      }
      panel.append(changes);
    }
  }
  return panel;
}
function inspect() {
  inspector.replaceChildren();
  if (reviewSelection) {
    if (reviewSelection.check) {
      const check = reviewSelection.check;
      inspector.append(element("div", "eyebrow", "Conformance finding"), element("h1", "", check.code),
        element("p", "", check.message), element("p", "identifier", `${check.status} · ${check.verification} · @${check.subject}`));
      for (const id of reviewSelection.relation ? [reviewSelection.relation.from, reviewSelection.relation.to] : []) {
        const button = element("button", "relation", `Open ${named(id)}`);
        button.type = "button"; button.addEventListener("click", () => select(id, true)); inspector.append(button);
      }
      return;
    }
    const { group, change } = reviewSelection;
    inspector.append(element("div", "eyebrow", group), element("h1", "", changeLabel(group, change)),
      element("div", "identifier", change.id));
    appendChangeDetails(group, change);
    const edge = change.after ?? change.before;
    if (group === "relationships" || group === "forbiddenRelationships") {
      for (const id of [edge.from, edge.to]) {
        const button = element("button", "relation", `Open ${named(id)}`);
        button.type = "button";
        button.addEventListener("click", () => select(id, true));
        inspector.append(button);
      }
    }
    return;
  }
  const entity = model.entities.find(item => item.id === selected);
  if (!entity) {
    const actor = model.flows?.find(flow => flow.id === flowId)?.actors.find(item => item.id === selected);
    if (actor) {
      inspector.append(element("div", "eyebrow", "Flow actor"), element("h1", "", actor.name), element("div", "identifier", actor.id));
      if (actor.documentation) inspector.append(element("p", "", actor.documentation));
      return;
    }
    inspector.append(element("div", "empty", "Select a node to see its purpose, contracts, source mapping, and relationships."));
    return;
  }
  inspector.append(element("div", "eyebrow", entity.kind), element("h1", "", entity.name), element("div", "identifier", entity.id));
  if (entity.documentation) inspector.append(element("p", "", entity.documentation));
  if (review) {
    const change = review.diff.entities.find(item => item.id === entity.id);
    if (change && (reviewSide === "head" ? change.change !== "removed" : change.change !== "added"))
      appendChangeDetails("entities", change);
    const move = review.diff.containmentMoves.find(item => item.entityId === entity.id);
    if (move) inspector.append(element("p", "", `Containment: ${move.fromParent ?? "root"} → ${move.toParent ?? "root"}`));
    if (reviewSide === "head") {
      const subjects = new Set([entity.id, ...entity.contracts.map(contract => contract.id)]);
      const checks = review.conformance.checks.filter(check => subjects.has(check.subject));
      section("Verification · head");
      if (!checks.length) inspector.append(element("p", "", review.conformance.discoveryFailed
        ? "Discovery failed; conformance could not run." : "No checks for this node; no verification claim."));
      for (const check of checks) inspector.append(element("p", "", `${check.status} · ${check.verification} · ${check.message}`));
    }
  }
  if (entity.source) {
    section("Source mapping");
    inspector.append(element("div", "code", entity.source.path + (entity.source.symbol.length ? ` → ${entity.source.symbol.join(".")}` : "")));
    if (serverModel && reviewSide === "head") {
      const button = element("button", "source-open", "Open implementation");
      button.type = "button";
      button.addEventListener("click", () => openSource(entity.id));
      inspector.append(button);
      if (sourceOpenId === entity.id) inspector.append(sourceDetails(entity.id));
    }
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

function renderFlowControls(playback) {
  flowPanel.hidden = !model.flows?.length;
  flowSelect.replaceChildren(new Option("Architecture only", ""));
  for (const flow of model.flows ?? []) flowSelect.add(new Option(flow.name, flow.id));
  flowSelect.value = flowId;
  branchControls.replaceChildren();
  timeline.replaceChildren();
  if (!playback) {
    document.querySelector("#previous").disabled = true;
    document.querySelector("#next").disabled = true;
    document.querySelector("#play").disabled = true;
    document.querySelector("#step-count").textContent = "";
    return;
  }
  document.querySelector("#play").disabled = false;
  for (const control of playback.controls) {
    const label = element("label", "branch-control", control.kind === "choice" ? `Choice ${control.id}` : control.options[0].name);
    const select = element("select");
    select.setAttribute("aria-label", `${control.kind === "choice" ? "Choose path" : "Optional path"} ${control.id}`);
    if (control.kind === "optional") select.add(new Option("Skip", ""));
    for (const option of control.options) {
      const item = new Option(option.name + (option.otherwise ? " (otherwise)" : ""), option.id);
      item.title = option.condition ?? option.name;
      select.add(item);
    }
    select.value = control.selected ?? "";
    select.addEventListener("change", () => {
      pause();
      branchSelections[control.id] = control.kind === "choice" ? select.value : Boolean(select.value);
      stepIndex = 0;
      render();
    });
    label.append(select);
    const selectedOption = control.options.find(option => option.id === control.selected);
    if (selectedOption?.condition) label.append(element("small", "branch-condition", selectedOption.condition));
    branchControls.append(label);
  }
  document.querySelector("#previous").disabled = stepIndex === 0;
  document.querySelector("#next").disabled = stepIndex === playback.steps.length - 1;
  document.querySelector("#step-count").textContent = `${stepIndex + 1} / ${playback.steps.length}`;
  for (const [index, step] of playback.steps.entries()) {
    const label = step.kind === "interaction"
      ? `${named(targetId(step.from))} → ${named(targetId(step.to))}: ${step.label}`
      : step.kind === "visit" ? `Visit ${named(targetId(step.target))}`
      : step.kind === "decision" ? `${step.label}: ${step.selected}` : `Outcome: ${step.label}`;
    const button = element("button", `timeline-step ${index === stepIndex ? "current" : ""}`, `${index + 1}. ${label}`);
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-current", index === stepIndex ? "step" : "false");
    button.addEventListener("click", () => { pause(); stepIndex = index; renderStep(); });
    timeline.append(button);
  }
  const current = timeline.querySelector(".current");
  if (current) {
    if (current.offsetLeft < timeline.scrollLeft) timeline.scrollLeft = current.offsetLeft;
    else if (current.offsetLeft + current.offsetWidth > timeline.scrollLeft + timeline.clientWidth)
      timeline.scrollLeft = current.offsetLeft + current.offsetWidth - timeline.clientWidth;
  }
}
function renderStep() {
  const playback = graphCache?.playback;
  if (!playback) return;
  const step = playback.steps[stepIndex];
  const visibleIds = new Set(graphCache.projection.nodes.map(node => node.entity.id));
  const representative = id => playback.flow.actors.some(actor => actor.id === id) ? id
    : graphCache.projection.ancestors.get(id)?.findLast(ancestor => visibleIds.has(ancestor));
  const current = new Set(step?.kind === "visit" ? [representative(targetId(step.target))]
    : step?.kind === "interaction" ? [representative(targetId(step.from)), representative(targetId(step.to))] : []);
  for (const card of nodeLayer.querySelectorAll(".card")) card.classList.toggle("flow-current", current.has(card.dataset.id));
  for (const path of edgeLayer.querySelectorAll(".flow-edge"))
    path.classList.toggle("current", playback.interactions[Number(path.dataset.index)]?.id === step?.id);
  document.querySelector("#previous").disabled = stepIndex === 0;
  document.querySelector("#next").disabled = stepIndex >= playback.steps.length - 1;
  document.querySelector("#step-count").textContent = `${stepIndex + 1} / ${playback.steps.length}`;
  for (const [index, button] of [...timeline.children].entries()) {
    button.classList.toggle("current", index === stepIndex);
    button.setAttribute("aria-current", index === stepIndex ? "step" : "false");
  }
  const selected = timeline.children[stepIndex];
  if (selected) {
    if (selected.offsetLeft < timeline.scrollLeft) timeline.scrollLeft = selected.offsetLeft;
    else if (selected.offsetLeft + selected.offsetWidth > timeline.scrollLeft + timeline.clientWidth)
      timeline.scrollLeft = selected.offsetLeft + selected.offsetWidth - timeline.clientWidth;
  }
}

function setFlowPath(path, a, b, index) {
  if (!a || !b) return;
  if (a.x === b.x && a.y === b.y) {
    const x = a.x + width - 25, y = a.y + 38;
    path.setAttribute("d", `M ${x} ${y} C ${x + 90} ${y - 65}, ${x + 95} ${y + 65}, ${x} ${y + 22}`);
  } else {
    const horizontal = Math.abs(a.x - b.x) > Math.abs(a.y - b.y);
    const forward = horizontal ? a.x <= b.x : a.y <= b.y;
    const x1 = horizontal ? a.x + (forward ? width : 0) : a.x + width / 2 + index * 4;
    const x2 = horizontal ? b.x + (forward ? 0 : width) : b.x + width / 2 + index * 4;
    const y1 = horizontal ? a.y + 38 + index * 5 : a.y + (forward ? 78 : 0);
    const y2 = horizontal ? b.y + 38 + index * 5 : b.y + (forward ? 0 : 78);
    const bend = Math.max(35, (horizontal ? Math.abs(x2 - x1) : Math.abs(y2 - y1)) * .45);
    path.setAttribute("d", horizontal
      ? `M ${x1} ${y1} C ${x1 + (forward ? bend : -bend)} ${y1}, ${x2 - (forward ? bend : -bend)} ${y2}, ${x2} ${y2}`
      : `M ${x1} ${y1} C ${x1} ${y1 + (forward ? bend : -bend)}, ${x2} ${y2 - (forward ? bend : -bend)}, ${x2} ${y2}`);
  }
}
function flowLine(from, to, index, current, fromId, toId) {
  if (!from || !to) return;
  const path = document.createElementNS(svgNS, "path");
  path.setAttribute("class", `flow-edge${current ? " current" : ""}`);
  path.dataset.from = fromId; path.dataset.to = toId; path.dataset.index = String(index);
  setFlowPath(path, from, to, index);
  path.setAttribute("marker-end", "url(#arrow-flow)");
  edgeLayer.append(path);
}

function render() {
  if (!model) return;
  const key = JSON.stringify([[...expanded].sort(), flowId, branchSelections]);
  const cached = graphCache?.model === model && graphCache.key === key ? graphCache : undefined;
  const projection = cached?.projection ?? projectGraph(model, expanded);
  const marks = review ? projectReview(model, review.diff, reviewSide) : null;
  const playback = cached?.playback ?? (flowId ? projectFlow(model, flowId, branchSelections) : null);
  if (playback) stepIndex = Math.min(stepIndex, playback.steps.length - 1);
  renderFlowControls(playback);
  const active = playback?.steps[stepIndex];
  const visibleIds = new Set(projection.nodes.map(node => node.entity.id));
  const representative = id => {
    if (playback?.flow.actors.some(actor => actor.id === id)) return id;
    return projection.ancestors.get(id)?.findLast(ancestor => visibleIds.has(ancestor));
  };
  const participants = new Set([...playback?.participants ?? []].map(representative));
  const currentIds = new Set(active?.kind === "visit" ? [representative(targetId(active.target))]
    : active?.kind === "interaction" ? [representative(targetId(active.from)), representative(targetId(active.to))] : []);
  summary.textContent = `${review ? `${reviewSide} · ` : ""}${model.entities.length} entities · ${projection.nodes.length} visible · ${model.relationships.filter(r => r.kind !== "contains").length} links`;
  const layout = cached?.layout ?? layoutGraph(projection, playback?.flow.actors ?? [], playback?.interactions.map(item => ({
    from: representative(targetId(item.from)), to: representative(targetId(item.to)),
  })) ?? [], nodeOffsets);
  if (!cached) graphCache = { model, key, projection, playback, layout };
  const { positions, boundaries } = layout;
  graphWidth = layout.width;
  graphHeight = layout.height;
  sizeGraph();
  edgeLayer.setAttribute("viewBox", `0 0 ${graphWidth} ${graphHeight}`);
  edgeLayer.setAttribute("width", graphWidth);
  edgeLayer.setAttribute("height", graphHeight);
  nodeLayer.replaceChildren();
  edgeLayer.replaceChildren();
  for (const [id, box] of boundaries) {
    const boundary = element("div", "group-boundary");
    boundary.style.left = `${box.x}px`;
    boundary.style.top = `${box.y}px`;
    boundary.style.width = `${box.width}px`;
    boundary.style.height = `${box.height}px`;
    boundary.dataset.id = id;
    boundary.setAttribute("aria-label", `${named(id)} group`);
    nodeLayer.append(boundary);
  }
  const defs = document.createElementNS(svgNS, "defs");
  for (const [id, color] of [["arrow", "#a5b5c8"], ["arrow-active", "#3276d4"], ["arrow-flow", "#d87522"]]) {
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
    const geometry = edgeGeometry(a, b);
    const path = document.createElementNS(svgNS, "path");
    path.dataset.from = edge.from; path.dataset.to = edge.to;
    const active = selected === edge.from || selected === edge.to || edge.relationships.some(r => r.from === selected || r.to === selected);
    const changed = edge.relationships.some(relation => marks?.relationships.has(relation.id));
    path.setAttribute("class", `edge${active ? " active" : ""}${playback ? " muted" : ""}${changed ? ` review-edge${reviewSide === "base" ? " review-edge-removed" : ""}` : ""}`);
    path.setAttribute("d", geometry.d);
    path.setAttribute("marker-end", `url(#arrow${active ? "-active" : ""})`);
    edgeLayer.append(path);
    const label = document.createElementNS(svgNS, "text");
    label.setAttribute("class", `edge-label${playback ? " muted" : ""}`);
    label.setAttribute("x", String(geometry.x));
    label.setAttribute("y", String(geometry.y));
    label.setAttribute("text-anchor", "middle");
    label.textContent = `${edge.kinds.join(" + ")}${edge.relationships.length > 1 ? ` ×${edge.relationships.length}` : ""}`;
    edgeLayer.append(label);
  }
  if (playback) {
    for (const [index, interaction] of playback.interactions.entries()) {
      const from = representative(targetId(interaction.from)), to = representative(targetId(interaction.to));
      flowLine(positions.get(from), positions.get(to), index, active?.id === interaction.id, from, to);
    }
  }
  for (const node of projection.nodes) {
    const { entity } = node;
    const at = positions.get(entity.id);
    const change = marks?.nodes.get(entity.id);
    const card = element("div", `card ${entity.kind}${selected === entity.id ? " selected" : ""}${playback && !participants.has(entity.id) ? " muted" : ""}${currentIds.has(entity.id) ? " flow-current" : ""}${change ? ` review-${change}` : ""}`);
    card.style.left = `${at.x}px`;
    card.style.top = `${at.y}px`;
    card.dataset.id = entity.id;
    card.role = "button"; card.tabIndex = 0;
    card.setAttribute("aria-label", `${entity.kind} ${entity.name}`);
    card.append(element("span", "kind", entity.kind), element("span", "name", entity.name));
    if (change || marks?.related.has(entity.id) || marks?.descendants.has(entity.id)) {
      const parts = [change, marks.related.has(entity.id) ? "changed relationship" : "",
        marks.descendants.get(entity.id) ? `${marks.descendants.get(entity.id)} affected descendants` : ""].filter(Boolean);
      card.append(element("span", "review-badge", parts.join(" · ")));
    }
    if (node.childCount || node.hiddenInternalCount) card.append(element("span", "meta", [node.childCount ? `${node.childCount} children` : "", node.hiddenInternalCount ? `${node.hiddenInternalCount} internal links` : ""].filter(Boolean).join(" · ")));
    card.addEventListener("click", () => select(entity.id));
    card.addEventListener("pointerdown", event => startDrag(event, entity.id, layout, projection));
    card.addEventListener("keydown", event => { if (event.target === card && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); select(entity.id); } });
    if (node.childCount) {
      const button = element("button", "toggle", expanded.has(entity.id) ? "−" : "+");
      button.type = "button";
      button.setAttribute("aria-label", `${expanded.has(entity.id) ? "Collapse" : "Expand"} ${entity.name}`);
      button.setAttribute("aria-expanded", String(expanded.has(entity.id)));
      button.addEventListener("click", event => {
        event.stopPropagation();
        const before = positions.get(entity.id);
        const offsetX = before.x * zoom - viewport.scrollLeft, offsetY = before.y * zoom - viewport.scrollTop;
        expanded.has(entity.id) ? expanded.delete(entity.id) : expanded.add(entity.id);
        if (!expanded.has(entity.id) && selected !== entity.id && projection.ancestors.get(selected)?.includes(entity.id)) {
          selected = entity.id;
          history.replaceState(null, "", `#${encodeURIComponent(entity.id)}`);
        }
        graphCache = undefined;
        render();
        const after = [...nodeLayer.querySelectorAll(".card")].find(item => item.dataset.id === entity.id);
        if (after) viewport.scrollTo(after.offsetLeft * zoom - offsetX, after.offsetTop * zoom - offsetY);
      });
      card.append(button);
    }
    nodeLayer.append(card);
  }
  for (const actor of playback?.flow.actors ?? []) {
    const at = positions.get(actor.id);
    const card = element("div", `card actor${participants.has(actor.id) ? "" : " muted"}${currentIds.has(actor.id) ? " flow-current" : ""}${selected === actor.id ? " selected" : ""}`);
    card.style.left = `${at.x}px`; card.style.top = `${at.y}px`;
    card.dataset.id = actor.id;
    card.role = "button"; card.tabIndex = 0;
    card.setAttribute("aria-label", `Flow actor ${actor.name}`);
    card.append(element("span", "kind", "FLOW ACTOR"), element("span", "name", actor.name));
    card.addEventListener("click", () => select(actor.id));
    card.addEventListener("pointerdown", event => startDrag(event, actor.id, layout, projection));
    card.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(actor.id); } });
    nodeLayer.append(card);
  }
  inspect();
}

flowSelect.addEventListener("change", () => {
  pause(); flowId = flowSelect.value; reviewSelection = undefined; branchSelections = {}; stepIndex = 0; render();
});
document.querySelector("#previous").addEventListener("click", () => { pause(); stepIndex = Math.max(0, stepIndex - 1); renderStep(); });
document.querySelector("#next").addEventListener("click", () => { pause(); stepIndex = Math.min(graphCache.playback.steps.length - 1, stepIndex + 1); renderStep(); });
document.querySelector("#play").addEventListener("click", () => {
  if (timer) { pause(); return; }
  const playback = flowId ? projectFlow(model, flowId, branchSelections) : null;
  if (!playback) return;
  if (stepIndex >= playback.steps.length - 1) stepIndex = 0;
  document.querySelector("#play").textContent = "Pause";
  renderStep();
  timer = setInterval(() => {
    if (stepIndex >= playback.steps.length - 1) { pause(); return; }
    stepIndex++; renderStep();
    if (stepIndex >= playback.steps.length - 1) pause();
  }, 1200);
});

document.querySelector("#collapse").addEventListener("click", () => {
  expanded.clear();
  if (selected) selected = projectGraph(model, expanded).ancestors.get(selected)?.[0] ?? selected;
  if (selected) history.replaceState(null, "", `#${encodeURIComponent(selected)}`);
  graphCache = undefined; render(); viewport.scrollTo(0, 0);
});
document.querySelector("#reset-layout").addEventListener("click", () => { nodeOffsets.clear(); graphCache = undefined; render(); });
document.querySelector("#upload").addEventListener("change", async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const candidate = JSON.parse(await file.text());
    if (candidate.schemaVersion !== "0" || !Array.isArray(candidate.entities) || !Array.isArray(candidate.relationships) || !Array.isArray(candidate.flows)) throw new Error("Expected a normalized IR v0 JSON model.");
    pause(); model = candidate; review = undefined; headModel = undefined; reviewSelection = undefined;
    reviewPanel.hidden = true; serverModel = false; sourceOpenId = ""; sourceResult = undefined; sourceRequest++;
    expanded.clear(); nodeOffsets.clear(); selected = ""; flowId = model.flows[0]?.id ?? ""; branchSelections = {}; stepIndex = 0; location.hash = ""; render();
  } catch (error) { alert(`Could not open model: ${error.message}`); }
});
function navigateToHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (id !== selected && model) select(id, true, false);
}
window.addEventListener("popstate", navigateToHash);
window.addEventListener("hashchange", navigateToHash);
try {
  const response = await fetch("/model.json");
  if (!response.ok) throw new Error("Model unavailable");
  model = await response.json();
  headModel = model;
  const reviewResponse = await fetch("/review.json");
  if (reviewResponse.ok) review = await reviewResponse.json();
  else if (reviewResponse.status !== 404) throw new Error("Review data unavailable");
  flowId = review ? "" : model.flows[0]?.id ?? "";
  if (selected) {
    const projection = projectGraph(model, expanded);
    for (const ancestor of projection.ancestors.get(selected)?.slice(0, -1) ?? []) expanded.add(ancestor);
  }
  renderReview(); render();
} catch (error) { inspector.textContent = `Could not load model: ${error.message}`; }
