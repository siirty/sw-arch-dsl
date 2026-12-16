import test from "node:test";
import assert from "node:assert/strict";
import { schedule, summarize, grade } from "../benchmark/core.mjs";

test("balanced task pairs alternate order and have stable keys", () => {
  const runs = schedule();
  assert.equal(runs.length, 120);
  assert.equal(new Set(runs.map((r) => r.key)).size, 120);
  for (let i = 0; i < 120; i += 2) {
    assert.equal(runs[i].task.id, runs[i + 1].task.id);
    assert.notEqual(runs[i].arm, runs[i + 1].arm);
  }
  assert.equal(schedule(true).length, 10);
});

test("incomplete pairs and missing provider usage never count as wins", () => {
  const rows = schedule()
    .slice(0, 5)
    .map((r) => ({
      key: r.key,
      pair: r.pair,
      arm: r.arm,
      task: r.task.id,
      status: "ok",
      correct: true,
      ms: r.arm === "baseline" ? 100 : 75,
      tokens: null,
    }));
  rows[2].status = "timeout";
  const report = summarize(rows);
  assert.equal(report.pairs, 1);
  assert.equal(report.failed, 1);
  assert.equal(report.unpaired, 1);
  assert.equal(report.ms.saving, 0.25);
  assert.equal(report.tokens, null);
  assert.equal(report.ms.ci95, null);
  assert.throws(() => summarize([...rows, rows[0]]));
});

test("strict field matching rejects guesses and partial answers", () => {
  const task = schedule()[0].task;
  assert.equal(grade(task, task.expected), true);
  assert.equal(grade(task, {}), false);
  assert.equal(grade(task, { ...task.expected, extra: "x" }), false);
});

test("bootstrap varies across tasks and excludes incorrect answers from savings", () => {
  const rows = schedule()
    .slice(0, 4)
    .map((r, i) => ({
      pair: r.pair,
      arm: r.arm,
      task: r.task.id,
      status: "ok",
      correct: true,
      ms: [100, 10, 190, 100][i],
    }));
  assert.deepEqual(
    summarize(rows).ms.ci95.map((x) => Math.round(x * 100)),
    [-90, 90],
  );
  rows[0].correct = false;
  rows[0].ms = 1;
  const report = summarize(rows);
  assert.equal(report.pairs, 1);
  assert.equal(report.assistedOnly, 1);
  assert.equal(report.arms.baseline.accuracy, 0.5);
  assert.equal(Math.round(report.ms.saving * 100), -90);
});
