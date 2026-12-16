// Named paths are authored expectations. Their steps may reference the same
// implementation symbol several times, for example before and after an await.
function step(target, state, label, data, kind = "call") {
  const [file, name] = target.split(".");
  const [pkg, module] = file.includes("/")
    ? file.split("/")
    : ["runtime", file];
  return {
    state,
    label,
    data,
    kind,
    symbol:
      "crates/forgeos-" + pkg + "/src/" + module + ".rs::function:" + name,
  };
}
const submit = step(
  "shell/main.run",
  "Submitted",
  "Send UUID as idempotency-key",
  "Args → Launch",
  "http",
);
const receive = step(
  "api.start",
  "Received",
  "Validate UUID and serialize launch",
  "Launch → JSON",
);
const lookup = step(
  "api.already_submitted",
  "Checking",
  "Compare app and serialized request",
  "UUID → operation",
  "read",
);
const intake = [submit, receive, lookup];
const match = step(
  "api.start",
  "Accepted",
  "Return the original ID without spawning",
  "Accepted",
  "response",
);
const conflict = step(
  "api.already_submitted",
  "Conflict",
  "Reject a changed app or arguments",
  "409 key_conflict",
  "error",
);
const ready = [
  ...intake,
  step(
    "registry.verify",
    "Verified",
    "Verify immutable artifact",
    "Registration → Installed",
    "await",
  ),
  lookup,
];
const install = step(
  "shell/main.install",
  "Requested",
  "Submit reviewed approval",
  "Approval → Install",
  "http",
);
const check = step(
  "access.check",
  "Checked",
  "Check the current reviewed grant",
  "Install → AccessReview",
);
const prepare = step(
  "packages.prepare",
  "Staged",
  "Validate and stage candidate",
  "Install → Candidate",
  "await",
);
const activate = step(
  "api.activate",
  "Locked",
  "Enter per-app lifecycle and check again",
  "Candidate",
);
const commit = step(
  "packages.activate",
  "Installed",
  "Persist selection and approval",
  "Registration",
  "write",
);
const access = step(
  "access.review",
  "Reviewed",
  "Compare previous and proposed access",
  "AccessReview",
);
const reviewed = step(
  "packages.checked_report",
  "Validated",
  "Bind target, package and permissions to report",
  "ValidationReport",
);
const restart = step(
  "main.main",
  "Restarting",
  "Open the runtime database",
  "SQLite",
);
const recover = step(
  "operations.initialize",
  "Unknown",
  "Reconcile interrupted pending operations",
  "Pending → Unknown",
  "write",
);
export const flows = [
  {
    id: "replay",
    title: "Converter launch and replay",
    requirements: ["RUN-011"],
    test: "shell_form_replay_reopens_one_run_after_disconnect",
    paths: {
      fresh: [
        ...ready,
        step(
          "operations.submit",
          "Pending",
          "Record the new operation",
          "UUID + launch",
          "write",
        ),
        step(
          "supervisor.run",
          "Running",
          "Run an independent process",
          "Installed + arguments",
          "spawn",
        ),
        step(
          "api.record_completion",
          "Collecting",
          "Await completion in the background",
          "JoinHandle → Outcome",
          "await",
        ),
        step(
          "operations.complete",
          "Completed",
          "Store the outcome",
          "Outcome",
          "write",
        ),
      ],
      retry: [
        ...intake,
        match,
        step(
          "shell/main.run",
          "Reopened",
          "Redirect to the existing operation",
          "303 Location",
          "response",
        ),
      ],
      conflict: [...intake, conflict],
      concurrent: [...ready, match],
    },
  },
  {
    id: "install",
    title: "Reviewed package installation",
    requirements: ["VAL-003", "SEC-008", "APP-006"],
    test: "approved_http_updates_keep_data_and_restore_requires_the_installation_key",
    paths: {
      cli: [install, check, prepare, activate, check, commit],
      http: [
        install,
        check,
        prepare,
        activate,
        check,
        step(
          "data.fork",
          "Forked",
          "Create a pending data generation",
          "Generation",
          "write",
        ),
        step(
          "api.activate",
          "Ready",
          "Probe the candidate before selection",
          "HTTP readiness",
          "await",
        ),
        commit,
      ],
      invalid: [
        install,
        check,
        step(
          "api.install",
          "Rejected",
          "Reject unsuccessful validation",
          "422 invalid_package",
          "error",
        ),
      ],
    },
  },
  {
    id: "recovery",
    title: "Recover interrupted work",
    requirements: ["RUN-006"],
    test: "isolated_fixture_respects_the_folder_grant_and_cleans_up_children",
    paths: {
      interrupted: [
        restart,
        recover,
        step(
          "operations.result",
          "Reported",
          "Return unknown outcome",
          "Outcome",
          "read",
        ),
      ],
      completed: [
        restart,
        step(
          "operations.initialize",
          "Preserved",
          "Leave completed operations intact",
          "Outcome",
        ),
        step(
          "operations.result",
          "Reported",
          "Read the previous result",
          "Outcome",
          "read",
        ),
      ],
    },
  },
  {
    id: "permissions",
    title: "Shared folder review",
    requirements: ["SEC-003", "SEC-007"],
    test: "isolated_fixture_respects_the_folder_grant_and_cleans_up_children",
    paths: {
      approved: [
        reviewed,
        access,
        check,
        step(
          "packages.activate",
          "Recorded",
          "Persist authorized installation",
          "Grant",
          "write",
        ),
        step(
          "trust/lib.approved",
          "Authorized",
          "Check the active signed approval",
          "Grant",
          "read",
        ),
        step(
          "supervisor.run",
          "Mounted",
          "Bind the granted shared directory",
          "/shared",
          "spawn",
        ),
      ],
      stale: [
        reviewed,
        access,
        step(
          "access.check",
          "Rejected",
          "Review digest changed",
          "Review required",
          "error",
        ),
      ],
      mismatch: [
        step(
          "packages.checked_report",
          "Rejected",
          "Package or permissions differ from validation",
          "Invalid grant",
          "error",
        ),
      ],
    },
  },
];
