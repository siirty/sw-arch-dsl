import { attachOwners } from "../examples/forgeos/owners.mjs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import { parseArgs } from "node:util";
import { resolve, dirname } from "node:path";
import { readFileSync } from "node:fs";
import { loadReport, approved } from "./forgeos.mjs";
import { discoverRust } from "./rust-index.mjs";
import { knowledge } from "./knowledge.mjs";
let tokenizer;
export const countTokens = (text) =>
  (tokenizer ??= require("js-tiktoken").getEncoding("o200k_base")).encode(
    text,
    [],
    [],
  ).length;
export function loadProject(opts) {
  const root = resolve(opts.project ?? ".");
  const { report, inventory } = loadReport(
    root,
    opts.base ? "review" : "context",
    opts,
  );
  const fresh = discoverRust(root, { standalone: ["apps/expense-tracker"] });
  const graph = opts.index
    ? JSON.parse(readFileSync(opts.index, "utf8"))
    : fresh;
  if (
    graph.schemaVersion !== 1 ||
    graph.revision !== report.revision ||
    graph.digest !== fresh.digest
  )
    throw Error("Stale Rust index. Rebuild for this checkout.");
  const requirements = attachOwners(report, approved(inventory.catalog));
  const project = { root, graph, report, requirements };
  return {
    ...project,
    lessons: knowledge({ ...project, graph: fresh }, opts.store),
  };
}
export function query(
  { graph, report, requirements, lessons = [] },
  mode,
  target,
  depth = 1,
) {
  const packageMatches = report.packages.filter(
    (p) => p.name === target || p.manifest === target,
  );
  const pkg = packageMatches.length === 1 ? packageMatches[0] : undefined;
  const componentAlias =
    pkg && report.components.find((c) => c.manifest === pkg.manifest);
  const id = componentAlias?.id ?? target.replace(/^@/, "");
  const req = requirements.find((r) => r.id === id);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const component = report.components.find((c) => c.id === id);
  const files = graph.nodes.filter((n) => n.file === id);
  const exact = byId.get(id);
  const symbols = exact ? [exact] : graph.nodes.filter((n) => n.name === id);
  if (!pkg && !component && !req && !files.length && symbols.length > 1)
    throw Error(
      "Ambiguous name. Use one of " + symbols.map((n) => n.id).join(", "),
    );
  if (!pkg && !component && !req && !files.length && !symbols.length)
    throw Error("Unknown target " + id);
  const scope = pkg || component || req ? [] : files.length ? files : symbols;
  const components = report.components.filter(
    (c) =>
      c === component ||
      req?.components.includes(c.id) ||
      scope.some((n) => n.file.startsWith(dirname(c.manifest) + "/")),
  );
  const owningPackages = report.packages.filter(
    (p) =>
      p === pkg ||
      components.some((c) => c.manifest === p.manifest) ||
      scope.some((n) => n.file.startsWith(dirname(p.manifest) + "/")),
  );
  const inScope = (n) =>
    [...components, ...owningPackages].some((c) =>
      n.file.startsWith(dirname(c.manifest) + "/"),
    );
  const selected = scope.length ? scope : graph.nodes.filter(inScope);
  const unmatched = selected.filter((n) => !n.symbol).length;
  if (
    mode === "callers" &&
    (!graph.semantic || !selected.length || unmatched === selected.length)
  )
    throw Error(
      "Callers require semantic coverage for the requested target. Supply a semantic --index",
    );
  const checks = report.checks.filter((c) =>
    components.some((m) => c.from === m.id || c.to === m.id),
  );
  const required = {
    target,
    mode,
    selected: selected.length,
    unmatched,
    revision: report.revision,
    dirty: report.dirty,
    semantic: graph.semantic,
    parseErrors: graph.diagnostics.length,
    constraints: checks.map(({ from, to, status, id }) => ({
      id,
      forbid: [from, to],
      status,
    })),
  };
  const items = [];
  if (pkg && mode === "dependencies") {
    const names = new Map(report.packages.map((p) => [p.manifest, p.name]));
    for (const dep of pkg.dependencies)
      items.push({
        kind: "package",
        name: names.get(dep.to),
        dependencyKind: dep.kind,
        from: pkg.manifest,
        to: dep.to,
        optional: dep.optional,
        target: dep.target,
      });
  }
  const describe = (n) => ({
    kind: n.test ? "test" : n.kind,
    id: n.id,
    at: n.at,
    signature: n.signature,
    cfg: n.cfg,
  });
  if (mode === "context") {
    if (scope.length === 1) items.push(describe(scope[0]));
    else if (files.length) items.push(...files.slice(0, 2).map(describe));
    if (req) items.push({ kind: "requirement", ...req });
    for (const c of components) items.push({ kind: "component", ...c });
    const selectedIds = new Set(selected.map((n) => n.id));
    for (const lesson of lessons)
      if (
        lesson.status === "accepted" &&
        ((!req && lesson.symbols.some((s) => selectedIds.has(s.id))) ||
          lesson.requirements.some((r) => r.id === req?.id))
      )
        items.push({
          kind: "lesson",
          id: lesson.id,
          title: lesson.title,
          lesson: lesson.lesson,
          revision: lesson.revision,
          applicable: lesson.applicable,
          constraints: lesson.constraints,
          limits: lesson.limits,
        });
    if (!req)
      for (const r of requirements.filter((r) =>
        components.some((c) => r.components.includes(c.id)),
      ))
        items.push({
          kind: "requirement",
          id: r.id,
          source: r.source,
          statement: r.statement,
          verification: r.verification,
        });
  }
  if (mode === "dependencies" || mode === "callers" || mode === "context") {
    const reverse = mode === "callers";
    const start = reverse ? "to" : "from",
      end = reverse ? "from" : "to";
    const frontier = new Map(selected.map((n) => [n.id, 0]));
    const adj = Map.groupBy(
      graph.edges.filter((e) => !reverse || e.kind === "calls"),
      (e) => e[start],
    );
    for (const [key, distance] of frontier) {
      if (distance >= depth) continue;
      const edges = adj.get(key) ?? [];
      for (const e of edges) {
        if (!e.to && mode === "context") continue;
        items.push({
          kind: e.kind,
          from: e.from,
          to: e.to ?? null,
          at: e.at,
          name: e.name,
          resolution: e.resolution,
          depth: distance + 1,
        });
        if (e[end] && !frontier.has(e[end])) frontier.set(e[end], distance + 1);
      }
    }

    if (!reverse && !(pkg && mode === "dependencies"))
      for (const pkg of owningPackages)
        for (const dep of pkg.dependencies)
          items.push({
            kind: "package",
            from: pkg.manifest,
            to: dep.to,
            dependencyKind: dep.kind,
            optional: dep.optional,
            target: dep.target,
          });
  }
  if (mode === "tests" || mode === "context") {
    for (const n of graph.nodes.filter((n) => n.test && inScope(n)))
      items.push({ ...describe(n), basis: "same package" });
  }
  if (mode === "context") {
    if (scope.length !== 1)
      items.push(
        ...selected
          .slice(files.length ? 2 : 0)
          .filter((n) => !n.test)
          .map(describe),
      );
    const buckets = Map.groupBy(items, (r) => r.kind);
    items.length = 0;
    for (let i = 0; buckets.size; i++) {
      for (const [key, rows] of buckets) {
        items.push(rows[i]);
        if (i + 1 === rows.length) buckets.delete(key);
      }
    }
  }
  return { required, items };
}
export function renderBudget({ required, items }, format, budget) {
  if (
    !Number.isSafeInteger(budget) ||
    budget < 1 ||
    !["json", "text"].includes(format)
  )
    throw Error("Expected positive --budget and --format json or text");
  function render(n) {
    const omitted = items.length - n;
    const facts = items.slice(0, n);
    if (format === "json")
      return JSON.stringify({ ...required, omitted, items: facts });
    return [
      ...Object.entries({ ...required, omitted }).map(
        ([k, v]) => k + " " + JSON.stringify(v),
      ),
      ...facts.map((f) => f.kind + " " + JSON.stringify(f)),
    ].join("\n");
  }
  if (countTokens(render(0)) > budget)
    throw Error("Insufficient budget for mandatory constraints and scope");
  let low = 0,
    high = 1;
  while (high <= items.length && countTokens(render(high)) <= budget) {
    low = high;
    high *= 2;
  }
  high = Math.min(high, items.length + 1);
  while (high - low > 1) {
    const mid = Math.floor((high + low) / 2);
    if (countTokens(render(mid)) <= budget) low = mid;
    else high = mid;
  }
  return render(low);
}
export function runContext(args) {
  const {
    values: v,
    positionals: [mode, target, ...extra],
  } = parseArgs({
    args,
    allowPositionals: true,
    options: Object.fromEntries(
      ["project", "index", "depth", "budget", "format", "store", "include"].map(
        (k) => [k, { type: "string" }],
      ),
    ),
  });
  const depth = Number(v.depth ?? 1);
  if (
    !target ||
    extra.length ||
    !Number.isInteger(depth) ||
    depth < 1 ||
    depth > 8
  )
    throw Error("Expected target and depth 1–8");
  const project = loadProject(v);
  const result = query(project, mode, target, depth);
  if (v.include) {
    const kinds = v.include.split(",").map((k) => k.trim().replace(/s$/, ""));
    const supported = [
      "lesson",
      "component",
      "requirement",
      "test",
      "package",
      "call",
      "use",
      "implement",
      "construct",
      "reference",
      "method",
      "function",
      "module",
      "trait",
      "enum",
      "impl",
      "struct",
      "type",
      "variant",
      "static",
      "const",
    ];
    if (kinds.some((k) => !supported.includes(k)))
      throw Error("Unsupported --include kind");
    result.items = result.items.filter((r) =>
      kinds.includes(r.kind.replace(/s$/, "")),
    );
  }
  process.stdout.write(
    renderBudget(result, v.format ?? "json", Number(v.budget ?? 2000)),
  );
}
