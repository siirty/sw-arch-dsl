import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { parseModel } from "../dist/src/parser.js";
import {projectFlow} from "../dist/src/flow-projection.js";

const links = {
  "RUN-001": ["runtime"], "UI-002": ["shell"], "VAL-004": ["validator"],
  "APP-011": ["converter", "tracker"], "INV-003": ["converter", "tracker"],
  "INV-004": ["converter", "tracker"], "INV-010": ["converter", "tracker"],
};
const scenario = "AT-003";
const file = name => fileURLToPath(new URL(name, import.meta.url));
const read = path => readFileSync(path, "utf8");
function requireInput(ok, message) {
  if (!ok) throw new Error(message);
}

export function approved(catalog) {
  const found = new Map();
  for (const [source, data] of Object.entries(catalog)) {
    for (const row of data.requirement) {
      const fields = {};
      for (const key of ["id", "statement", "verification"]) {
        fields[key] = row[key].replace(/\r\n?/g, "\n").trim().normalize("NFC");
        requireInput(fields[key], "Empty field in " + source);
      }
      const digest = createHash("sha256").update(JSON.stringify(fields)).digest("hex");
      requireInput(row.id === fields.id && !found.has(row.id) && Number.isSafeInteger(row.revision)
        && row.revision > 0 && digest === row.sha256, "Invalid or duplicate requirement " + row.id);
      found.set(row.id, { ...row, source });
    }
  }
  return found;
}

export function requirements(catalog) {
  const found = approved(catalog);
  return Object.entries(links).map(([id, components]) => {
    const row = found.get(id);
    requireInput(row && /\bAT-003\b/.test(row.verification), "Missing AT-003 link for " + id);
    return { ...row, components };
  });
}

// Conservative policy over declared local production paths, including optional
// and target-specific edges. This does not claim that a feature is active.
export function reachable(packages, start) {
  const paths = new Map([[start, []]]);
  for (const [manifest, path] of paths) {
    for (const edge of packages.get(manifest).dependencies) {
      if (edge.kind !== "normal" || paths.has(edge.to)) continue;
      paths.set(edge.to, [...path, { from: manifest, ...edge }]);
    }
  }
  return paths;
}

export function evidenceStatus(record, revision, dirty) {
  if (record === undefined) return { status: "missing" };
  requireInput(record?.scenario === scenario && ["passed", "failed"].includes(record.result)
    && typeof record.revision === "string" && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(record.revision)
    && typeof record.artifact === "string" && record.artifact.trim(), "Invalid AT-003 evidence");
  const { result, artifact } = record;
  return { revision: record.revision, artifact, result,
    status: dirty || record.revision !== revision ? "stale" : result };
}

function changes(root, mode, opts) {
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trimEnd();
  requireInput(!git("rev-parse", "--show-prefix"), "--project must be the Git root");
  const sha = ref => git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}");
  const revision = sha("HEAD");
  const diff = (...refs) => git("diff", "--name-only", "--no-renames", "-z", ...refs, "--");
  const pending = diff(revision) + git("ls-files", "--others", "--exclude-standard", "-z");
  const dirty = Boolean(pending);
  if (mode === "review") {
    requireInput(opts.base && opts.head && !dirty && revision === sha(opts.head),
      "Review requires --base and --head, with a clean checkout at --head");
    const base = sha(opts.base);
    return { base, revision, dirty, files: diff(base, revision).split("\0").filter(Boolean) };
  }
  return { revision, dirty, files: pending.split("\0").filter(Boolean) };
}

