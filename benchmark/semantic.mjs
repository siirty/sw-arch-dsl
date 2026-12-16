// Disposable real rust-analyzer exercise. No edits to the subject checkout.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { discoverRust } from "../scripts/rust-index.mjs";
const dir = mkdtempSync(join(tmpdir(), "swarch-guard-"));
try {
  const project = join(dir, "subject");
  mkdirSync(join(project, "src"), { recursive: true });
  writeFileSync(
    join(project, "Cargo.toml"),
    '[package]\nname="links"\nversion="0.1.0"\nedition="2021"\n',
  );
  const file = join(project, "src/lib.rs");
  const source =
    'pub fn emit(_: &str) {}\npub fn other(_: &str) {}\npub fn run(){ emit("a"); }\n';
  writeFileSync(file, source);
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: project });
  run("git", "init", "-q");
  run("cargo", "generate-lockfile", "--offline");
  run("git", "add", ".");
  run(
    "git",
    "-c",
    "user.name=test",
    "-c",
    "user.email=t@example.org",
    "commit",
    "-qm",
    "fixture",
  );
  function analyze(refresh = false) {
    const t = performance.now();
    const graph = discoverRust(project, {
      semantic: true,
      trusted: true,
      cacheDir: join(dir, "cache"),
      incremental: true,
      refresh,
    });
    assert.equal(graph.diagnostics.length, 0);
    const edge = graph.edges.find((e) => e.kind === "calls");
    assert.ok(edge?.to);
    const ms = performance.now() - t;
    console.log(graph.semanticReuse, edge.to, Math.round(ms));
    return { graph, ms, edge };
  }
  const first = analyze();
  assert.match(first.edge.to, /function:emit$/);
  const edited = "// prefix\n" + source.replace('"a"', '"updated"');
  writeFileSync(file, edited);
  const reuse = analyze();
  assert.ok(reuse.ms < 5000);
  assert.equal(reuse.graph.semanticReuse, "shape");
  const clean = analyze(true);
  for (const key of ["nodes", "edges", "digest", "coverage"])
    assert.deepEqual(reuse.graph[key], clean.graph[key]);
  writeFileSync(file, edited.replace('emit("updated")', 'other("updated")'));
  const retarget = analyze();
  assert.equal(retarget.graph.semanticReuse, "none");
  assert.match(retarget.edge.to, /function:other$/);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
