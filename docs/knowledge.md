# Engineering lessons

Use a private, version-controlled store outside the subject repository. This is a local review workflow. A digest binds content but does not authenticate the reviewer. Protect write access and check reviewer identity in the store's Git history. Do not copy secrets, unreviewed content or unrelated user data into lessons.

```sh
node scripts/swarch.mjs knowledge propose examples/forgeos/replay-lesson.json --project ../forge-os --store ../lessons
node scripts/swarch.mjs knowledge search reconnect --project ../forge-os --store ../lessons
```

Search before proposing another capability. A proposal captures the clean revision, symbol fingerprints and referenced catalog revisions. Read the record, implementation, limits and tests before separately recording a decision. A reviewer supplies the exact digest, reason and identity.

```sh
node scripts/swarch.mjs knowledge review launch-replay --project ../forge-os --store ../lessons --digest "$DIGEST" --decision accepted --reviewer "$REVIEWER" --reason "$REASON"
node scripts/swarch.mjs context RUN-011 --project ../forge-os --store ../lessons
node scripts/swarch.mjs knowledge export launch-replay --project ../forge-os --store ../lessons
```

Decisions are create-only. Use rejected to reject. A replacement needs a new ID and review. Source or catalog drift marks the record stale. Changes outside the pinned symbols may also require review. Only accepted current entries contribute to agent context and workspace exports. Lessons never modify approved requirements.

Export writes a ForgeOS capability descriptor with untested status. It does not publish to the memory service, disclose to a provider, mark a learner competent or grant any access. Use the owner-managed catalog lookup and registration workflow documented in ForgeOS specifications/knowledge.md. Keep its explicit authorization and provenance checks.

Use the canonical siirty/forge-os GitHub origin. Fetch the pinned commits before reuse. An unrelated history or missing commit is treated as stale. The proposal and review checksums detect accidental changes. They are not cryptographic signatures.
