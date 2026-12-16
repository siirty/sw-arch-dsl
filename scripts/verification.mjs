import { flows } from "../examples/forgeos/scenarios.mjs";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync, execFileSync } from "node:child_process";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { loadProject } from "./context.mjs";
export { flows };

const binaries = {
  replay: ["forgeos-shell", "unit-converter"],
  install: ["forgeos-ops", "forgeos-developer", "forgeos-validator"],
  permissions: ["unit-converter"],
  recovery: ["unit-converter"],
};
const testFile = "crates/forgeos-runtime/tests/converter_slice.rs";
export function bindFlows(nodes) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return flows.map((flow) => {
    const missing = new Set();
    const testId = testFile + "::function:" + flow.test;
    if (!byId.get(testId)?.test) missing.add(testId);
    const paths = Object.fromEntries(
      Object.entries(flow.paths).map(([k, steps]) => [
        k,
        steps.map((s) => {
          const n = byId.get(s.symbol);
          if (!n) missing.add(s.symbol);
          return { ...s, at: n?.at, file: n?.file };
        }),
      ]),
    );
    return {
      ...flow,
      binaries: ["forgeos-runtime", "forgeos-cli", ...binaries[flow.id]],
      origin: "declared",
      testId,
      paths,
      missing: [...missing],
    };
  });
}

export function parseCargo(log, test) {
  const results = log
    .split(/\r?\n/)
    .filter((line) => line.startsWith("test " + test + " ... "));
  if (results.length !== 1) throw Error("Expected one result for " + test);
  const result = results[0].slice(("test " + test + " ... ").length);
  if (result !== "ok" && result !== "FAILED")
    throw Error("Incomplete result for " + test);
  return result === "ok" ? "passed" : "failed";
}

export function evaluate(req, declared, records, report) {
  const related = declared.filter((f) => f.requirements.includes(req.id));
  if (!related.length) return req.components.length ? "specified" : "unmapped";
  if (related.some((f) => f.missing.length)) return "indeterminate";
  const states = related.map((flow) => {
    const rows = records.filter(
      (r) =>
        r.test === flow.test && r.requirements.some((x) => x.id === req.id),
    );
    const current = rows.filter(
      (r) =>
        !report.dirty &&
        r.revision === report.revision &&
        r.requirements.some(
          (x) =>
            x.id === req.id &&
            x.revision === req.revision &&
            x.sha256 === req.sha256,
        ),
    );
    return current.some((r) => r.result === "failed")
      ? "failed"
      : current.some((r) => r.result === "incomplete")
        ? "indeterminate"
        : current.some((r) => r.result === "passed")
          ? "passed"
          : rows.length
            ? "stale"
            : "missing";
  });
  return ["failed", "indeterminate", "stale", "missing", "passed"].find((s) =>
    states.includes(s),
  );
}

export function traceImpact(packages, files) {
  const paths = new Map();
  const reverse = new Map();
  for (const pkg of packages) {
    const file = files.find((f) => f.startsWith(dirname(pkg.manifest) + "/"));
    if (file) paths.set(pkg.manifest, [file, pkg.manifest]);
    for (const dep of pkg.dependencies.filter((d) => d.kind === "normal")) {
      if (!reverse.has(dep.to)) reverse.set(dep.to, []);
      reverse.get(dep.to).push(pkg.manifest);
    }
  }
  for (const [manifest, path] of paths) {
    for (const consumer of reverse.get(manifest) ?? [])
      if (!paths.has(consumer)) paths.set(consumer, [...path, consumer]);
  }
  return paths;
}

export function readRecords(path) {
  const records = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(records)) throw Error("Expected a test record array");
  for (const r of records) {
    if (
      !flows.some((f) => f.test === r.test) ||
      !["passed", "failed", "incomplete"].includes(r.result) ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(r.revision) ||
      !/^[a-f0-9]{64}$/.test(r.artifact) ||
      !Array.isArray(r.requirements) ||
      !r.requirements.length ||
      r.requirements.some(
        (x) =>
          !x.id ||
          !Number.isSafeInteger(x.revision) ||
          !/^[a-f0-9]{64}$/.test(x.sha256),
      )
    )
      throw Error("Invalid test record");
    const log = readFileSync(path + "." + r.artifact + ".log", "utf8");
    if (
      createHash("sha256").update(log).digest("hex") !== r.artifact ||
      (r.result !== "incomplete" && parseCargo(log, r.test) !== r.result)
    )
      throw Error("Log does not match test record");
  }
  return records;
}

