import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gates } from "../benchmark/acceptance.mjs";
const report = (name) =>
  JSON.parse(
    readFileSync(
      new URL("../benchmark/results/tool-" + name + ".json", import.meta.url),
    ),
  );
test("rebuild pilot and revised results from actual trials, keep unknowns open", () => {
  assert.deepEqual(gates(report("pilot")), {
    completeTrials: true,
    investigation: false,
    commands: false,
    providerTokens: null,
    accuracy: false,
    architectureErrors: false,
    appropriateUse: false,
    maintenance: null,
  });
  assert.deepEqual(gates(report("live")), {
    completeTrials: true,
    investigation: false,
    commands: true,
    providerTokens: null,
    accuracy: true,
    architectureErrors: true,
    appropriateUse: true,
    maintenance: null,
  });
});
test("reject empty, failed or mismatched calls claimed as successful", () => {
  for (const patch of [
    { bytes: 0 },
    { exit: 2 },
    { command: "tests" },
    { ms: -1 },
  ]) {
    const data = report("live");
    Object.assign(data.rows.find((r) => r.tools.length).tools[0], patch);
    assert.throws(() => gates(data));
  }
  const data = report("live");
  data.summary.use.calls++;
  assert.throws(() => gates(data));
  data.rows.pop();
  assert.throws(() => gates(data));
});
test("approved provider controller meters turns and records actual tool execution", async (t) => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join, resolve } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const dir = mkdtempSync(join(tmpdir(), "controlled-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const provider = join(dir, "provider.mjs");
  writeFileSync(
    provider,
    `#!/usr/bin/env node
 import {readFileSync} from "node:fs"
 const {transcript}=JSON.parse(readFileSync(0,"utf8"))
 const message=transcript.length===1?{read:["arch"]}:{answer:{source:"a".repeat(50000),exit:JSON.parse(transcript.at(-1).content).exit}}
 console.log(JSON.stringify({message,usage:{total_tokens:10}}))`,
    { mode: 0o700 },
  );
  const result = JSON.parse(
    execFileSync(process.execPath, [resolve("benchmark/driver.mjs")], {
      cwd: dir,
      input: JSON.stringify({ prompt: "RUN-007", explicitTools: true }),
      env: { ...process.env, SWARCH_PROVIDER: provider },
    }),
  );
  assert.equal(result.answer.source.length, 50000);
  const reader = join(dir, "failed-reader.mjs");
  writeFileSync(reader, "process.exit(125)");
  assert.throws(
    () =>
      execFileSync(process.execPath, [resolve("benchmark/driver.mjs")], {
        cwd: dir,
        input: JSON.stringify({ prompt: "Read the project" }),
        stdio: "pipe",
        env: {
          ...process.env,
          SWARCH_PROVIDER: provider,
          SWARCH_READER: reader,
        },
      }),
    /Reader unavailable/,
  );
  assert.equal(result.tokens, 20);
  assert.equal(result.commands, 1);
  assert.equal(result.tools.length, 1);
  assert.equal(result.tools[0].taskDefault, true);
  assert.equal(result.tools[0].ok, false);
  assert.equal(result.answer.exit, result.tools[0].exit);
});
test("final benchmark passes measured gates without assuming provider or maintenance data", () => {
  const data = report("final");
  assert.deepEqual(gates(data), {
    completeTrials: true,
    investigation: true,
    commands: true,
    providerTokens: null,
    accuracy: true,
    architectureErrors: true,
    appropriateUse: true,
    maintenance: null,
  });
  assert.equal(data.summary.use.calls, 60);
  assert.equal(data.summary.use.successful, 60);
  assert.equal(data.summary.pairs, 56);
});
