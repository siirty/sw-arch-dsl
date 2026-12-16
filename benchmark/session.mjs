// One independent tool-using agent per trial. Host orchestration supplies only
// the assigned index and the read/submit command. The reader isolates each query.
import { fixture, feature } from "./run.mjs";
import { schedule, revision, grade, summarize } from "./core.mjs";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  appendFileSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const [dir, id, cmd, ...args] = process.argv.slice(2);
const runs = schedule();
const json = (p) => JSON.parse(readFileSync(p, "utf8"));
const results = (i) => join(dir, i + ".json");
await main();
async function main() {
  if (id === "report") {
    const { countTokens } = await import("../scripts/context.mjs");
    const rows = [],
      missing = [];
    for (const [i, t] of runs.entries()) {
      if (!existsSync(results(i))) {
        missing.push(i);
        continue;
      }
      const row = json(results(i));
      if (
        row.key !== t.key ||
        row.pair !== t.pair ||
        row.arm !== t.arm ||
        row.task !== t.task.id ||
        row.revision !== revision
      )
        throw Error("Invalid trial");
      const file = join(dir, i + ".messages");
      const messages = existsSync(file)
        ? readFileSync(file, "utf8")
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line))
        : [];
      if (!messages.length && row.status === "ok")
        throw Error("Missing transcript");
      row.visibleTokens = messages.length
        ? messages.reduce((n, msg) => n + countTokens(msg), 0)
        : null;
      row.archQueries = messages.filter(
        (msg, index) => index % 2 === 1 && /^arch( |$)/.test(msg),
      ).length;
      delete row.setup;
      delete row.start;
      rows.push(row);
    }
    const summary = { ...summarize(rows), missing, complete: !missing.length };
    summary.categories = Object.fromEntries(
      [...new Set(runs.map((r) => r.task.category))].map((k) => [
        k,
        summarize(rows.filter((r) => r.task.startsWith(k + "-"))),
      ]),
    );
    console.log(JSON.stringify({ summary, rows }, null, 2));
    if (missing.length) process.exitCode = 2;
    return;
  }
  if (!/^\d+$/.test(id) || !runs[id]) throw Error("Invalid session");
  const { arm, pair, key, task } = runs[id];
  const root = resolve(dir, id),
    state = root + ".state",
    transcript = root + ".messages";
  const now = Date.now();
  if (existsSync(results(id))) throw Error("Trial closed");
  function log(s) {
    appendFileSync(transcript, JSON.stringify(s) + "\n", { mode: 0o600 });
  }
  function write(row) {
    writeFileSync(state, JSON.stringify(row), { mode: 0o600 });
  }
  function output(s) {
    log(s);
    console.log(s);
  }
  function finish(row, status, correct = false) {
    row.totalMs = Date.now() - row.setup;
    row.ms = row.start === null ? null : now - row.start;
    writeFileSync(results(id), JSON.stringify({ ...row, status, correct }), {
      flag: "wx",
      mode: 0o600,
    });
    rmSync(root, { recursive: true, force: true });
    console.log("Recorded");
  }
  if (!cmd) {
    mkdirSync(root, { mode: 0o700 });

    const row = {
      key,
      pair,
      arm,
      task: task.id,
      revision,
      setup: now,
      start: null,
      commands: 0,
      tokens: null,
    };
    try {
      fixture(root, resolve(process.env.SWARCH_SUBJECT), task);
    } catch (e) {
      console.error(e.message);
      process.exitCode = 1;
      return finish(row, "setup-error");
    }
    row.start = Date.now();
    write(row);
    const instructions =
      "Use this same command with extra arguments to read the project via rg, cat, ls, head, tail or git diff. The working directory is the repo root. Max 15 queries. Submit by adding answer followed by a single quoted JSON object with exactly the requested fields. For coding tasks use source instead of answer and pass the entire Rust file on stdin using a quoted heredoc. Finish with just Recorded.";
    output(
      task.prompt +
        " " +
        instructions +
        (arm === "assisted"
          ? " You also have arch as a query for the project architecture overview, or arch TEXT to filter approved requirements, packages and flows."
          : ""),
    );
  } else {
    const row = json(state);
    if (now - row.start > 180000 || cmd === "timeout") finish(row, "timeout");
    else if (cmd === "answer" || cmd === "source") {
      const raw = cmd === "answer" ? args.join(" ") : readFileSync(0, "utf8");
      log(raw);
      row.responseBytes = Buffer.byteLength(raw);
      let answer;
      try {
        answer = cmd === "answer" ? JSON.parse(raw) : { source: raw };
      } catch {
        finish(row, "invalid");
        return;
      }
      let correct;
      try {
        correct =
          task.category === "feature"
            ? feature(task, answer?.source)
            : grade(task, answer);
      } catch (e) {
        console.error(e.message);
        process.exitCode = 1;
        return finish(row, "grading-error");
      }
      finish(row, "ok", correct);
    } else {
      if (++row.commands > 15) {
        finish(row, "limit");
        return;
      }
      write(row);
      log([cmd, ...args].join(" "));
      try {
        if (cmd === "arch" && arm === "assisted") {
          const { loadProject } = await import("../scripts/context.mjs");
          const { assess } = await import("../scripts/verification.mjs");
          const d = assess(loadProject({ project: root }));
          const q = args.join(" ").toLowerCase();
          const lines = [
            ...d.checks.map((c) =>
              [
                c.id,
                c.status,
                ...c.path.map((e) => e.from + " → " + e.to),
              ].join(" "),
            ),
            ...d.inventory.map(
              (p) =>
                p.name +
                " " +
                p.manifest +
                " " +
                p.dependencies.map((e) => e.kind + " " + e.to).join(", "),
            ),
            ...d.scenarios.map((f) =>
              [
                f.title,
                f.requirements.join(","),
                f.test,
                ...new Set(
                  Object.values(f.paths)
                    .flat()
                    .map((s) => s.symbol),
                ),
              ].join(" "),
            ),
            ...d.catalog.map((r) =>
              [r.id, r.verification.split(" ")[0], r.statement].join(" "),
            ),
          ];
          output(
            lines
              .filter((l) => l.toLowerCase().includes(q))
              .join("\n")
              .slice(0, 10000),
          );
        } else {
          const r = spawnSync(
            process.execPath,
            [
              fileURLToPath(new URL("reader.mjs", import.meta.url)),
              cmd,
              ...args,
            ],
            { cwd: root, timeout: 6500, encoding: "utf8" },
          );
          if (r.error || r.signal || r.status === 125)
            throw Error(r.error?.message ?? r.signal ?? r.stderr);
          const diagnostic =
            r.status && !(cmd === "rg" && r.status === 1)
              ? "[exit " + r.status + "]\n"
              : "";
          output((diagnostic + r.stdout + r.stderr).slice(0, 10000));
        }
      } catch (e) {
        log("Query failed: " + e.message);
        console.error(e.message);
        process.exitCode = 1;
        finish(row, "query-error");
      }
    }
  }
}
