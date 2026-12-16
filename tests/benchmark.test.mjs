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

test("observable transcript size never fills missing provider usage", () => {
  const rows = schedule()
    .slice(0, 2)
    .map(({ arm, pair, task }) => ({
      arm,
      pair,
      task: task.id,
      status: "ok",
      correct: true,
      visibleTokens: arm === "baseline" ? 100 : 150,
      tokens: null,
    }));
  const result = summarize(rows);
  assert.equal(result.tokens, null);
  assert.equal(result.visibleTokens.saving, -0.5);
  delete rows[0].visibleTokens;
  assert.equal(summarize(rows).visibleTokens, null);
});

test("failed setup closes a trial and an absent pair makes the report incomplete", async (t) => {
  const { mkdtempSync, rmSync, existsSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const dir = mkdtempSync(join(tmpdir(), "session-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const run = (id) =>
    spawnSync(process.execPath, ["benchmark/session.mjs", dir, id], {
      encoding: "utf8",
      env: { ...process.env, SWARCH_SUBJECT: join(dir, "absent") },
    });
  assert.equal(run("0").status, 1);
  assert.equal(existsSync(join(dir, "0")), false);
  assert.match(run("0").stderr, /Trial closed/);
  const result = run("report");
  assert.equal(result.status, 2);
  const { summary, rows } = JSON.parse(result.stdout);
  assert.equal(summary.complete, false);
  assert.equal(summary.missing.length, 119);
  assert.equal(summary.failed, 1);
  assert.equal(rows[0].status, "setup-error");
  assert.equal(rows[0].visibleTokens, null);
});

for (const run of ["initial", "forgeos"])
  test(`published ${run} results match all scheduled pairs and aggregate metrics`, async () => {
    const { readFileSync } = await import("node:fs");
    const { rows, summary } = JSON.parse(
      readFileSync(
        new URL(`../benchmark/results/${run}.json`, import.meta.url),
      ),
    );
    const { categories, complete, missing, ...metrics } = summary;
    assert.equal(complete, true);
    assert.deepEqual(missing, []);
    assert.deepEqual(
      rows.map((r) => r.key),
      schedule().map((t) => t.key),
    );
    assert.deepEqual(metrics, summarize(rows));
    for (const [category, report] of Object.entries(categories))
      assert.deepEqual(
        report,
        summarize(rows.filter((r) => r.task.startsWith(category + "-"))),
      );
  });

test(
  "pathless ripgrep searches the checkout and broad reads preserve a prefix",
  { skip: !process.env.SWARCH_TEST_READER },
  async (t) => {
    const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join, resolve } = await import("node:path");
    const { spawnSync } = await import("node:child_process");
    const dir = mkdtempSync(join(tmpdir(), "reader-"));
    t.after(() => rmSync(dir, { force: true, recursive: true }));
    writeFileSync(join(dir, "fixture"), "wanted\n" + "row\n".repeat(30000));
    const run = (q) =>
      spawnSync(process.execPath, [resolve("benchmark/reader.mjs"), "rg", q], {
        cwd: dir,
        encoding: "utf8",
      });
    assert.match(run("wanted").stdout, /fixture:wanted/);
    const broad = run("row");
    assert.equal(broad.status, 0);
    assert.match(broad.stdout, /truncated output[\s\S]*fixture:row/);
    assert.ok(broad.stdout.length < 66000);
  },
);
