# Task mandate: sw-arch-dsl open-issue delivery

Verbatim rules from the user (2026-09-21):

> Then implement them in that order. Use a feature branch as base and create PRs into it for each issue. Review ich MR and fix your findings before merging it.

Interpretation: one feature branch (`feature/arch-discovery-v1`) is the base for
this delivery. Every issue lands as its own work branch + PR **into the feature
branch** (never main). Each PR is self-reviewed with fresh eyes before merge;
findings are fixed as follow-up commits on the PR branch, then the PR merges.
The feature branch itself is NOT merged into main until the user reviews it.

## Backlog and execution order

1. #29 Follow TypeScript project references and reject vacuous discovery ✅ (PR #39)
2. #31 Report conformance assurance and fail indeterminate checks by policy ✅ (PR #41)
3. #30 Discover named function expressions and nested React handlers ✅ (PR #43 + follow-up #45)
4. #34 Mark implementation-only changes on mapped architecture nodes (PR #48 — open, CI blocked, see below)
5. #49 Pluggable implementation-discovery adapter boundary (carved out of #37, 2026-09-22, user-approved reorder)
6. #50 Rust implementation-discovery adapter (bike-training-core + bridge crate)
7. #32 Represent framework-mediated state changes without false call edges
8. #51 Dart/Flutter implementation-discovery adapter (melos workspace; needs #32's seams)
9. #35 Add model search, filters, and zoom-to-fit for large reviews
10. #36 Model structured boundary types and data transformations
11. #37 PostgreSQL architecture discovery (refocused: adapter only; boundary moved to #49; serves travel-planner#152)
12. #33 Attach test and runtime evidence to contract obligations

Reorder rationale (2026-09-22, user-approved): the DSL is being adopted by the bike-training
app (Flutter/Dart + Rust, two repos). That needs the adapter boundary (#49) before any
non-TypeScript adapter; Rust (#50) serves both bike repos; #32 must precede the Dart adapter
(#51) so framework/frb seams are not modeled as false call edges. #37 is refocused to the
PostgreSQL adapter only and stays where it serves the travel planner.

#29 must land before #31 (policy reads its counts). #30 must land before #34
(implementation-change projection needs nested callables discovered).

## Working mode

- Local toolchain: Node v20.20.2 (repo requires >=22; CI pins node-version '22'
  and runs `npm ci`, `npm run check`, `npm test`, plus the ci-check fixture).
- The local `npm test` currently passes 57/57 on main (d57a164) and is the
  local gate. CI on the runner is the real gate for every merge.
- No open PRs existed at start; main was clean at d57a164.
- Each work branch: `issue/<n>-<slug>` off the feature branch. Explicit file
  adds only (`git add <paths>`). Conventional commits. PR body links the issue
  (`Closes #N` is NOT used — these PRs target the feature branch, so use
  `Refs #N` in the body; the feature-branch merge to main later closes them).
- Review per PR: fresh-eyes pass over the full diff (correctness, determinism,
  coverage claims, doc consistency), fix findings on the branch, re-run the
  gate, then merge with `gh pr merge --merge --delete-branch` (merge commits,
  never squash — this is a stacked chain; squash would orphan downstream
  branches).
- After each merge: sync feature branch locally, append to STATUS LOG below,
  commit as a docs PR into the feature branch (batching allowed for small
  slices).

## STATUS LOG

- PR #48 (issue #34) OPEN as of 2026-09-22. CI is BLOCKED: GitHub reports "The job
  was not started because recent account payments have failed or your spending limit
  needs to be increased" — jobs never start (billing failure, not test failure).
  Local gate is green: npm run check + npm test 89/89 on issue/34-impl-changes at
  d317b8e. Work resumed in the same session on #49; PR #48 merges when CI is
  restored OR the user authorizes a local-green merge (precedent: Sep 22 recorded
  on PRs #39/#41/#43).
- Implementation-change work (issue/34-impl-changes, d317b8e) resumed from an
  uncommitted WIP with 2 failing tests. Fixes landed on-branch: per-symbol span
  comparison (body-only edits no longer mark same-file siblings changed), explicit
  "ambiguous" classification (overloads no longer collapse to unresolved),
  reordering so unresolved beats moved, moved-with-unchanged-body semantics,
  affected-flows projection test fixed to valid DSL (flow at model root,
  "step @id Target"). 89/89 green.

- PR #45 (follow-up to #43) MERGED at 5492886. RACE FOUND during base
  verification: GitHub merged PR #43 while its review-fix commit 6e8477a was
  still being pushed, so the fix never reached the feature branch (merge
  recorded only 2bf00da; branch tip 6e8477a was NOT an ancestor). Found by
  verifying merge-base ancestry AFTER merge, not by trusting the merged
  state. Carried 6e8477a via cherry-pick PR #45. LESSON: after every
  `gh pr merge`, verify `git merge-base --is-ancestor origin/<pr-branch>
  origin/<base>`; if the tip is not an ancestor, cherry-pick the missing
  commits into a follow-up PR. Also deleted the stale PR branch.
- PR #43 (issue #30) MERGED into feature/arch-discovery-v1 at 7141fa4 after
  review-fix commit 6e8477a. Reviewer initially FAILED (3 verified findings):
  duplicate edges for method-parented nested callables (isRootCallable only
  excluded function parents); silent identity collision for same-named
  function expressions (second record dropped); findDeclaration missing the
  Class/property form. All fixed + 3 regression tests; 79/79 local green.
  Lesson: when a helper returns a derived name, carry the declaring name
  separately for collision checks; a "root only" scan filter must consider
  every kind that walks bodies at top level (methods included).
- PR #41 (issue #31) MERGED into feature/arch-discovery-v1 at c46c4fd after
  review-fix commit f9f7f89. Reviewer PASSED it (verified gate safety, no
  masking of indeterminate coverage by unmodeled findings, deterministic
  ladder, unchanged default behavior). 5 non-blocking suggestions applied.
  New: AssuranceSummary + assuranceLevel on checkConformance;
  --require-coverage none|discovery|verified; JSON schemaVersion 2 with
  assurance; text mode never prints bare "passed" for partial evidence;
  review mode shows the assurance line first. Tests 72/72.
- PR #39 (issue #29) MERGED into feature/arch-discovery-v1 at a206c18 after
  review-fix commit 8ceb7e4. Reviewer initially FAILED the PR (4 findings,
  all verified empirically): merged-program took leaf config's compiler
  options (strict flip both ways); paths merged without baseUrl broke real
  composite workspaces; empty_configuration never fired for solution-style
  files:[] on TS 5.9; directory-style references aborted discovery. All fixed
  structurally: per-configuration programs (own options/checker) merged into
  one graph; directory references resolve to <dir>/tsconfig.json; empty
  classification by effective input count; out-of-root referenced configs
  contribute nothing. Tests 65/65 local green. Lesson: per-config programs,
  never merged option sets; directory-style refs must be normalized; verify
  reviewer findings with a live repro before accepting OR rejecting them.
- 2026-09-21: CI billing outage confirmed at account level (all runs fail in
  ~3s, zero steps; annotation: "recent account payments have failed or your
  spending limit needs to be increased"). User authorized a standing override:
  merge on local `npm test` green, note "CI billing down" in each PR body and
  here. The local gate is `npm test` (build + node --test, 57/57 at start).
  Runner CI becomes the gate again as soon as runs execute.