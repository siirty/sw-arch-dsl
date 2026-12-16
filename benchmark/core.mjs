import { isDeepStrictEqual } from "node:util";

export const revision =
  "efcae7d6227a360806e6492ec706ab1481e01318f0d90ba86c39bfe3004c86f1";
const tasks = [];
function add(category, prompt, expected, extra = {}) {
  tasks.push({
    id:
      category +
      "-" +
      (tasks.filter((t) => t.category === category).length + 1),
    category,
    prompt,
    expected,
    ...extra,
  });
}
const runtime = "crates/forgeos-runtime/src/";
const shell = "crates/forgeos-shell/src/";
const converter = "apps/unit-converter/src/main.rs";
const replay = "shell_form_replay_reopens_one_run_after_disconnect";
add(
  "architecture",
  "Which header carries the shell launch UUID and which runtime helper detects a duplicate? Return header and helper.",
  { header: "idempotency-key", helper: "already_submitted" },
);
add(
  "architecture",
  "Which Rust file and function reconcile pending runtime operations on startup? Return file and function.",
  { file: runtime + "operations.rs", function: "initialize" },
);
add(
  "architecture",
  "Which installed app is excluded from workspace membership? Give its manifest path as file.",
  { file: "apps/expense-tracker/Cargo.toml" },
);
add(
  "architecture",
  "Give the sorted names of all normal local dependencies of forgeos-runtime as dependencies.",
  { dependencies: ["forgeos-contracts", "forgeos-sandbox", "forgeos-trust"] },
);
for (const [topic, requirement, scenario] of [
  ["runtime startup with developer disabled", "RUN-001", "AT-003"],
  ["shell use of installed apps with developer disabled", "UI-002", "AT-003"],
  ["reconciling unfinished work on runtime restart", "RUN-006", "AT-006"],
  ["launch without provider credentials", "RUN-007", "AT-008"],
])
  add(
    "impact",
    "For a change to " +
      topic +
      ", give the most specific approved requirement and scenario IDs as requirement and scenario.",
    { requirement, scenario },
  );
for (const [file, before, after, problem, test] of [
  [
    runtime + "api.rs",
    '"key_conflict"',
    '"key_changed"',
    "Replay conflicts now report an incompatible error code.",
    replay,
  ],
  [
    shell + "main.rs",
    '"idempotency-key"',
    '"launch-id"',
    "Shell launches now fail the runtime request ID check.",
    replay,
  ],
  [
    runtime + "operations.rs",
    "Outcome::Unknown",
    "Outcome::Pending",
    "Interrupted operations remain pending across restart.",
    "isolated_fixture_respects_the_folder_grant_and_cleans_up_children",
  ],
  [
    converter,
    "value.abs() % 100",
    "value.abs() % 10",
    "Centimeter conversion loses the tenths digit.",
    "converter_runs_and_recovers_through_the_local_cli",
  ],
])
  add(
    "diagnosis",
    problem +
      " Find the changed file, give the original expression (including any literal quotes) as restore, and the integration test name as test (use the shell replay test for launch conflicts or header issues, the isolated fixture test for interrupted operations, and CLI recovery test for conversions).",
    { file, restore: before, test },
    { edit: [file, before, after] },
  );
for (const [from, to, factor] of [
  ["km", "m", 1000],
  ["m", "mm", 1000],
  ["km", "cm", 100000],
  ["cm", "mm", 10],
])
  add(
    "feature",
    "Extend unit-converter with " +
      from +
      " to " +
      to +
      " for all signed 64-bit inputs. Keep existing conversions and failure exit codes. Return full Rust main.rs in source.",
    null,
    { from, to, factor },
  );
