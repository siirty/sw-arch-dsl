// Measure additional architecture checks alongside ForgeOS verification.
// Invoke once per revision in a trusted, disposable checkout.
import { spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const self = fileURLToPath(import.meta.url);
const sha = /^[a-f0-9]{64}$/;
export function summarizeUpkeep(rows, expected) {
  assert.deepEqual(
    rows.map((r) => r.revision),
    expected,
  );
  assert.ok(rows.length > 0);
  const seen = new Set();
  let verificationMs = 0,
    architectureMs = 0;
  for (const [i, r] of rows.entries()) {
    assert.ok(
      sha.test(r.revision) && sha.test(r.base) && r.revision !== r.base,
    );
    if (i === 0) seen.add(r.base);
    else assert.equal(r.base, rows[i - 1].revision);
    assert.ok(!seen.has(r.revision));
    seen.add(r.revision);
    for (const ms of [r.verificationMs, r.architectureMs])
      assert.ok(Number.isSafeInteger(ms) && ms > 0);
    verificationMs += r.verificationMs;
    architectureMs += r.architectureMs;
  }
  const failed = rows.filter(
    (r) =>
      r.productExit !== 0 ||
      r.analysisExit !== 0 ||
      !Number.isSafeInteger(r.mapped) ||
      !Number.isSafeInteger(r.clauses) ||
      r.clauses <= 0 ||
      r.mapped > r.clauses ||
      r.mapped / r.clauses < 0.8,
  ).length;
  return {
    failed,
    verificationMs,
    architectureMs,
    automaticShare: failed
      ? null
      : architectureMs / (verificationMs + architectureMs),
  };
}
async function check(project, base, revision) {
  const { loadProject } = await import("../scripts/context.mjs");
  const { assess } = await import("../scripts/verification.mjs");
  const { ownership } = await import("../examples/forgeos/owners.mjs");
  const result = assess(loadProject({ project, base, head: revision }));
  assert.equal(result.staticStatus, "clear");
  assert.equal(result.indeterminate, false);
  const mapped = result.catalog.filter((c) => c.components.length).length;
  assert.equal(mapped, Object.keys(ownership).length);
  return { mapped, clauses: result.catalog.length };
}
function measure(project) {
  const git = (...args) =>
    execFileSync("git", args, { cwd: project, encoding: "utf8" }).trim();
  assert.equal(git("status", "--porcelain"), "");
  const revision = git("rev-parse", "HEAD");
  const base = git("rev-parse", "HEAD^1");
  assert.ok(sha.test(revision) && sha.test(base));
  const start = performance.now();
  const product = spawnSync("cargo", ["xtask", "verify"], {
    cwd: project,
    stdio: ["ignore", 2, 2],
  });
  const mid = performance.now();
  const analysis = spawnSync(
    process.execPath,
    [self, "--check", project, base, revision],
    { encoding: "utf8", stdio: ["ignore", "pipe", 2] },
  );
  const end = performance.now();
  const row = {
    base,
    revision,
    productExit: product.status,
    analysisExit: analysis.status,
    verificationMs: Math.round(mid - start),
    architectureMs: Math.round(end - mid),
    ...(analysis.status === 0 ? JSON.parse(analysis.stdout) : {}),
  };
  console.log(JSON.stringify(row));
  if (summarizeUpkeep([row], [revision]).failed) process.exitCode = 1;
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const [mode, project, base, revision] = process.argv.slice(2);
  if (mode === "--check")
    console.log(JSON.stringify(await check(project, base, revision)));
  else if (
    mode === "--report" &&
    project &&
    base &&
    revision &&
    process.argv[6]
  ) {
    const rows = readFileSync(project, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const repository = process.argv[6];
    assert.ok(sha.test(base) && sha.test(revision));
    const expected = execFileSync(
      "git",
      ["rev-list", "--first-parent", "--reverse", base + ".." + revision],
      { cwd: repository, encoding: "utf8" },
    )
      .trim()
      .split("\n");
    assert.equal(rows[0]?.base, base);
    assert.equal(expected.at(-1), revision);
    const summary = summarizeUpkeep(rows, expected);
    console.log(JSON.stringify({ summary, rows }, null, 2));
    if (summary.failed || summary.automaticShare >= 0.05) process.exitCode = 1;
  } else if (mode === "--trusted-project" && project) measure(resolve(project));
  else
    throw Error(
      "Usage: node benchmark/upkeep.mjs --trusted-project DISPOSABLE_CHECKOUT",
    );
}
