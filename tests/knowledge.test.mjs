import test from "node:test";
import assert from "node:assert/strict";
import {
  capture,
  inspect,
  capability,
  decision,
} from "../scripts/knowledge.mjs";
const project = {
  repository: "siirty/forge-os",
  graph: {
    nodes: [{ id: "start", digest: "a".repeat(64), file: "src/main.rs" }],
  },
  report: { dirty: false, revision: "b".repeat(40) },
  requirements: [{ id: "RUN-011", sha256: "c".repeat(64), revision: 1 }],
};
const draft = {
  id: "launch",
  title: "Replay",
  lesson: "Reuse the request ID",
  author: "test",
  symbols: ["start"],
  requirements: ["RUN-011"],
  example: "uuid",
  tests: "cargo test",
  limits: "local only",
  constraints: "Rust",
  applicable: "Retries",
  interface: "fn start()",
};
test("proposals need an explicit digest-bound review and expire on source drift", () => {
  const record = capture(project, draft);
  assert.equal(inspect(project, record).status, "proposed");
  assert.throws(() => capability(inspect(project, record)));
  const review = decision(record, "accepted", "owner", "checked the source");
  assert.throws(() =>
    inspect(project, record, { ...review, status: "rejected" }),
  );
  assert.equal(
    inspect({ ...project, repository: "fork/repo" }, record, review).status,
    "stale",
  );
  const current = inspect(project, record, review);
  assert.equal(current.status, "accepted");
  assert.equal(capability(current).validation.status, "untested");
  assert.throws(() =>
    inspect(project, { ...record, title: "changed" }, review),
  );
  assert.equal(
    inspect({ ...project, graph: { nodes: [] } }, record, review).status,
    "stale",
  );
  assert.equal(
    inspect({ ...project, requirements: [] }, record, review).status,
    "stale",
  );
  assert.throws(() => capture(project, { ...draft, id: "../lesson" }));
});
