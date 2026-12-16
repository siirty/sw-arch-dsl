import test from "node:test";
import assert from "node:assert/strict";
import { summarizeUpkeep } from "../benchmark/upkeep.mjs";
const row = {
  base: "a".repeat(64),
  revision: "b".repeat(64),
  productExit: 0,
  analysisExit: 0,
  verificationMs: 900,
  architectureMs: 100,
  mapped: 80,
  clauses: 100,
};
const next = {
  ...row,
  base: row.revision,
  revision: "c".repeat(64),
  verificationMs: 3000,
};
test("share uses total measured work across consecutive revisions", () => {
  assert.deepEqual(
    summarizeUpkeep([row, next], [row.revision, next.revision]),
    {
      failed: 0,
      verificationMs: 3900,
      architectureMs: 200,
      automaticShare: 200 / 4100,
    },
  );
  for (const rows of [
    [],
    [row, row],
    [row, { ...next, base: row.base }],
    [row, { ...next, revision: row.base }],
    [{ ...row, architectureMs: -1 }],
  ])
    assert.throws(() =>
      summarizeUpkeep(
        rows,
        rows.map((r) => r.revision),
      ),
    );
});
test("failed or incomplete verification never earns a low upkeep share", () => {
  for (const patch of [
    { productExit: 1 },
    { analysisExit: null },
    { mapped: 79 },
    { mapped: undefined },
    { clauses: 0 },
  ]) {
    const result = summarizeUpkeep(
      [row, { ...next, ...patch }],
      [row.revision, next.revision],
    );
    assert.equal(result.failed, 1);
    assert.equal(result.automaticShare, null);
  }
});

test("a missing first or last sample fails even on an otherwise continuous run", () => {
  for (const r of [row, next])
    assert.throws(() => summarizeUpkeep([r], [row.revision, next.revision]));
});
test("published verification workload preserves all five merges and measured costs", async () => {
  const { readFileSync } = await import("node:fs");
  const { rows, summary } = JSON.parse(
    readFileSync(new URL("../benchmark/results/upkeep.json", import.meta.url)),
  );
  const expected = [
    "5f760957078c0a5e2bb663f959121dd195a097778e30982cfa75a958a63ab4c0",
    "43da1709cf6c34e1b0be3e9af8d4d93e62a5e1f761fcc969eb63c4d8f3dd4c70",
    "effa9b74e8eb311f8dd88846f28ff17290a2ab5435fdde7e1a7e2468d87e6ea1",
    "7f74ff1a56179cac8078791d32b5ae9e4a15051a1381891dc4711fc62eb7bdc3",
    "b10819115227ba8f5b1707069eda82f268f0587c07539d2f07dd111d7eeb920e",
  ];
  const { revision } = await import("../benchmark/core.mjs");
  assert.equal(rows[0].base, revision);
  assert.deepEqual(summarizeUpkeep(rows, expected), summary);
});
