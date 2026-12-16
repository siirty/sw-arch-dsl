import { test } from "node:test";
import assert from "node:assert/strict";
import { bindings, applyBindings } from "../scripts/rust-index.mjs";
import { session, version } from "../scripts/service.mjs";
import { brief, route } from "../scripts/brief.mjs";
import { attachOwners, ownership } from "../examples/forgeos/owners.mjs";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

test("binding replay preserves fresh positions and rejects changed sites", () => {
  const source = {
    nodes: [{ id: "f", at: [1, 1], symbol: "crate/f" }],
    edges: [
      {
        from: "f",
        to: "f",
        symbol: "crate/f",
        kind: "calls",
        name: "f",
        resolution: "semantic",
      },
    ],
  };
  const save = bindings(source, "digest");
  const fresh = {
    nodes: [{ id: "f", at: [2, 1] }],
    edges: [{ from: "f", name: "f", kind: "calls" }],
  };
  assert.ok(applyBindings(fresh, save));
  assert.deepEqual(fresh.nodes[0].at, [2, 1]);
  assert.deepEqual(source.edges, fresh.edges);
  fresh.edges[0].name = "g";
  assert.equal(applyBindings(fresh, save), false);
});
test("ownership pins approved clauses and validates cargo names", () => {
  const manifest = "crates/forgeos-runtime/Cargo.toml";
  const report = {
    packages: [
      { manifest, name: "forgeos-runtime", targets: [{ path: "src/lib.rs" }] },
    ],
    components: [{ id: "runtime", manifest }],
    unmapped: [],
  };
  const req = { id: "RUN-001", sha256: ownership["RUN-001"][0] };
  assert.deepEqual(attachOwners(report, [req])[0].components, ["runtime"]);
  assert.equal(
    attachOwners(report, [{ ...req, sha256: "new" }])[0].ownership,
    "stale",
  );
  report.packages[0].name = "other";
  assert.deepEqual(attachOwners(report, [req])[0].components, []);
});
const fake = () => ({
  report: { revision: "abc", dirty: false },
  requirements: [
    {
      id: "RUN-001",
      statement: "Offline startup",
      verification: "AT-003",
      components: ["runtime"],
    },
  ],
});
test("automatic retrieval dispatches on intent and cites real requirement evidence", () => {
  assert.equal(route("show package dependencies"), "packages");
  assert.equal(route("explain replay"), "behavior");
  assert.match(
    brief(fake(), "requirements for offline startup"),
    /RUN-001 AT-003/,
  );
  assert.throws(() => brief(fake(), "  "));
});
test("session refuses changing snapshots, recovers and invalidates dirty inputs", () => {
  let n = 0,
    v = 0;
  const ask = session(
    {},
    () => {
      n++;
      return fake();
    },
    () => v,
  );
  const q = { mode: "brief", target: "requirement offline" };
  assert.equal(ask(q).reused, false);
  assert.equal(ask(q).reused, true);
  assert.equal(n, 1);
  v++;
  assert.equal(ask(q).reused, false);
  assert.equal(n, 2);
  assert.throws(() => ask({ ...q, depth: 100 }));
  assert.throws(() => session({}, fake, () => ++v)(q), /changed/);
  assert.equal(session({}, fake, () => v)(q).reused, false);
});
test("version distinguishes same length edits even on an already dirty tree", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "stamp-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: dir });
  git("init", "-q");
  git(
    "-c",
    "user.name=test",
    "-c",
    "user.email=t@example.org",
    "commit",
    "-qm",
    "init",
    "--allow-empty",
  );
  const file = join(dir, "a.rs");
  const initial = version(dir);
  writeFileSync(file, "aaa");
  const first = version(dir);
  assert.notEqual(first, initial);
  writeFileSync(file, "bbb");
  assert.notEqual(first, version(dir));
});

test("adoption excludes failed calls, automatic context and unrelated custom queries", async () => {
  const { usage } = await import("../benchmark/usage.mjs");
  const base = { arm: "assisted", task: "impact-1", autoContext: true };
  const rows = [
    base,
    {
      ...base,
      tools: [{ command: "brief", taskDefault: true, ok: false, ms: 20 }],
    },
    {
      ...base,
      tools: [{ command: "brief", taskDefault: false, ok: true, ms: 10 }],
    },
    {
      ...base,
      tools: [{ command: "brief", taskDefault: true, ok: true, ms: 15 }],
    },
    { ...base, task: "feature-1" },
  ];
  const u = usage(rows);
  assert.equal(u.adoption, 0.25);
  assert.equal(u.calls, 3);
  assert.equal(u.successful, 2);
  assert.equal(u.p95Ms, 20);
});
test("exact requirement IDs outrank overlapping language", () => {
  const p = fake();
  p.requirements = Array.from({ length: 10 }, (_, i) => ({
    ...p.requirements[0],
    id: "RUN-00" + i,
  }));
  assert.match(brief(p, "run-007"), /^RUN-007 /);
});
test("MCP only dispatches explicitly supported tools and separates errors", async () => {
  const { rpc } = await import("../scripts/service.mjs");
  const call = (method, params) =>
    rpc(
      { jsonrpc: "2.0", id: 2, method, params },
      session({}, fake, () => 1),
    );
  assert.equal(
    call("initialize", { protocolVersion: "2025-06-18" }).result
      .protocolVersion,
    "2025-06-18",
  );
  assert.equal(call("tools/list").result.tools[0].name, "swarch");
  assert.equal(call("tools/call", { name: "shell" }).error.code, -32602);
  const args = { mode: "brief", target: "RUN-001" };
  assert.match(
    call("tools/call", { name: "swarch", arguments: args }).result.content[0]
      .text,
    /AT-003/,
  );
  assert.equal(
    call("tools/call", {
      name: "swarch",
      arguments: { ...args, target: "RUN-404" },
    }).result.isError,
    true,
  );
  assert.equal(
    call("tools/call", {
      name: "swarch",
      arguments: { ...args, project: "outside" },
    }).error.code,
    -32602,
  );
});
test("package name and manifest selectors preserve policy and prioritize Cargo edges", async () => {
  const { query } = await import("../scripts/context.mjs");
  const p = fake();
  const manifest = "crates/forgeos-runtime/Cargo.toml";
  p.report.packages = [
    {
      manifest,
      name: "forgeos-runtime",
      dependencies: [{ kind: "normal", to: "b/Cargo.toml" }],
    },
    { manifest: "b/Cargo.toml", name: "b", dependencies: [] },
  ];
  p.report.components = [{ id: "runtime", manifest }];
  p.report.checks = [
    { from: "runtime", to: "developer", id: "policy", status: "clear" },
  ];
  p.graph = { nodes: [], edges: [], diagnostics: [] };
  for (const target of ["forgeos-runtime", manifest]) {
    const r = query(p, "dependencies", target);
    assert.equal(r.required.constraints[0].id, "policy");
    assert.equal(r.items[0].name, "b");
    assert.ok(
      query(p, "context", target).items.some((i) => i.kind === "package"),
    );
  }
});
