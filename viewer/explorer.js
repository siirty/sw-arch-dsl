"use strict";
const d = JSON.parse(document.getElementById("snapshot").textContent);
const app = document.getElementById("app");
const views = [
  "Structure",
  "Sequence",
  "State",
  "Data",
  "Review",
  "Verification",
];
const names = new Map(d.nodes.map((n) => [n.id, n]));
const components = new Map(d.components.map((c) => [c.manifest, c]));
const pkgName = (m) => d.inventory.find((p) => p.manifest === m)?.name ?? m;
const owns = (p, n) => n.file.startsWith(p.manifest.slice(0, -10));
const short = (m) => pkgName(m).replace(/^forgeos-/, "");
const packageOf = (n) => d.inventory.find((p) => owns(p, n));
const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const button = (key, value, label, selected = false) =>
  '<button data-action="' +
  key +
  '" data-value="' +
  esc(value) +
  '" aria-pressed="' +
  selected +
  '">' +
  esc(label) +
  "</button>";
const badge = (s) => '<span class="badge ' + esc(s) + '">' + esc(s) + "</span>";
const source = (p, line = 1) =>
  d.dirty && d.files.includes(p)
    ? "Working copy · " + esc(p) + ":" + Number(line)
    : '<a target="_blank" rel="noopener" href="https://github.com/siirty/forge-os/blob/' +
      encodeURIComponent(d.revision) +
      "/" +
      p.split("/").map(encodeURIComponent).join("/") +
      "#L" +
      Number(line) +
      '">' +
      esc(p) +
      ":" +
      Number(line) +
      " ↗</a>";
const list = (rows, f) => rows.map(f).join("");
const group = (key, label, body) =>
  '<details data-group="' +
  esc(key) +
  '" ' +
  (opened.has(key) ? "open" : "") +
  "><summary>" +
  esc(label) +
  "</summary>" +
  body +
  "</details>";
let view = views[0],
  flow = d.scenarios[0],
  branch = Object.keys(flow.paths)[0],
  step = 0,
  search = "",
  pkg = null,
  selected = null,
  requirement = null;
