import { execFileSync } from "node:child_process";
import { approved, loadReport } from "./forgeos.mjs";
import { attachOwners } from "../examples/forgeos/owners.mjs";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { bindFlows } from "./verification.mjs";
import { loadProject } from "./context.mjs";

const stop = new Set(
  "a about after all an and app as at by change changed does file find for from give how id ids in is it local most name of on or original return scenario shall specific test the to when which with".split(
    " ",
  ),
);
function terms(text) {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w && !stop.has(w))
      .map((w) =>
        w
          .replace(/(?:ing|ed|s)$/, "")
          .replace(/^startup$/, "start")
          .replace(/^conver(sion|ter)$/, "convert")
          .replace(/^reconcil.*/, "reconcil"),
      ),
  );
}
function rank(rows, words, describe) {
  return rows
    .map((row) => {
      const tokens = terms(describe(row));
      const score = [...words].filter((t) => tokens.has(t)).length;
      return { row, score, ratio: score / Math.max(1, tokens.size) };
    })
    .filter((x) => x.score)
    .sort((a, b) => b.score - a.score || b.ratio - a.ratio)
    .map((x) => x.row);
}
export function route(task) {
  if (/\b(requirements?|clauses?|AT-\d+|[A-Z]+-\d{3})\b/i.test(task))
    return "requirements";
  if (
    /\b(dependenc\w*|workspace|manifest|crates?|packages?|forbid\w*)\b/i.test(
      task,
    )
  )
    return "packages";
  return "behavior";
}
export function brief(project, task, mode = route(task)) {
  if (typeof task !== "string" || !task.trim() || task.length > 4096)
    throw Error("Expected a task up to 4096 characters");
  const { report, graph, requirements } = project;
  const words = terms(task.split(/[.!?]\s/)[0]);
  let lines = [];
  if (mode === "requirements") {
    const top = rank(
      requirements,
      words,
      (r) => r.id + " " + r.statement + " " + r.verification.split(" ")[0],
    );
    const requested = new Set(
      task.toUpperCase().match(/\b[A-Z]+-\d{3}\b/g) ?? [],
    );
    const exact = requirements.filter((r) => requested.has(r.id));
    if (
      requested.size &&
      !exact.length &&
      ![...requested].some((id) => id.startsWith("AT-"))
    )
      throw Error("Unknown requirement");
    lines = [...new Set([...exact, ...top])]
      .slice(0, 3)
      .map((r) =>
        [
          r.id,
          r.verification.split(" ")[0],
          r.statement,
          r.components.join(","),
        ].join(" "),
      );
  } else if (mode === "packages") {
    const names = new Map(report.packages.map((p) => [p.manifest, p.name]));
    for (const c of report.checks.filter(
      (c) =>
        words.has(c.from) ||
        words.has(c.to) ||
        !report.checks.some((x) => words.has(x.from) || words.has(x.to)),
    )) {
      const path = c.path.length
        ? [c.path[0].from, ...c.path.map((e) => e.to)].map((m) => names.get(m))
        : [];
      lines.push([c.id, c.from + " → " + c.to, c.status, ...path].join(" "));
    }
    const manifests = report.files.filter(
      (f) => f === "Cargo.toml" || f.endsWith("/Cargo.toml"),
    );
    if (manifests.length) {
      const diff = execFileSync(
        "git",
        [
          "--literal-pathspecs",
          "diff",
          "--no-ext-diff",
          "--no-textconv",
          "-U1",
          report.revision,
          "--",
          ...manifests,
        ],
        { cwd: project.root, encoding: "utf8", maxBuffer: 4 << 20 },
      );
      if (diff)
        lines.push(
          diff
            .split("\n")
            .filter((l) => /^([+-]| \[)/.test(l))
            .join("\n")
            .slice(0, 800),
        );
    }
    if (/workspace|manifest|apps?/i.test(task))
      for (const p of report.packages.filter((p) =>
        p.manifest.startsWith("apps/"),
      ))
        lines.push(p.name + " Cargo manifest " + p.manifest);
    const cargo = readFileSync(join(project.root, "Cargo.toml"), "utf8");
    const exclude = cargo.match(/^\s*exclude\s*=\s*\[[^\]]*\]/m);
    if (exclude && /workspace|manifest|apps?/i.test(task))
      lines.push(exclude[0].trim());
    for (const p of rank(report.packages, words, (p) =>
      p.name.replace(/^forgeos-/, ""),
    ).slice(0, 4)) {
      lines.push(
        p.name +
          " " +
          p.dependencies.map((d) => d.kind + " " + names.get(d.to)).join(", "),
      );
    }
  } else if (mode === "behavior") {
    const flows = bindFlows(graph.nodes).map((f) => ({
      ...f,
      steps: [
        ...new Map(
          Object.values(f.paths)
            .flat()
            .map((s) => [s.symbol + s.label, s]),
        ).values(),
      ],
    }));
    const describe = (s) =>
      [s.label, s.data, s.state, s.symbol.split(":").at(-1)].join(" ");
    const ranked = rank(flows, words, (f) =>
      [f.id, f.title, f.test, ...f.steps.map(describe)].join(" "),
    );
    const evidence = new Set();
    for (const f of ranked.slice(0, 2)) {
      lines.push(
        [
          f.title,
          f.missing.length ? "incomplete" : "declared",
          f.test,
          ...f.requirements,
        ].join(" "),
      );
      const relevant = rank(f.steps, words, (s) =>
        [s.label, s.data, s.state, s.symbol.split(":").at(-1)].join(" "),
      );
      const best = [...new Set([...f.steps.slice(0, 1), ...relevant])].slice(
        0,
        6,
      );
      for (const s of best) {
        lines.push([s.symbol, "declared", s.label, s.data].join(" "));
        if (evidence.has(s.symbol) || !s.file) continue;
        evidence.add(s.symbol);
        const n = graph.nodes.find((n) => n.id === s.symbol);
        const body = readFileSync(join(project.root, s.file), "utf8")
          .split("\n")
          .slice(n.start[0] - 1, n.end[0]);
        const snippets = body
          .map((text, i) => ({ text: text.trim(), line: n.start[0] + i }))
          .filter(
            (x) =>
              /\.header\(|\.get\("|StatusCode::|^"[^"]+",|::[A-Z]\w*\)/.test(
                x.text,
              ) && x.text.length <= 115,
          );
        if (snippets.length)
          lines.push(
            snippets
              .slice(0, 3)
              .map((x) => "source " + x.line + " " + x.text)
              .join(" | "),
          );
      }
    }
    const tests = rank(
      graph.nodes.filter((n) => n.test),
      words,
      (n) => n.name,
    );
    if (!ranked.length && tests.length)
      lines.unshift("candidate test " + tests[0].name);
    for (const pkg of report.packages.filter((p) =>
      p.manifest.startsWith("apps/"),
    )) {
      const tokens = terms(pkg.name);
      if (![...tokens].some((w) => words.has(w))) continue;
      const matching = tests.find((n) =>
        [...terms(n.name)].some((t) => tokens.has(t)),
      );
      if (matching) lines.unshift("candidate test " + matching.name);
      for (const path of pkg.targets
        .map((t) => t.path)
        .filter((path) => graph.nodes.some((n) => n.file === path))) {
        const source = readFileSync(join(project.root, path), "utf8");
        lines.unshift(
          path +
            "\n" +
            source.slice(0, 1400) +
            (source.length > 1400 ? "\n[excerpt]" : ""),
        );
      }
    }
    const nodes = rank(
      graph.nodes.filter((n) => !n.test && n.kind === "function"),
      words,
      (n) => n.name + " " + n.file,
    );
    if (!ranked.length)
      for (const n of nodes.slice(0, 3))
        lines.push(n.file + ":" + n.at[0] + " " + n.name);
  } else throw Error("Unknown brief mode");
  if (!lines.length) throw Error("No matching evidence");
  if (mode === "behavior" && typeof report.dirty === "boolean")
    lines.unshift(report.dirty ? "Git has local changes" : "Git working tree clean");
  const out = [...new Set(lines)].join("\n");
  return out.length > 2400
    ? out.slice(0, 2370) + "\n[more evidence omitted]"
    : out;
}
export function runBrief(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { project: { type: "string" }, mode: { type: "string" } },
  });
  const task = positionals.join(" "),
    mode = values.mode ?? route(task);
  if (mode === "behavior")
    return console.log(brief(loadProject(values), task, mode));
  const root = resolve(values.project ?? ".");
  const { report, inventory } = loadReport(root);
  const requirements = attachOwners(report, approved(inventory.catalog));
  console.log(brief({ root, report, requirements }, task, mode));
}
