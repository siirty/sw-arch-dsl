import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const cli = fileURLToPath(new URL("../scripts/swarch.mjs", import.meta.url));
export const toolNames = [
  "arch",
  "context",
  "constraints",
  "tests",
  "dependencies",
  "impact",
];
export function invoke(root, cmd, args, prompt) {
  const start = performance.now();
  const command = cmd === "arch" ? "brief" : cmd;
  const target = cmd === "arch" && !args.length ? prompt : args.join(" ");
  const valid =
    toolNames.includes(cmd) &&
    (cmd === "impact" ? !target : target.trim() && target.length <= 4096);
  const argv =
    cmd === "impact"
      ? ["--format", "markdown"]
      : cmd === "arch"
        ? [
            ...(args.length && /\brequirements?\b/i.test(prompt)
              ? ["--mode", "requirements"]
              : []),
            "--",
            target,
          ]
        : ["--budget", "500", "--", target];
  const r = valid
    ? spawnSync(process.execPath, [cli, command, "--project", root, ...argv], {
        encoding: "utf8",
        timeout: 15000,
        maxBuffer: 2 << 20,
      })
    : null;
  const ok = Boolean(
    r &&
    (r.status === 0 || (cmd === "impact" && r.status === 1)) &&
    r.stdout?.trim(),
  );
  const text = (
    ok ? r.stdout : r?.error?.message || r?.stderr || "Invalid tool arguments"
  )
    .trim()
    .slice(0, 10000);
  return {
    text,
    event: {
      command,
      taskDefault: cmd === "arch" && !args.length,
      exit: r?.status ?? null,
      ok,
      ms: Math.round(performance.now() - start),
      bytes: Buffer.byteLength(text),
    },
  };
}
