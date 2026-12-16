import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  appendFileSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { schedule, grade, summarize, revision } from "./core.mjs";

import { usage } from "./usage.mjs";
const hash = (data) => createHash("sha256").update(data).digest("hex");
const run = (bin, args, cwd, opts = {}) =>
  execFileSync(bin, args, {
    cwd,
    encoding: "utf8",
    timeout: 60000,
    maxBuffer: 32 << 20,
    ...opts,
  });
const swarch = fileURLToPath(new URL("../scripts/swarch.mjs", import.meta.url));
const sandbox = [
  "--unshare-all",
  "--die-with-parent",
  "--new-session",
  "--ro-bind",
  "/usr",
  "/usr",
  "--symlink",
  "usr/bin",
  "/bin",
  "--symlink",
  "usr/lib",
  "/lib",
  "--symlink",
  "usr/lib64",
  "/lib64",
  "--dev",
  "/dev",
  "--proc",
  "/proc",
  "--tmpfs",
  "/tmp",
  "--clearenv",
  "--setenv",
  "PATH",
  "/usr/bin:/bin",
  "--chdir",
  "/tmp",
];

export function fixture(root, project, task) {
  // No shared Git objects, prior trial logs or untracked developer files.
  run("tar", ["-xf", "-"], root, {
    input: run("git", ["archive", revision], project, { encoding: "buffer" }),
  });
  run("git", ["init", "-q"], root);
  if (task.category !== "diagnosis") run("git", ["add", "-f", "."], root);
  if (task.category !== "diagnosis")
    run(
      "git",
      [
        "-c",
        "user.name=Benchmark",
        "-c",
        "user.email=bench@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-qm",
        "Snapshot " + revision,
      ],
      root,
    );
  let edit = task.edit;
  if (task.dependency) {
    const [dir, section] = task.dependency;
    const file = dir + "/Cargo.toml";
    const content = readFileSync(join(root, file), "utf8");
    const header = "[" + section + "]";
    const dep =
      'helper = { package="forgeos-developer", path="../forgeos-developer" }';
    if (!content.includes(header))
      appendFileSync(join(root, file), "\n" + header + "\n" + dep + "\n");
    else edit = [file, header, header + "\n" + dep];
  }
  if (edit) {
    const [file, before, after] = edit;
    const target = join(root, file);
    const original = readFileSync(target, "utf8");
    if (original.split(before).length !== 2)
      throw Error("Ambiguous mutation " + task.id);
    writeFileSync(target, original.replace(before, after));
    if (task.category === "diagnosis") {
      run("git", ["add", "-f", "."], root);
      run(
        "git",
        [
          "-c",
          "user.name=Benchmark",
          "-c",
          "user.email=bench@example.invalid",
          "-c",
          "commit.gpgsign=false",
          "commit",
          "-qm",
          "Fault fixture",
        ],
        root,
      );
    }
  }
}