const opened = new Set();
function entry(n) {
  return button(
    "node",
    n.id,
    n.name + " · " + n.file.split("/").at(-1) + ":" + n.at[0],
    selected === n,
  );
}
function pkgButton(p) {
  return button("pkg", p.manifest, short(p.manifest), pkg === p);
}
function searchResults() {
  const q = search.trim().toLowerCase();
  if (!q) return "";
  const result = [
    ...d.inventory
      .filter((p) => p.manifest.toLowerCase().includes(q))
      .map(pkgButton),
    ...d.catalog
      .filter((r) => (r.id + " " + r.statement).toLowerCase().includes(q))
      .map((r) => button("req", r.id, r.id)),
    ...d.scenarios
      .filter((f) => f.title.toLowerCase().includes(q))
      .map((f) => button("flow", f.id, f.title)),
    ...d.nodes.filter((n) => n.id.toLowerCase().includes(q)).map(entry),
  ];
  return (
    "<small>" +
    result.length +
    " matches · first 30 shown</small>" +
    result.slice(0, 30).join("") +
    "<hr>"
  );
}
function inspect() {
  let html = "<h2>Inspector</h2>";
  if (requirement) {
    const r = requirement;
    html +=
      "<h3>" +
      esc(r.id) +
      " · rev " +
      r.revision +
      "</h3><p>" +
      esc(r.statement) +
      "</p>" +
      source(r.source) +
      "<h3>Linked test</h3>" +
      badge(r.testStatus) +
      "<p>" +
      esc(r.verification) +
      "</p><code>" +
      esc(r.sha256) +
      "</code>" +
      list(r.components, (id) =>
        button("pkg", d.components.find((c) => c.id === id).manifest, id),
      );
  }
  if (selected) {
    const n = selected;
    html +=
      "<h3>" +
      esc(n.kind) +
      "</h3><h2>" +
      esc(n.name) +
      "</h2>" +
      source(n.file, n.at[0]) +
      "<pre>" +
      esc(n.signature) +
      "</pre>" +
      esc(n.cfg.join(" "));
    if (!d.semantic || d.coverage.withoutDefinitions.includes(n.file))
      html += "<p>Semantic coverage unavailable for this source.</p>";
    else
      for (const [label, start, end] of [
        ["Incoming", "to", "from"],
        ["Outgoing", "from", "to"],
      ]) {
        const links = d.edges.filter((e) => e[start] === n.id);
        html +=
          "<h3>" +
          label +
          " · " +
          links.length +
          "</h3>" +
          list(links.slice(0, 30), (e) =>
            button(
              "node",
              e[end],
              e.kind + " · " + names.get(e[end]).name + " · L" + e.at[0],
            ),
          );
        if (links.length > 30)
          html += group(
            n.id + label,
            "Show " + (links.length - 30) + " more",
            list(links.slice(30), (e) =>
              button(
                "node",
                e[end],
                e.kind + " · " + names.get(e[end]).name + " · L" + e.at[0],
              ),
            ),
          );
      }
  }
  if (pkg) {
    const c = components.get(pkg.manifest);
    html +=
      "<h3>" +
      esc(pkg.name) +
      "</h3>" +
      source(pkg.manifest) +
      "<p>" +
      esc(c?.responsibility) +
      "</p>";
    const rows = d.catalog.filter((r) => r.components.includes(c?.id));
    html += list(rows, (r) => button("req", r.id, r.id + " · " + r.testStatus));
  }
  for (const lesson of d.lessons ?? []) {
    if (
      requirement &&
      !lesson.requirements.some((r) => r.id === requirement.id)
    )
      continue;
    if (pkg && !lesson.symbols.some((s) => owns(pkg, s))) continue;
    html += group(
      "lesson" + lesson.id,
      "Reviewed · " + lesson.title,
      "<p>" +
        esc(lesson.lesson) +
        "</p><p>" +
        esc(lesson.limits) +
        "</p><code>" +
        esc(lesson.revision) +
        "</code>",
    );
  }
  if (!pkg && !requirement && !selected) {
    html +=
      "<h3>Dependency policies</h3>" +
      list(
        d.checks,
        (c) =>
          "<article>" +
          esc(c.from) +
          " → " +
          esc(c.to) +
          "<br>Forbidden · " +
          badge(c.status) +
          "</article>",
      ) +
      "<h3>Source coverage</h3><p>" +
      d.coverage.matchedFiles +
      " files with semantic matches</p><p>" +
      d.coverage.withoutDefinitions.length +
      " files without matches</p>" +
      group(
        "unmatched",
        "Unmatched files",
        list(d.coverage.withoutDefinitions, (p) => "<p>" + source(p) + "</p>"),
      );
  }
  return html;
}
function structure() {
  if (!pkg) {
    const groups = Map.groupBy(
      d.inventory,
      (p) => components.get(p.manifest)?.boundary ?? "Unmapped",
    );
    return (
      '<h1>System boundaries</h1><p class="hint">' +
      d.inventory.length +
      " Cargo packages · " +
      d.nodes.length +
      " declarations · " +
      (d.semantic
        ? d.edges.length + " resolved relationships"
        : "Semantic relationships unavailable") +
      '</p><div class="grid">' +
      list(
        [...groups],
        ([k, pkgs]) =>
          "<article><h2>" +
          esc(k[0].toUpperCase() + k.slice(1)) +
          '</h2><div class="flex">' +
          list(pkgs, pkgButton) +
          "</div></article>",
      ) +
      "</div>"
    );
  }
  const children = d.nodes.filter((n) => owns(pkg, n));
  const deps = pkg.dependencies;
  const consumers = d.inventory.filter((p) =>
    p.dependencies.some((e) => e.to === pkg.manifest),
  );
  return (
    '<div class="flex">' +
    button("home", "", "All boundaries") +
    " › " +
    esc(components.get(pkg.manifest)?.boundary ?? "Unmapped") +
    "</div><h1>" +
    esc(pkg.name) +
    '</h1><h3>Local package relationships</h3><article class="flow">' +
    list(consumers, pkgButton) +
    "<b>→</b>" +
    pkgButton(pkg) +
    "<b>→</b>" +
    list(deps, (p) =>
      button(
        "pkg",
        p.to,
        short(p.to) +
          " · " +
          p.kind +
          (p.optional ? " · optional" : "") +
          (p.target ? " · " + p.target : ""),
      ),
    ) +
    "</article><h3>Files and symbols · " +
    children.length +
    "</h3>" +
    list([...Map.groupBy(children, (n) => n.file)], ([file, ns]) =>
      group(
        file,
        file.split("/").slice(2).join("/") + " · " + ns.length,
        '<div class="flex">' +
          list(ns, (n) =>
            button("node", n.id, n.kind + " " + n.name, selected === n),
          ) +
          "</div>",
      ),
    )
  );
}
function scenario() {
  const steps = flow.paths[branch];
  const pathButtons = list(Object.keys(flow.paths), (k) =>
    button("branch", k, k, k === branch),
  );
  const head =
    "<h1>" +
    esc(flow.title) +
    "</h1>" +
    list(flow.missing, (m) => "<p>Missing · " + esc(m) + "</p>") +
    '<div class="flex">' +
    pathButtons +
    "</div><h3>Declared path · " +
    steps.length +
    " steps</h3>";
  const current = steps[step];
  const controls =
    '<div class="flex">' +
    button("step", Math.max(0, step - 1), "← Previous") +
    " " +
    (step + 1) +
    " / " +
    steps.length +
    " " +
    button("step", Math.min(steps.length - 1, step + 1), "Next →") +
    "</div>";
  let chart;
  if (view === "State")
    chart =
      '<article class="flow">' +
      list(
        steps,
        (s, i) =>
          (i ? "<b>→</b>" : "") + button("step", i, s.state, i === step),
      ) +
      "</article>";
  else
    chart =
      '<div class="timeline">' +
      list(
        steps,
        (s, i) =>
          '<button data-step="' +
          (i + 1) +
          '" data-action="step" data-value="' +
          i +
          '" aria-pressed="' +
          (step === i) +
          '">' +
          esc(view === "Data" ? s.data : s.label) +
          "<small>" +
          esc(s.kind) +
          " · " +
          esc(s.file?.split("/").slice(-3).join("/")) +
          " · " +
          esc(s.symbol.split(":").at(-1)) +
          "</small></button>",
      ) +
      "</div>";
  return (
    head +
    controls +
    chart +
    "<article><h2>" +
    esc(current.state) +
    "</h2>" +
    esc(current.label) +
    " · " +
    esc(current.data) +
    "<p>" +
    esc(flow.test) +
    "</p>" +
    list(flow.requirements, (r) => button("req", r, r)) +
    "</article>"
  );
}
function review() {
  return (
    "<h1>Change impact</h1><p>" +
    esc(d.base?.slice(0, 9) ?? "HEAD") +
    " → " +
    (d.dirty ? "Working tree" : esc(d.revision.slice(0, 9))) +
    " · " +
    d.files.length +
    " changed files</p>" +
    list(
      d.checks,
      (c) =>
        "<article>" +
        badge(c.status) +
        " " +
        esc(c.id) +
        " " +
        esc(c.path.map((p) => p.from + " → " + p.to).join(" · ")) +
        "</article>",
    ) +
    group(
      "files",
      "Changed paths",
      list(d.files, (f) => "<p>" + esc(f) + "</p>"),
    ) +
    "<h3>Potentially affected requirements</h3>" +
    list(
      d.catalog.filter((r) => r.witnesses.length),
      (r) =>
        "<article>" +
        button("req", r.id, r.id) +
        list(r.witnesses, (w) => "<p>" + esc(w.join(" → ")) + "</p>") +
        "</article>",
    ) +
    "<h3>Suggested tests</h3>" +
    list(d.impact.tests, (t) => "<p><code>" + esc(t) + "</code></p>") +
    "<h3>Rust revision comparison</h3>" +
    (!d.base ? "<p>Provide base and head revisions to compare code.</p>" : "") +
    list(d.diffs, (x) =>
      group(
        "diff" + x.file,
        x.file,
        '<div class="diff"><b>Base</b><b>Head</b>' +
          list(x.rows, (row) =>
            list(
              row,
              (line) =>
                '<code class="' +
                (line?.startsWith("-")
                  ? "minus"
                  : line?.startsWith("+")
                    ? "plus"
                    : "") +
                '">' +
                esc(line) +
                "</code>",
            ),
          ) +
          "</div>",
      ),
    )
  );
}
function verification() {
  const groups = Map.groupBy(d.catalog, (r) => r.testStatus);
  return (
    '<h1>Approved requirements</h1><p class="hint">Status refers to linked tests only. Each clause needs separate review.</p>' +
    list([...groups], ([status, rows]) =>
      group(
        "status" + status,
        status + " · " + rows.length,
        list(
          rows,
          (r) =>
            "<article>" +
            button("req", r.id, r.id, requirement === r) +
            " " +
            esc(r.statement) +
            "<br><small>" +
            esc(r.tests.join(", ")) +
            "</small></article>",
        ),
      ),
    )
  );
}
function draw() {
  const body =
    view === "Structure"
      ? structure()
      : view === "Review"
        ? review()
        : view === "Verification"
          ? verification()
          : scenario();
  app.innerHTML =
    "<header><b>ForgeOS</b> / Architecture <span>" +
    esc(d.revision.slice(0, 10)) +
    (d.dirty ? " · modified" : "") +
    "</span><em>Snapshot</em></header><nav>" +
    list(views, (v) => button("view", v, v, v === view)) +
    '</nav><div class="layout"><aside><label for="find">Find in project</label><input id="find" type="search" value="' +
    esc(search) +
    '" placeholder="Symbol, path or ID"><div id="results">' +
    searchResults() +
    "</div><h3>Behavioral paths</h3>" +
    list(d.scenarios, (f) => button("flow", f.id, f.title, f === flow)) +
    "<h3>Explore</h3>" +
    button("home", "", "System overview") +
    group(
      "packages",
      "All packages · " + d.inventory.length,
      list(d.inventory, pkgButton),
    ) +
    "</aside><section>" +
    (d.indeterminate
      ? "<article class=indeterminate>Incomplete snapshot · " +
        d.diagnostics.length +
        " parse errors · " +
        d.scenarios.reduce((n, f) => n + f.missing.length, 0) +
        " missing flow bindings</article>"
      : "") +
    body +
    "</section><aside>" +
    inspect() +
    "</aside></div>";
}
function select(n) {
  selected = n;
  requirement = null;
  pkg = n ? packageOf(n) : null;
  if (n) opened.add(n.file);
}
app.addEventListener("input", (e) => {
  if (e.target.id === "find") {
    search = e.target.value;
    document.getElementById("results").innerHTML = searchResults();
  }
});
app.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  for (const el of app.querySelectorAll("details"))
    if (el.open) opened.add(el.dataset.group);
    else opened.delete(el.dataset.group);
  const { action: a, value: v } = b.dataset;
  if (a === "view") view = v;
  if (a === "home") {
    select(null);
    view = "Structure";
    search = "";
  }
  if (a === "pkg") {
    select(null);
    pkg = d.inventory.find((p) => p.manifest === v);
    view = "Structure";
  }
  if (a === "node") {
    select(names.get(v));
    view = "Structure";
  }
  if (a === "req") {
    select(null);
    requirement = d.catalog.find((r) => r.id === v);
    opened.add("status" + requirement.testStatus);
    view = "Verification";
  }
  if (a === "flow") {
    flow = d.scenarios.find((f) => f.id === v);
    branch = Object.keys(flow.paths)[0];
    view = "Sequence";
    step = 0;
  }
  if (a === "branch") {
    branch = v;
    step = 0;
  }
  if (a === "step") step = Number(v);
  if (
    ["branch", "flow", "step"].includes(a) ||
    (a === "view" && ["Sequence", "State", "Data"].includes(view))
  )
    select(names.get(flow.paths[branch][step].symbol));
  draw();
  if (a === "req" || a === "node")
    app
      .querySelector("section button[aria-pressed=true]")
      ?.scrollIntoView({ block: "nearest" });
});
draw();