function executeTests({ root, requirements, report }, out) {
  if (report.dirty) throw Error("A clean revision is required for evidence");
  const cargo = (...args) =>
    spawnSync("cargo", args, {
      cwd: root,
      timeout: 600000,
      encoding: "utf8",
      maxBuffer: 32 << 20,
      env: {
        ...process.env,
        CARGO_NET_OFFLINE: "true",
        CARGO_TERM_COLOR: "never",
      },
    });
  const build = cargo("build", "--locked", "--workspace");
  if (build.status !== 0)
    throw Error("Workspace build failed: " + build.stderr?.slice(-1000));
  const records = [];
  for (const test of new Set(flows.map((f) => f.test))) {
    const run = cargo(
      "test",
      "--locked",
      "-p",
      "forgeos-runtime",
      "--test",
      "converter_slice",
      test,
      "--",
      "--exact",
    );
    let result = "incomplete";
    if (!run.error && !run.signal) {
      try {
        const observed = parseCargo(run.stdout, test);
        if ((run.status === 0) === (observed === "passed")) result = observed;
      } catch {
        /* Retain diagnostics even if the test produced no result. */
      }
    }
    const log =
      (run.stdout ?? "") +
      "\n" +
      (run.stderr ?? "") +
      (run.error?.message ?? "");
    const artifact = createHash("sha256").update(log).digest("hex");
    writeFileSync(out + "." + artifact + ".log", log, {
      flag: "wx",
      mode: 0o600,
    });
    const ids = new Set(
      flows.filter((f) => f.test === test).flatMap((f) => f.requirements),
    );
    records.push({
      test,
      artifact,
      revision: report.revision,
      result,
      requirements: requirements
        .filter((r) => ids.has(r.id))
        .map(({ id, revision, sha256 }) => ({ id, revision, sha256 })),
    });
  }
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  if (
    git("rev-parse", "HEAD") !== report.revision ||
    git("status", "--porcelain", "--untracked-files=all")
  )
    throw Error("Checkout changed during verification");
  writeFileSync(out, JSON.stringify(records, null, 2), {
    flag: "wx",
    mode: 0o600,
  });
  return records;
}

export function assess({ report, graph, requirements }, records = []) {
  const scenarios = bindFlows(graph.nodes);
  const approved = new Set(requirements.map((r) => r.id));
  for (const flow of scenarios)
    for (const id of flow.requirements)
      if (!approved.has(id)) throw Error("Missing requirement " + id);
  const paths = traceImpact(report.packages, report.files);
  const global = report.files.filter((p) =>
    [
      "Cargo.toml",
      "Cargo.lock",
      "rust-toolchain.toml",
      ".cargo/config.toml",
      "specifications/acceptance.md",
    ].includes(p),
  );
  const binaryPaths = new Map(
    report.packages.map((p) => [p.name, paths.get(p.manifest)]),
  );
  const testWitnesses = scenarios.flatMap((f) =>
    f.binaries
      .filter((b) => binaryPaths.get(b))
      .map((b) => ({ test: f.test, binary: b, path: binaryPaths.get(b) })),
  );
  const catalog = requirements.map((r) => {
    const witnesses = report.components
      .filter((c) => r.components.includes(c.id) && paths.has(c.manifest))
      .map((c) => paths.get(c.manifest));
    if (report.files.includes(r.source)) witnesses.push([r.source]);
    if (global.length && r.components.length) witnesses.push(global);
    const related = scenarios.filter((f) => f.requirements.includes(r.id));
    return {
      ...r,
      witnesses,
      tests: [...new Set(related.map((f) => f.test))],
      testStatus: evaluate(r, scenarios, records, report),
    };
  });
  const affected = catalog.filter((r) => r.witnesses.length);
  const tests = new Set([
    ...affected.flatMap((r) => r.tests),
    ...testWitnesses.map((w) => w.test),
  ]);
  for (const flow of scenarios)
    if (
      Object.values(flow.paths)
        .flat()
        .some((s) => report.files.includes(s.file)) ||
      report.files.includes(testFile)
    )
      tests.add(flow.test);
  return {
    schemaVersion: 1,
    revision: report.revision,
    base: report.base,
    dirty: report.dirty,
    files: report.files,
    checks: report.checks,
    staticStatus: report.staticStatus,
    inventory: report.packages,
    components: report.components,
    coverage: graph.coverage,
    diagnostics: graph.diagnostics,
    scenarios,
    catalog,
    records,
    impact: {
      testWitnesses,
      paths: Object.fromEntries(paths),
      requirements: affected.map((r) => r.id),
      tests: [...tests],
      global,
    },
    indeterminate:
      catalog.some((r) => r.testStatus === "indeterminate") ||
      scenarios.some((s) => s.missing.length > 0) ||
      !!graph.diagnostics.length,
  };
}