export function analyze(model, inventory, change, record) {
  const packages = new Map(inventory.packages.map(p => [p.manifest, p]));
  const mapped = new Map();
  const components = model.entities.filter(e => e.source).map(e => {
    const manifest = e.source.path + "/Cargo.toml";
    const pkg = packages.get(manifest);
    requireInput(pkg, "Missing package " + manifest);
    mapped.set(e.id, manifest);
    const boundary = model.relationships.find(r => r.kind === "contains" && r.to === e.id)?.from;
    return { id: e.id, boundary, manifest, responsibility: e.documentation, sources: pkg.targets.map(t => t.path) };
  });
  requireInput(model.forbiddenRelationships.some(r => r.from === "runtime" && r.to === "developer"),
    "Missing runtime independence policy");
  const checks = model.forbiddenRelationships.map(({ id, from, to, kind }) => {
    requireInput(kind === "depends_on" && mapped.has(from) && mapped.has(to), "Unsupported policy " + id);
    const path = reachable(packages, mapped.get(from)).get(mapped.get(to));
    return { id, from, to, status: path ? "violation" : "clear", path: path ?? [] };
  });
  const rows = requirements(inventory.catalog);
  for (const row of rows) {
    requireInput(row.components.every(id => mapped.has(id)), "Unmapped component for " + row.id);
  }
  const touched = new Set(inventory.packages.filter(p =>
    change.files.some(f => f.startsWith(p.manifest.slice(0, p.manifest.lastIndexOf("/") + 1)))).map(p => p.manifest));
  const affected = components.filter(c => [...reachable(packages, c.manifest).keys()].some(m => touched.has(m)))
    .map(c => c.id);
  const impacted = rows.filter(r => r.components.some(id => affected.includes(id)) || change.files.includes(r.source));
  const globalChange = change.files.some(f => ["Cargo.toml", "Cargo.lock", "specifications/acceptance.md"].includes(f));
  const paths = ["convert", "track"].map(application =>
    projectFlow(model, "agent-free", { application }).steps);
  return {
    schemaVersion: 1, ...change, components, packages: inventory.packages,
    unmapped: [...packages.keys()].filter(m => ![...mapped.values()].includes(m)),
    requirements: rows, checks, staticStatus: checks.some(c => c.path.length) ? "blocked" : "clear",
    impact: { components: affected, requirements: (globalChange ? rows : impacted).map(r => r.id),
      scenarios: globalChange || impacted.length ? [scenario] : [] },
    scenario: { id: scenario, declaredPaths: paths, evidence: evidenceStatus(record, change.revision, change.dirty) },
  };
}

export function loadReport(root,mode="context",values={}) {
  const change = changes(root, mode, values);
  const parsed = parseModel([{ path: "system.sg", content: read(file("../examples/forgeos/system.sg")) }]);
  requireInput(parsed.ok, JSON.stringify(parsed.diagnostics));
  const raw = execFileSync("cargo", ["run", "--quiet", "--locked", "--manifest-path",
    file("../cargo-adapter/Cargo.toml"), "--", root, "apps/expense-tracker/Cargo.toml"],
    { encoding: "utf8", cwd: file("..") });
  const record = values.evidence !== undefined ? JSON.parse(read(values.evidence)) : undefined;
  const inventory=JSON.parse(raw);
  const report = analyze(parsed.model, inventory, change, record);
  const after = changes(root, mode, values);
  requireInput(JSON.stringify(change) === JSON.stringify(after), "Checkout changed during discovery");
  return {report, inventory};
}

export function runForgeOS(args) {
  const { values, positionals: [mode, focus, ...extra] } = parseArgs({ args, allowPositionals: true,
    options: Object.fromEntries(["project", "base", "head", "evidence", "format"].map(k => [k, { type: "string" }])) });
  requireInput(["context", "impact", "review"].includes(mode) && !extra.length && (mode === "context" || !focus)
    && (mode === "review" || (!values.base && !values.head)) && ["json", "html"].includes(values.format ?? "json"),
    "Expected forgeos context [@id] | impact | review --base REV --head REV [--project DIR] [--evidence FILE] [--format json|html]");
  const root = resolve(values.project ?? ".");
  const {report}=loadReport(root,mode,values);
  if (focus) {
    const id = focus.replace(/^@/, "");
    const component = report.components.find(c => c.id === id);
    requireInput(component, "Unknown component " + id);
    report.focus = { component, checks: report.checks.filter(c => c.from === id || c.to === id),
      requirements: report.requirements.filter(r => r.components.includes(id)) };
    delete report.packages;
  }
  console.log(values.format === "html" ? render(report, root) : JSON.stringify(report, null, 2));
  if (report.staticStatus === "blocked") process.exitCode = 1;
}

