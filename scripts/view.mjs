import { createServer } from "node:http";
import { readFile, readdir, stat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseModel, formatDiagnostic, diffModels } from "../dist/src/index.js";
import { createSourceResolver } from "./source.mjs";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export async function serveViewer(args) {
  const flags = { project: ".", model: "architecture", port: "0", tsconfig: "tsconfig.json", base: "", head: "" };
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]?.replace(/^--/, "");
    if (!args[i]?.startsWith("--") || !Object.hasOwn(flags, key) || !args[i + 1])
      throw new Error("Usage: swarch view [--project DIR] [--model FILE_OR_DIR] [--tsconfig FILE] [--base REV --head REV] [--port 0..65535]");
    flags[key] = args[i + 1];
  }
  const port = Number(flags.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid port.");
  const root = resolve(flags.project);
  const modelPath = resolve(root, flags.model);
  if (modelPath !== root && !modelPath.startsWith(root + sep)) throw new Error("Model path must be within the project root.");
  const paths = [];
  async function collect(path) {
    const info = await stat(path);
    if (info.isDirectory()) {
      for (const entry of (await readdir(path)).sort()) await collect(join(path, entry));
    } else if (path.endsWith(".sg")) paths.push(path);
  }
  await collect(modelPath);
  if (!paths.length) throw new Error(`No .sg files found at ${flags.model}.`);
  const files = await Promise.all(paths.map(async path => ({
    path: relative(root, path).split(sep).join("/"), content: await readFile(path, "utf8"),
  })));
  const result = parseModel(files);
  if (!result.ok) throw new Error(result.diagnostics.map(formatDiagnostic).join("\n"));
  const model = JSON.stringify(result.model);
  const source = await createSourceResolver(root, result.model, {
    tsconfig: flags.tsconfig, modelPath: relative(root, modelPath).split(sep).join("/"),
    base: flags.base, head: flags.head,
  });
  const review = source.review && JSON.stringify({
    base: source.review.base, head: source.review.head,
    baseModel: source.review.previous,
    diff: diffModels(source.review.previous, result.model),
    conformance: source.conformance,
  });
  const resources = new Map([
    ["/", ["viewer/index.html", "text/html; charset=utf-8"]],
    ["/app.mjs", ["viewer/app.mjs", "text/javascript; charset=utf-8"]],
    ["/layout.mjs", ["viewer/layout.mjs", "text/javascript; charset=utf-8"]],
    ["/style.css", ["viewer/style.css", "text/css; charset=utf-8"]],
    ["/projection.js", ["dist/src/view-projection.js", "text/javascript; charset=utf-8"]],
    ["/flow-projection.js", ["dist/src/flow-projection.js", "text/javascript; charset=utf-8"]],
    ["/review-projection.js", ["dist/src/review-projection.js", "text/javascript; charset=utf-8"]],
  ]);
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    if (pathname === "/model.json") {
      response.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      response.end(model); return;
    }
    if (pathname === "/review.json") {
      if (!review) { response.writeHead(404); response.end("Not in review mode"); return; }
      response.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
      response.end(review); return;
    }
    if (pathname === "/source") {
      const id = new URL(request.url ?? "/", "http://localhost").searchParams.get("id") ?? "";
      const result = await source.get(id);
      response.writeHead(result.error ? 422 : 200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
      response.end(JSON.stringify(result)); return;
    }
    const resource = resources.get(pathname);
    if (!resource) { response.writeHead(404); response.end("Not found"); return; }
    try {
      response.writeHead(200, { "content-type": resource[1], "x-content-type-options": "nosniff" });
      response.end(await readFile(join(packageRoot, resource[0])));
    } catch { response.writeHead(500); response.end("Viewer assets missing. Run npm run build."); }
  });
  await new Promise((ok, fail) => { server.once("error", fail); server.listen(port, "127.0.0.1", ok); });
  console.log(`Architecture viewer: http://127.0.0.1:${server.address().port}/`);
  return server;
}