export function feature(task, source) {
  if (typeof source !== "string" || source.length > 50000) return false;
  const dir = mkdtempSync(join(tmpdir(), "swarch-grade-"));
  try {
    const rust = run("rustc", ["--print", "sysroot"], dir).trim();
    writeFileSync(join(dir, "main.rs"), source);
    const execute = (args) =>
      spawnSync(
        "prlimit",
        ["--cpu=8", "--fsize=16777216", "--", "bwrap", ...sandbox, ...args],
        { timeout: 12000, maxBuffer: 65536, encoding: "utf8" },
      );
    const compile = execute([
      "--ro-bind",
      rust,
      "/rust",
      "--bind",
      dir,
      "/grade",
      "/rust/bin/rustc",
      "-Clinker=gcc",
      "--edition=2024",
      "/grade/main.rs",
      "-o",
      "/grade/test",
    ]);
    if (compile.error || compile.stderr.includes("bwrap:"))
      throw Error("Sandbox or compiler unavailable");
    if (compile.status !== 0) return false;
    const cases = [
      ["-1", "cm", "m", "-0.01 m"],
      ["31", "m", "cm", "3100 cm"],
      ["40", "cm", "m", "0.4 m"],
      ["2", "m", "m", "2 m"],
      ["5", "cm", "cm", "5 cm"],
      ["1", "ft", "m", null],
      ["x", task.from, task.to, null],
      ["9223372036854775808", task.from, task.to, null],
    ];
    for (const n of ["-9223372036854775808", "0", "13", "9223372036854775807"])
      cases.push([
        n,
        task.from,
        task.to,
        String(BigInt(n) * BigInt(task.factor)) + " " + task.to,
      ]);
    return cases.every(([n, a, b, expected]) => {
      const r = execute([
        "--ro-bind",
        join(dir, "test"),
        "/test",
        "/test",
        n,
        a,
        b,
      ]);
      return expected === null
        ? r.status === 2 && r.stdout === ""
        : r.status === 0 && r.stdout === expected + "\n";
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function context(root, prompt) {
  const res = spawnSync(
    process.execPath,
    [swarch, "brief", "--project", root, "--", prompt],
    { encoding: "utf8", timeout: 60000 },
  );
  if (res.status !== 0) throw Error("Architecture analysis failed");
  return res.stdout.trim();
}

export function trial(
  project,
  driver,
  { task, pair, key, arm },
  timeout = 180000,
) {
  const root = mkdtempSync(join(tmpdir(), "swarch-trial-"));
  const row = {
    key,
    pair,
    arm,
    task: task.id,
    status: "error",
    correct: false,
    tokens: null,
    commands: null,
    tools: [],
    revision,
  };
  const started = performance.now();
  try {
    fixture(root, project, task);
    const start = performance.now();
    row.setupMs = start - started;
    const explicitTools =
      process.env.SWARCH_EXPLICIT_TOOLS === "1" && arm === "assisted";
    row.autoContext = arm === "assisted" && !explicitTools;
    const extra = row.autoContext ? context(root, task.prompt) : null;
    row.analysisMs = performance.now() - start;
    const input = JSON.stringify({
      prompt: task.prompt,
      architecture: extra,
      ...(explicitTools ? { explicitTools } : {}),
    });
    row.inputBytes = Buffer.byteLength(input);
    // A trusted controller handles model authentication. All model-directed
    // commands run via the isolated reader, never in the controller itself.
    const result = spawnSync(driver, [], {
      cwd: root,
      input,
      timeout,
      maxBuffer: 1 << 20,
      encoding: "utf8",
      env: {
        ...process.env,
        SWARCH_READER: fileURLToPath(new URL("reader.mjs", import.meta.url)),
      },
    });
    row.ms = performance.now() - start;
    if (result.error?.code === "ETIMEDOUT") {
      row.status = "timeout";
      return row;
    }
    if (result.status !== 0) {
      row.status = "driver-error";
      return row;
    }
    const { answer, tokens, commands, tools = [] } = JSON.parse(result.stdout);
    if (
      !Array.isArray(tools) ||
      tools.length > commands ||
      (!explicitTools && tools.length)
    )
      throw Error("Invalid tool log");
    row.tools = tools;
    row.responseBytes = Buffer.byteLength(JSON.stringify(answer));
    for (const [k, v] of Object.entries({ tokens, commands })) {
      if (v != null && (!Number.isSafeInteger(v) || v < 0))
        throw Error("Invalid metric");
      row[k] = v ?? null;
    }
    const gradeStart = performance.now();
    row.correct =
      task.category === "feature"
        ? feature(task, answer?.source)
        : grade(task, answer);
    row.gradeMs = performance.now() - gradeStart;
    row.status = "ok";
  } catch {
    row.status = "error";
  } finally {
    row.totalMs = performance.now() - started;
    rmSync(root, { recursive: true, force: true });
  }
  return row;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [repo, driver, out, mode = "full", maintenance] = process.argv.slice(2);
  if (
    !out ||
    !["full", "smoke"].includes(mode) ||
    !maintenance?.trim() ||
    !Number.isFinite(Number(maintenance)) ||
    Number(maintenance) < 0
  )
    throw Error(
      "Usage: node benchmark/run.mjs PROJECT TRUSTED_DRIVER NEW_OUTPUT_DIR full|smoke MAINTENANCE_SECONDS",
    );
  run("git", ["cat-file", "-e", revision + "^{commit}"], repo);
  const runs = schedule(mode === "smoke");
  const config = {
    revision,
    mode,
    explicitTools: process.env.SWARCH_EXPLICIT_TOOLS === "1",
    maintenanceSeconds: Number(maintenance),
    driverHash: hash(readFileSync(driver)),
    providerHash: process.env.SWARCH_PROVIDER
      ? hash(readFileSync(process.env.SWARCH_PROVIDER))
      : null,
    toolRevision: run(
      "git",
      ["rev-parse", "HEAD"],
      fileURLToPath(new URL("..", import.meta.url)),
    ).trim(),
    started: new Date().toISOString(),
  };
  mkdirSync(out);
  writeFileSync(join(out, "config.json"), JSON.stringify(config, null, 2));
  const rows = [];
  for (const item of runs) {
    const row = trial(resolve(repo), resolve(driver), item);
    rows.push(row);
    appendFileSync(join(out, "runs.jsonl"), JSON.stringify(row) + "\n");
    console.log(item.key, row.status, row.correct);
  }
  const report = summarize(rows);
  report.costMs = Object.fromEntries(
    ["baseline", "assisted"].map((arm) => [
      arm,
      rows
        .filter((r) => r.arm === arm)
        .reduce(
          (s, r) => s + r.totalMs,
          arm === "assisted" ? 1000 * config.maintenanceSeconds : 0,
        ),
    ]),
  );
  report.byCategory = Object.fromEntries(
    [...new Set(runs.map((r) => r.task.category))].map((category) => [
      category,
      summarize(rows.filter((r) => r.task.startsWith(category + "-"))),
    ]),
  );
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  if (config.explicitTools) {
    const summary = {
      ...summarize(rows),
      missing: [],
      complete: mode === "full",
      use: usage(rows),
      categories: report.byCategory,
    };
    writeFileSync(
      join(out, "explicit.json"),
      JSON.stringify({ summary, rows }, null, 2),
    );
  }
  if (report.failed || report.unpaired) process.exitCode = 1;
}
