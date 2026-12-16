import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { loadProject, query, renderBudget } from "../scripts/context.mjs";
import { brief } from "../scripts/brief.mjs";
import { assess } from "../scripts/verification.mjs";
import { ownership } from "../examples/forgeos/owners.mjs";
import assert from "node:assert/strict";
export const requests = [
  { mode: "context", target: "RUN-011" },
  {
    mode: "brief",
    target:
      "Which deployment requirements cover recovering interrupted operations?",
  },
  { mode: "tests", target: "@runtime" },
  { mode: "constraints", target: "@shell" },
  {
    mode: "brief",
    target: "Review local package dependencies of forgeos-runtime",
  },
  { mode: "brief", target: "Explain the replay path during launch" },
  { mode: "context", target: "@converter" },
  { mode: "context", target: "APP-003", format: "text" },
  { mode: "context", target: "RUN-006" },
  { mode: "context", target: "@sandbox" },
];
async function benchmark(project) {
  const p = loadProject({ project });
  const data = assess(p);
  for (const clause of data.catalog)
    assert.equal(brief(p, clause.id).split(" ")[0], clause.id);
  const mapped = data.catalog.filter((r) => r.components.length).length;
  assert.ok(mapped / data.catalog.length >= 0.8, "Below mapping target");
  assert.equal(mapped, Object.keys(ownership).length, "Stale ownership");
  assert.equal(data.diagnostics.length, 0);
  return exercise(project, p, requests, {
    mapped,
    clauses: data.catalog.length,
  });
}
export async function exercise(project, p, requests, details = {}) {
  const expected = requests.map(({ target, mode, format }) =>
    mode === "brief"
      ? brief(p, target)
      : renderBudget(query(p, mode, target), format ?? "json", 1000),
  );
  const start = performance.now();
  const server = spawn(
    process.execPath,
    [
      fileURLToPath(new URL("../scripts/swarch.mjs", import.meta.url)),
      "serve",
      "--project",
      project,
    ],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const lines = createInterface({ input: server.stdout })[
    Symbol.asyncIterator
  ]();
  const samples = [];
  try {
    for (let i = 0; i < 101; i++) {
      const j = i % requests.length,
        t = performance.now();
      server.stdin.write(JSON.stringify(requests[j]) + "\n");
      const reply = JSON.parse((await lines.next()).value);
      const elapsed = performance.now() - (i ? t : start);
      assert.equal(reply.error, undefined);
      assert.equal(reply.output, expected[j]);
      assert.equal(reply.reused, i !== 0);
      samples.push(elapsed);
    }
    const cold = samples.shift();
    samples.sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        revision: p.report.revision,
        ...details,
        cold,
        p50: samples[49],
        p95: samples[94],
        max: samples.at(-1),
        n: samples.length,
      }),
    );
    assert.ok(samples[94] < 100, "Warm query p95 exceeded 100 ms");
  } finally {
    server.kill();
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  await benchmark(process.argv[2]);
