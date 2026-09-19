import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { relative, resolve, sep } from "node:path";
import { realpath } from "node:fs/promises";
import { diffModels, parseModel } from "../dist/src/index.js";

const exec = promisify(execFile);
const usage = "Usage: swarch diff --base REV --head REV [--project DIR] [--model FILE_OR_DIR]";

async function git(root, ...args) {
  const { stdout } = await exec("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

async function revision(root, ref) {
  if (ref.startsWith("-")) throw new Error(`Invalid revision: ${ref}`);
  return (await git(root, "rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`)).trim();
}

async function modelAt(root, sha, modelPath, ref) {
  const paths = (await git(root, "ls-tree", "-r", "-z", "--name-only", sha, "--",
    ...(modelPath ? [`:(literal)${modelPath}`] : []))).split("\0").filter(path => path.endsWith(".sg"));
  const files = await Promise.all(paths.map(async path => ({
    path, content: await git(root, "cat-file", "blob", `${sha}:${path}`),
  })));
  const parsed = parseModel(files);
  if (!parsed.ok) {
    const error = new Error(`Invalid model at ${ref} (${sha}).`);
    error.diagnostics = parsed.diagnostics.map(diagnostic => ({ ...diagnostic, revision: sha }));
    throw error;
  }
  return parsed.model;
}

export async function runDiff(args) {
  try {
    const flags = { project: ".", model: "architecture", base: "", head: "" };
    for (let i = 0; i < args.length; i += 2) {
      const name = args[i]?.replace(/^--/, "");
      if (!args[i]?.startsWith("--") || !Object.hasOwn(flags, name) || !args[i + 1]) throw new Error(usage);
      flags[name] = args[i + 1];
    }
    if (!flags.base || !flags.head) throw new Error(usage);
    const root = await realpath(resolve(flags.project));
    const gitRoot = await realpath((await git(root, "rev-parse", "--show-toplevel")).trim());
    if (root !== gitRoot) throw new Error("--project must be the Git repository root.");
    const model = resolve(root, flags.model);
    if (model !== root && !model.startsWith(root + sep)) throw new Error("Model path must be within the project root.");
    const modelPath = relative(root, model).split(sep).join("/");
    const [base, head] = await Promise.all([revision(root, flags.base), revision(root, flags.head)]);
    const [left, right] = await Promise.all([
      modelAt(root, base, modelPath, flags.base), modelAt(root, head, modelPath, flags.head),
    ]);
    console.log(JSON.stringify({ base, head, diff: diffModels(left, right) }, null, 2));
  } catch (error) {
    console.log(JSON.stringify({ error: "diff.input", message: error.message,
      diagnostics: error.diagnostics ?? [] }, null, 2));
    process.exitCode = 2;
  }
}