function markdown(result) {
  const lines = [
    "# ForgeOS architecture review",
    "",
    result.revision + (result.dirty ? " (working tree)" : ""),
    "",
    "Local dependency policy · " + result.staticStatus,
  ];
  for (const c of result.checks.filter((c) => c.path.length))
    lines.push(
      "- " +
        c.id +
        " · " +
        [c.path[0].from, ...c.path.map((p) => p.to)].join(" → "),
    );
  if (result.indeterminate)
    lines.push(
      "Incomplete source mappings or parse errors. Review the JSON diagnostics.",
    );
  lines.push("", "## Potential impact", "");
  for (const r of result.catalog.filter((r) => r.witnesses.length))
    for (const path of r.witnesses)
      lines.push(
        "- " +
          r.id +
          " · " +
          path.join(" → ") +
          " · linked test status " +
          r.testStatus,
      );
  if (!result.impact.requirements.length)
    lines.push("No mapped requirements identified.");
  lines.push("", "## Linked test status", "");
  for (const r of result.catalog.filter((r) => r.tests.length))
    lines.push("- " + r.id + " · " + r.testStatus + " · " + r.tests.join(", "));
  for (const w of result.impact.testWitnesses)
    lines.push("- Test binary · " + w.path.join(" → ") + " → " + w.test);
  lines.push(
    "",
    "## Suggested tests",
    "",
    ...result.impact.tests.map((t) => "- `" + t + "`"),
    "",
    "A passing linked test is partial evidence. Inspect each requirement separately.",
  );
  return lines.join("\n");
}

export function runVerification(args) {
  const {
    values: v,
    positionals: [mode, ...extra],
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...Object.fromEntries(
        [
          "project",
          "index",
          "records",
          "base",
          "head",
          "format",
          "run-tests",
        ].map((k) => [k, { type: "string" }]),
      ),
      "trusted-project": { type: "boolean" },
    },
  });
  if (
    extra.length ||
    !["json", "markdown"].includes(v.format ?? "json") ||
    (mode === "review" ? !(v.base && v.head) : v.base || v.head)
  )
    throw Error("Use review --base REV --head REV, impact or verify");
  if (
    v["run-tests"] !== undefined &&
    (!v["run-tests"] || mode !== "verify" || !v["trusted-project"] || v.records)
  )
    throw Error("Use verify --trusted-project --run-tests NEW_FILE");
  const project = loadProject(v);
  const records = v["run-tests"]
    ? executeTests(project, v["run-tests"])
    : v.records
      ? readRecords(v.records)
      : [];
  const result = assess(project, records);
  console.log(
    v.format === "markdown" ? markdown(result) : JSON.stringify(result),
  );
  if (result.indeterminate) process.exitCode = 2;
  else if (
    result.staticStatus === "blocked" ||
    result.catalog.some((r) => r.testStatus === "failed")
  )
    process.exitCode = 1;
}
