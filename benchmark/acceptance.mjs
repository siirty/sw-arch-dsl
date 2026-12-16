import { summarize, revision, schedule } from "./core.mjs";
import { usage } from "./usage.mjs";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

export function gates({ rows, summary }, maintenanceMs = null) {
  const expected = schedule();
  assert.equal(rows.length, expected.length);
  for (const [i, r] of rows.entries()) {
    const e = expected[i];
    assert.deepEqual(
      [r.key, r.task, r.arm, r.pair, r.revision],
      [e.key, e.task.id, e.arm, e.pair, revision],
    );
    assert.ok(Array.isArray(r.tools) && r.tools.length <= r.commands);
    assert.ok(Number.isFinite(r.totalMs) && r.totalMs >= 0);
    assert.equal(typeof r.correct, "boolean");
    if (r.status === "ok") {
      assert.ok(
        Number.isInteger(r.commands) && r.commands >= 0 && r.commands <= 15,
      );
      assert.ok(
        Number.isFinite(r.ms) &&
          r.ms >= 0 &&
          r.ms <= Math.min(180000, r.totalMs),
      );
      assert.ok(
        r.tokens === null || (Number.isSafeInteger(r.tokens) && r.tokens > 0),
      );
      assert.ok(
        r.tools.reduce((sum, t) => sum + t.ms, 0) <= r.ms + r.tools.length,
      );
    }
    for (const t of r.tools) {
      assert.ok(
        [
          "brief",
          "dependencies",
          "constraints",
          "tests",
          "context",
          "impact",
        ].includes(t.command),
      );
      assert.equal(typeof t.taskDefault, "boolean");
      if (t.taskDefault) assert.equal(t.command, "brief");
      assert.ok(
        Number.isSafeInteger(t.ms) &&
          t.ms >= 0 &&
          Number.isSafeInteger(t.bytes) &&
          t.bytes >= 0,
      );
      assert.ok(t.exit === null || Number.isInteger(t.exit));
      assert.equal(
        t.ok,
        t.bytes > 0 &&
          (t.exit === 0 || (t.command === "impact" && t.exit === 1)),
      );
    }
    if (r.arm === "baseline") assert.equal(r.tools.length, 0);
  }
  const { complete, missing, use, categories, ...metrics } = summary;
  assert.ok(complete);
  assert.deepEqual(missing, []);
  assert.deepEqual(metrics, summarize(rows));
  assert.deepEqual(use, usage(rows));
  for (const category of new Set(expected.map((r) => r.task.category))) {
    assert.deepEqual(
      categories[category],
      summarize(rows.filter((r) => r.task.startsWith(category + "-"))),
    );
  }
  const errors = (arm) =>
    rows.filter(
      (r) =>
        r.arm === arm &&
        r.task.startsWith("architecture-") &&
        !(r.correct && r.status === "ok"),
    ).length;
  const base = errors("baseline");
  const work = rows
    .filter((r) => r.arm === "assisted")
    .reduce((n, r) => n + r.totalMs, 0);
  if (maintenanceMs !== null)
    assert.ok(Number.isFinite(maintenanceMs) && maintenanceMs >= 0);
  return {
    completeTrials: metrics.failed === 0,
    investigation: metrics.ms?.saving >= 0.35,
    commands: metrics.commands?.saving >= 0.4,
    providerTokens:
      metrics.tokens?.saving == null ? null : metrics.tokens.saving >= 0.3,
    accuracy: metrics.arms.assisted.correct >= metrics.arms.baseline.correct,
    architectureErrors: base ? 1 - errors("assisted") / base >= 0.3 : null,
    appropriateUse: use.adoption > 0.8,
    maintenance:
      maintenanceMs === null
        ? null
        : maintenanceMs / (work + maintenanceMs) < 0.05,
  };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[3] !== undefined)
    assert.match(process.argv[3], /^\d+(?:\.\d+)?$/);
  const result = gates(
    JSON.parse(readFileSync(process.argv[2], "utf8")),
    process.argv[3] === undefined ? null : Number(process.argv[3]),
  );
  console.log(JSON.stringify(result, null, 2));
  if (!Object.values(result).every((v) => v === true)) process.exitCode = 1;
}
