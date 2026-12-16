import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import {
  readFileSync,
  readdirSync,
  writeFileSync,
  mkdirSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
function identifier(id) {
  if (typeof id !== "string" || !/^[a-z][a-z0-9-]{0,62}$/.test(id))
    throw Error("Invalid knowledge ID");
  return id;
}
function description(text) {
  if (
    typeof text !== "string" ||
    !text.trim() ||
    Buffer.byteLength(text) > 1024 ||
    /\p{Cc}/u.test(text)
  )
    throw Error("Expected a single-line description up to 1024 bytes");
  return text;
}
function validate(draft) {
  identifier(draft.id);
  for (const key of [
    "title",
    "author",
    "lesson",
    "interface",
    "example",
    "tests",
    "constraints",
    "applicable",
    "limits",
  ])
    description(draft[key]);
  if (
    !Array.isArray(draft.symbols) ||
    !draft.symbols.length ||
    !Array.isArray(draft.requirements)
  )
    throw Error("Expected symbols and requirements");
}
function repository(project) {
  if (!project.root) return project.repository;
  const url = execFileSync("git", ["remote", "get-url", "origin"], {
    cwd: project.root,
    encoding: "utf8",
  }).trim();
  if (
    !/^(?:https:\/\/github\.com\/|git@github\.com:)siirty\/forge-os(?:\.git)?$/.test(
      url,
    )
  )
    throw Error("Expected ForgeOS origin for project lessons");
  return "siirty/forge-os";
}
export function capture(project, draft) {
  validate(draft);
  if (project.report.dirty)
    throw Error("Capture requires a clean source revision");
  const symbols = draft.symbols.map((id) => {
    const n = project.graph.nodes.find((n) => n.id === id);
    if (!n) throw Error("Unknown symbol " + id);
    return { id, digest: n.digest, file: n.file };
  });
  const requirements = draft.requirements.map((id) => {
    const r = project.requirements.find((r) => r.id === id);
    if (!r) throw Error("Unknown requirement " + id);
    return { id, revision: r.revision, sha256: r.sha256 };
  });
  const data = {
    repository: repository(project),
    id: draft.id,
    revision: project.report.revision,
    created: new Date().toISOString(),
    symbols,
    requirements,
  };
  for (const k of [
    "title",
    "author",
    "lesson",
    "interface",
    "example",
    "tests",
    "constraints",
    "applicable",
    "limits",
  ])
    data[k] = draft[k];
  return { ...data, digest: digest(data) };
}
function check(record) {
  const { digest: hash, ...data } = record;
  validate(record);
  if (
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(data.revision) ||
    data.repository !== "siirty/forge-os" ||
    hash !== digest(data)
  )
    throw Error("Changed knowledge record " + record.id);
}
export function decision(record, status, reviewer, reason) {
  check(record);
  if (!["accepted", "rejected"].includes(status))
    throw Error("Invalid review decision");
  const signed = {
    digest: record.digest,
    status,
    reviewer: description(reviewer),
    reason: description(reason),
    at: new Date().toISOString(),
  };
  return { ...signed, checksum: digest(signed) };
}
export function inspect(project, record, review) {
  check(record);
  if (review) {
    const { checksum, ...fields } = review;
    if (checksum !== digest(fields) || review.digest !== record.digest)
      throw Error("Review does not match record");
    decision(record, review.status, review.reviewer, review.reason);
  }
  let related = repository(project) === record.repository;
  if (project.root && related) {
    try {
      execFileSync(
        "git",
        [
          "merge-base",
          "--is-ancestor",
          record.revision,
          project.report.revision,
        ],
        { cwd: project.root, stdio: "ignore" },
      );
    } catch {
      related = false;
    }
  }
  const stale =
    !related ||
    record.symbols.some(
      (s) =>
        !project.graph.nodes.some(
          (n) => n.id === s.id && n.digest === s.digest && n.file === s.file,
        ),
    ) ||
    record.requirements.some(
      (r) =>
        !project.requirements.some(
          (row) =>
            row.id === r.id &&
            row.revision === r.revision &&
            row.sha256 === r.sha256,
        ),
    );
  return {
    ...record,
    review,
    status: stale ? "stale" : (review?.status ?? "proposed"),
  };
}
export function knowledge(project, dir) {
  if (!dir) return [];
  return readdirSync(dir)
    .filter((p) => p.endsWith(".lesson.json"))
    .sort()
    .map((p) => {
      const record = read(join(dir, p));
      if (p !== identifier(record.id) + ".lesson.json")
        throw Error("Record filename mismatch");
      const path = join(dir, record.id + ".review.json");
      return inspect(
        project,
        record,
        existsSync(path) ? read(path) : undefined,
      );
    });
}
export function capability(r) {
  if (r.status !== "accepted")
    throw Error("Review and current source required");
  return {
    repository: r.repository,
    commit: r.revision,
    path: r.symbols[0].file,
    interface: r.interface,
    example: r.example,
    tests: r.tests,
    validation: { status: "untested" },
    constraints: r.constraints,
    applicable: r.applicable,
    limits: r.limits,
  };
}
export async function runKnowledge(args) {
  const {
    values: v,
    positionals: [cmd, arg, ...extra],
  } = parseArgs({
    args,
    allowPositionals: true,
    options: Object.fromEntries(
      ["project", "store", "reviewer", "reason", "decision", "digest"].map(
        (k) => [k, { type: "string" }],
      ),
    ),
  });
  if (!v.store || extra.length)
    throw Error("Supply --store DIR and one argument");
  const { loadProject } = await import("./context.mjs");
  const project = loadProject({ project: v.project });
  const save = (path, data) =>
    writeFileSync(path, JSON.stringify(data, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
  if (cmd === "propose") {
    const entry = capture(project, read(arg));
    mkdirSync(v.store, { recursive: true, mode: 0o700 });
    save(join(v.store, entry.id + ".lesson.json"), entry);
    console.log(entry.digest);
    return;
  }
  const rows = knowledge(project, v.store);
  if (cmd === "search") {
    console.log(
      JSON.stringify(
        rows.filter((r) =>
          JSON.stringify(r)
            .toLowerCase()
            .includes((arg ?? "").toLowerCase()),
        ),
      ),
    );
    return;
  }
  const entry = rows.find((r) => r.id === arg);
  if (!entry) throw Error("Unknown lesson");
  if (cmd === "export") console.log(JSON.stringify(capability(entry)));
  else if (cmd === "review") {
    if (entry.status !== "proposed" || v.digest !== entry.digest)
      throw Error("Expected exact digest of a current proposal");
    const original = read(join(v.store, entry.id + ".lesson.json"));
    if (original.digest !== v.digest) throw Error("Proposal changed");
    save(
      join(v.store, entry.id + ".review.json"),
      decision(original, v.decision, v.reviewer, v.reason),
    );
  } else throw Error("Expected propose, search, review or export");
}