for (const [dir, section, chain] of [
  [
    "crates/forgeos-runtime",
    "dependencies",
    ["forgeos-runtime", "forgeos-developer"],
  ],
  [
    "crates/forgeos-trust",
    "dependencies",
    ["forgeos-runtime", "forgeos-trust", "forgeos-developer"],
  ],
  ["crates/forgeos-trust", "dev-dependencies", []],
  ["crates/forgeos-sandbox", "build-dependencies", []],
])
  add(
    "review",
    "Does the edit create a normal local dependency path from runtime to developer? Return chain as an ordered array of package names or [] if none.",
    { chain },
    { dependency: [dir, section] },
  );

export function schedule(smoke = false) {
  const runs = [];
  for (let round = 0; round < (smoke ? 1 : 3); round++) {
    for (const [index, task] of tasks.entries()) {
      if (smoke && index % 4) continue;
      const pair = task.id + "/" + round;
      for (const arm of (index + round) % 2
        ? ["assisted", "baseline"]
        : ["baseline", "assisted"])
        runs.push({ task, arm, pair, key: pair + "/" + arm });
    }
  }
  return runs;
}

export function grade(task, answer) {
  return task.expected !== null && isDeepStrictEqual(task.expected, answer);
}

// Resample whole tasks to avoid treating repeated trials as independent tasks.
function savings(pairs, metric) {
  if (
    !pairs.length ||
    pairs.some(
      (p) =>
        !Number.isFinite(p.baseline[metric]) ||
        !Number.isFinite(p.assisted[metric]),
    )
  )
    return null;
  const byTask = Map.groupBy(pairs, (p) => p.baseline.task);
  const groups = [...byTask.values()];
  function ratio(rows) {
    const sum = (arm) => rows.reduce((n, r) => n + r[arm][metric], 0);
    const base = sum("baseline");
    return base ? 1 - sum("assisted") / base : null;
  }
  let seed = 81281;
  const pick = () =>
    groups[
      Math.floor(
        ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) *
          groups.length,
      )
    ];
  const sample =
    groups.length < 2
      ? []
      : Array.from({ length: 2000 }, () => ratio(groups.flatMap(pick)))
          .filter(Number.isFinite)
          .sort((a, b) => a - b);
  return {
    saving: ratio(pairs),
    ci95: sample.length
      ? [
          sample[Math.floor(sample.length * 0.025)],
          sample[Math.floor(sample.length * 0.975)],
        ]
      : null,
  };
}
export function summarize(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!["baseline", "assisted"].includes(row.arm)) throw Error("Invalid arm");
    const pair = groups.get(row.pair) ?? {};
    if (pair[row.arm]) throw Error("Duplicate trial");
    pair[row.arm] = row;
    groups.set(row.pair, pair);
  }
  const both = [...groups.values()].filter((p) => p.baseline && p.assisted);
  const completed = both.filter(
    (p) => p.baseline.status === "ok" && p.assisted.status === "ok",
  );
  const pairs = completed.filter(
    (p) => p.baseline.correct && p.assisted.correct,
  );
  const arms = {};
  for (const arm of ["baseline", "assisted"]) {
    const trials = rows.filter((r) => r.arm === arm);
    const correct = trials.filter((r) => r.status === "ok" && r.correct).length;
    arms[arm] = {
      attempted: trials.length,
      correct,
      accuracy: trials.length ? correct / trials.length : null,
      failures: trials.filter((r) => r.status !== "ok").length,
    };
  }
  return {
    arms,
    completed: completed.length,
    assistedOnly: completed.filter(
      (p) => p.assisted.correct && !p.baseline.correct,
    ).length,
    baselineOnly: completed.filter(
      (p) => p.baseline.correct && !p.assisted.correct,
    ).length,
    failed: rows.filter((r) => r.status !== "ok").length,
    unpaired: groups.size - both.length,
    pairs: pairs.length,
    ...Object.fromEntries(
      [
        "ms",
        "tokens",
        "visibleTokens",
        "commands",
        "responseBytes",
        "totalMs",
      ].map((k) => [k, savings(pairs, k)]),
    ),
  };
}
