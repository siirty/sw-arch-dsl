import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
// Input is an argv array, never a shell expression.
const [command, ...args] = process.argv.slice(2);
if (
  !["rg", "cat", "ls", "head", "tail", "git"].includes(command) ||
  (command === "git" && args.join(" ") !== "diff")
)
  throw Error("Unsupported read");
const rg =
  command === "rg"
    ? [
        "--ro-bind",
        process.env.PATH.split(":")
          .map((p) => p + "/rg")
          .find((p) => existsSync(p)),
        "/tools/rg",
      ]
    : [];
const r = spawnSync(
  "bwrap",
  [
    "--unshare-all",
    "--die-with-parent",
    "--new-session",
    "--clearenv",
    "--setenv",
    "PATH",
    "/tools:/usr/bin:/bin",
    ...rg,
    "--ro-bind",
    "/usr",
    "/usr",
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
    "--ro-bind",
    process.cwd(),
    "/project",
    "--chdir",
    "/project",
    command,
    ...args,
  ],
  { timeout: 5000, maxBuffer: 65536, stdio: ["ignore", "pipe", "pipe"] },
);
if (r.error?.code === "ENOBUFS") {
  process.stdout.write("[truncated output, narrow your query]\n");
  process.stdout.write(
    (r.stdout?.length ? r.stdout : r.stderr).subarray(0, 65536),
  );
} else if (r.error || r.signal || r.stderr?.toString().startsWith("bwrap:")) {
  console.error(
    "Reader failure",
    r.error?.code ?? r.signal ?? r.stderr.toString().slice(0, 512),
  );
  process.exitCode = 125;
} else {
  process.stdout.write(r.stdout ?? "");
  process.stderr.write(r.stderr ?? "");
  process.exitCode = r.status ?? 2;
}