function render(report, root) {
  const esc = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const link = path => '<a href="' + esc(pathToFileURL(resolve(root, path)).href) + '">' + esc(path) + '</a>';
  const list = (items, format) => items.map(format).join("");
  const ref = id => '<a href="#' + esc(id) + '">' + esc(id) + '</a>';
  const target = t => t.entity ? ref(t.entity) : esc(t.actor);
  const evidence = report.scenario.evidence;
  return `<!doctype html><html lang="en"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>ForgeOS · AT-003 review</title>
  <style>
  body{max-width:62rem;margin:3rem auto;padding:0 1rem;font:16px/1.6 system-ui;color:#172944;background:#f5f7fa;overflow-wrap:anywhere}
  a{color:#075e74} section,article{background:white;border:1px solid #dae1eb;padding:1rem;margin:.5rem 0;border-radius:.5rem}
  article:target{outline:3px solid #178990} h1,h2{line-height:1.2} h2{margin-top:2rem}
  small{color:#465b71} strong{color:#863c16} summary{cursor:pointer}
  </style>
  <small>ForgeOS / ${esc(report.revision)} ${report.dirty ? "· local changes" : ""}</small>
  <h1>Agent-free execution · AT-003</h1>
  <section>Local dependency checks <strong>${report.staticStatus}</strong> · Scenario evidence <strong>${evidence.status}</strong>
  ${evidence.artifact ? "<p>" + esc(evidence.result + " at " + evidence.revision + " · " + evidence.artifact) + "</p>" : ""}
  <p>Static checks cannot establish runtime behavior. Scenario records are supplied by the reviewer.</p>
  Potentially affected requirements · ${report.impact.requirements.map(ref).join(", ") || "none"}
  <details><summary>${report.files.length} changed files</summary>${list(report.files,f => "<div>"+esc(f)+"</div>")}</details></section>
  <h2>Forbidden production dependencies</h2>
  ${list(report.checks,c => `<article>${ref(c.from)} → ${ref(c.to)} · ${c.status}
    ${list(c.path,p => "<div>"+esc(p.from+" → "+p.to+(p.optional?" (optional)":"")+" "+(p.target??""))+"</div>")}</article>`)}
  <h2>Declared launch paths</h2>
  ${list(report.scenario.declaredPaths,steps => `<section><ol>${list(steps,s =>
    "<li>"+(s.kind === "interaction" ? target(s.from)+" → "+target(s.to)+" · " : "")+esc(s.label)+"</li>")}</ol></section>`)}
  <h2>Requirements</h2>
  ${list(report.requirements,r => `<article id="${esc(r.id)}"><b>${esc(r.id)}</b> · revision ${r.revision}
    <p>${esc(r.statement)}</p>Implementation · ${r.components.map(ref).join(", ")}
    <details><summary>Catalog and verification</summary>${link(r.source)}<br>${esc(r.sha256)}<br>${esc(r.verification)}</details></article>`)}
  <h2>Implementation</h2>
  ${list(report.components,c => `<article id="${esc(c.id)}"><b>${esc(c.boundary)} / ${esc(c.id)}</b>
    <div>${link(c.manifest)}</div>${list(c.sources,p => "<div>"+link(p)+"</div>")}</article>`)}
  <details><summary>${report.unmapped.length} packages without declarations</summary>${list(report.unmapped,p => "<div>"+link(p)+"</div>")}</details></html>`;
}
