import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";
import { loadProject } from "./context.mjs";
import { assess, readRecords } from "./verification.mjs";

export function sideBySide(diff) {
  const rows = [];
  let minus = [],
    plus = [],
    active = false;
  function flush() {
    for (let i = 0; i < Math.max(minus.length, plus.length); i++)
      rows.push([minus[i] ?? null, plus[i] ?? null]);
    minus = [];
    plus = [];
  }
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@ ")) {
      flush();
      if (active) rows.push(["…", "…"]);
      active = true;
      continue;
    }
    if (!active) continue;
    if (line.startsWith("-")) minus.push(line);
    if (line.startsWith("+")) plus.push(line);
    if (line.startsWith(" ")) {
      flush();
      rows.push([line, line]);
    }
  }
  flush();
  return rows;
}
export function renderExplorer(data) {
  const asset = (name) =>
    readFileSync(
      new URL("../viewer/explorer." + name, import.meta.url),
      "utf8",
    );
  return (
    '<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>ForgeOS · Architecture</title><style>' +
    asset("css") +
    '</style><body><main id="app"></main><script id="snapshot" type="application/json">' +
    JSON.stringify(data).replaceAll("<", "\\u003c") +
    "</script><script>" +
    asset("js") +
    "</script></body></html>"
  );
}
export function runExplorer(args) {
  const { values: v } = parseArgs({
    args,
    options: Object.fromEntries(
      [
        "project",
        "output",
        "index",
        "records",
        "base",
        "head",
        "store",
        "format",
      ].map((k) => [k, { type: "string" }]),
    ),
  });
  if (
    !v.output ||
    Boolean(v.base) !== Boolean(v.head) ||
    !["html", "json"].includes(v.format ?? "html")
  )
    throw Error(
      "explore --output NEW_FILE [--base REV --head REV] [--format html|json]",
    );
  const project = loadProject(v);
  const data = assess(project, v.records ? readRecords(v.records) : []);
  data.lessons = project.lessons.filter((r) => r.status === "accepted");
  if (v.format === "json") {
    writeFileSync(v.output, JSON.stringify(data), { flag: "wx", mode: 0o600 });
    return;
  }
  data.semantic = project.graph.semantic;
  data.nodes = project.graph.nodes.map(
    ({ id, name, kind, at, file, parent, test, signature, cfg }) => ({
      id,
      name,
      kind,
      at,
      file,
      parent,
      test,
      signature,
      cfg,
    }),
  );
  data.edges = project.graph.edges
    .filter((e) => e.to)
    .map(({ from, to, kind, at }) => ({ from, to, kind, at }));
  data.diffs = [];
  if (data.base) {
    for (const file of data.files.filter((f) => f.endsWith(".rs"))) {
      const patch = execFileSync(
        "git",
        [
          "--literal-pathspecs",
          "diff",
          "--no-ext-diff",
          "--no-textconv",
          "-U2",
          data.base,
          data.revision,
          "--",
          file,
        ],
        { cwd: project.root, encoding: "utf8", maxBuffer: 8 << 20 },
      );
      data.diffs.push({ file, rows: sideBySide(patch) });
    }
  }
  writeFileSync(v.output, renderExplorer(data), { flag: "wx", mode: 0o600 });
}
