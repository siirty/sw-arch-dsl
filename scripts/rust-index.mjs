import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  rmSync,
  lstatSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, relative, dirname, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const tool = fileURLToPath(new URL("..", import.meta.url));
const sha = (x) => createHash("sha256").update(x).digest("hex");
const read = (p) => readFileSync(p, "utf8");
const command = (cwd, bin, args, input) =>
  execFileSync(bin, args, {
    cwd,
    input,
    encoding: "utf8",
    maxBuffer: 256 << 20,
    timeout: 240000,
    env: { ...process.env, CARGO_NET_OFFLINE: "true" },
  });
const git = (cwd, ...args) => command(cwd, "git", args);
const manifest = join(tool, "cargo-adapter/Cargo.toml");
function adapter(args, input) {
  return execFileSync(
    "cargo",
    ["run", "--quiet", "--locked", "--manifest-path", manifest, "--", ...args],
    {
      cwd: tool,
      encoding: "utf8",
      input,
      maxBuffer: 256 << 20,
      timeout: 240000,
    },
  )
    .trimEnd()
    .split("\n")
    .filter(Boolean)
    .map((s) => JSON.parse(s));
}
function save(path, value) {
  const temp = path + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
  renameSync(temp, path);
}

// Both native and SCIP positions are translated to one-based Unicode scalar columns.
function semanticPositions(files, docs) {
  const positions = new Map();
  const sources = new Map(files.map((f) => [f.path, f.content.split("\n")]));
  for (const [path, encoding, entries] of docs) {
    const lines = sources.get(path);
    if (!lines || ![1, 2, 3].includes(encoding)) continue;
    for (const [line, offset, def, symbol] of entries) {
      const text = lines[line];
      if (text === undefined) continue;
      let column = offset;
      if (encoding !== 3 && /[^\x00-\x7f]/.test(text)) {
        const prefix =
          encoding === 1
            ? Buffer.from(text).subarray(0, offset).toString()
            : text.slice(0, offset);
        column = Array.from(prefix).length;
      }
      const key = JSON.stringify([path, line + 1, column + 1, def]);
      if (!positions.has(key)) positions.set(key, new Set());
      positions.get(key).add(symbol);
    }
  }
  return (path, at, def) => {
    const ids = positions.get(JSON.stringify([path, ...at, def]));
    return ids?.size === 1 ? [...ids][0] : null;
  };
}

export function link(files, docs) {
  const lookup = semanticPositions(files, docs);
  const sites = new Map();
  for (const [path, , entries] of docs) {
    for (const [line, column, def, symbol] of entries) {
      if (!def) continue;
      if (!sites.has(symbol)) sites.set(symbol, new Set());
      sites.get(symbol).add(JSON.stringify([path, line, column]));
    }
  }
  const nodes = [],
    edges = [],
    definitions = new Map(),
    seen = new Map();
  for (const f of files) {
    const lines = f.content.split("\n");
    const starts = [0];
    const chars = Array.from(f.content);
    chars.forEach((c, i) => {
      if (c === "\n") starts.push(i + 1);
    });
    const pos = ([line, col]) => starts[line - 1] + col - 1;
    const local = [];
    for (const n of f.nodes) {
      const parent = local[n.parent];
      const base = (parent?.id ?? f.path) + "::" + n.kind + ":" + n.name;
      const count = (seen.get(base) ?? 0) + 1;
      seen.set(base, count);
      const id = count === 1 ? base : base + "#" + count;
      const symbol = lookup(f.path, n.at, 1);
      const body = chars.slice(pos(n.start), pos(n.end)).join("");
      const offset = pos(n.at) - pos(n.start);
      const fingerprint = sha(
        n.kind +
          ":" +
          (n.kind === "impl"
            ? body
            : Array.from(body).slice(0, offset).join("") +
              "_" +
              Array.from(body)
                .slice(offset + Array.from(n.name).length)
                .join("")),
      );
      const node = {
        ...n,
        id,
        file: f.path,
        parent: parent?.id ?? null,
        cfg: [...(parent?.cfg ?? []), ...n.cfg],
        symbol,
        fingerprint,
        digest: sha(body),
        signature: lines[n.at[0] - 1]?.trim().slice(0, 240),
      };
      nodes.push(node);
      local.push(node);
      if (symbol) {
        if (!definitions.has(symbol)) definitions.set(symbol, []);
        definitions.get(symbol).push(node);
      }
    }
    for (const e of f.edges)
      edges.push({
        ...e,
        from: local[e.from].id,
        file: f.path,
        symbol: e.name === "<indirect>" ? null : lookup(f.path, e.at, 0),
      });
  }
  for (const edge of edges) {
    const targets = definitions.get(edge.symbol);
    const target =
      targets?.length === 1 && sites.get(edge.symbol)?.size === 1
        ? targets[0]
        : null;
    edge.to = target?.id ?? null;
    edge.resolution = !edge.symbol
      ? "unresolved"
      : !targets
        ? "external-or-unindexed"
        : !target
          ? "ambiguous"
          : "semantic";
    if (
      edge.kind === "calls" &&
      target &&
      !["function", "method"].includes(target.kind)
    ) {
      edge.kind = ["struct", "variant"].includes(target.kind)
        ? "constructs"
        : "references";
    }
  }
  return { nodes, edges };
}

export function compareSymbols(before, after) {
  const left = new Map(before.map((n) => [n.id, n])),
    right = new Map(after.map((n) => [n.id, n]));
  const removed = before.filter((n) => !right.has(n.id)),
    added = after.filter((n) => !left.has(n.id));
  const modified = after.filter(
    (n) => left.has(n.id) && n.digest !== left.get(n.id).digest,
  );
  const old = Map.groupBy(before, (n) => n.fingerprint),
    next = Map.groupBy(after, (n) => n.fingerprint);
  const moves = [];
  for (const n of removed) {
    const matches = next.get(n.fingerprint);
    if (
      n.fingerprint &&
      old.get(n.fingerprint).length === 1 &&
      matches?.length === 1 &&
      !left.has(matches[0].id)
    )
      moves.push({
        from: n.id,
        to: matches[0].id,
        basis: "unique-normalized-body",
      });
  }
  const movedFrom = new Set(moves.map((m) => m.from)),
    movedTo = new Set(moves.map((m) => m.to));
  return {
    added: added.filter((n) => !movedTo.has(n.id)).map((n) => n.id),
    removed: removed.filter((n) => !movedFrom.has(n.id)).map((n) => n.id),
    modified: modified.map((n) => n.id),
    moves,
  };
}

function inputs(root) {
  const names = git(
    root,
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
  ).split("\0");
  return [...new Set(names)]
    .sort()
    .filter(
      (p) =>
        /\.rs$|(^|\/)(Cargo\.(toml|lock)|rust-toolchain(\.toml)?|\.cargo\/config(\.toml)?)$/.test(
          p,
        ) && existsSync(join(root, p)),
    )
    .map((path) => {
      const full = join(root, path);
      if (!lstatSync(full).isFile() || realpathSync(full) !== full)
        throw Error("Expected regular project file " + path);
      const content = read(full);
      return { path, content, hash: sha(content) };
    });
}

function semanticIndex(root, cache, standalone) {
  const result = [];
  for (const directory of [".", ...standalone]) {
    const file = join(cache, randomUUID() + ".scip");
    try {
      command(root, "rust-analyzer", [
        "scip",
        directory,
        "--num-threads",
        "2",
        "--output",
        file,
      ]);
      for (const [path, encoding, entries] of adapter(["--scip", file])) {
        result.push([
          relative(root, resolve(root, directory, path)),
          encoding,
          entries,
        ]);
      }
    } finally {
      rmSync(file, { force: true });
    }
  }
  return result;
}
export function bindings(graph, digest) {
  return {
    digest,
    nodes: graph.nodes.map((n) => [n.id, n.symbol]),
    edges: graph.edges.map((e) => [
      e.from,
      e.name,
      e.kind,
      e.symbol,
      e.to,
      e.resolution,
    ]),
  };
}
export function applyBindings(graph, saved) {
  if (
    saved.nodes.length !== graph.nodes.length ||
    saved.edges.length !== graph.edges.length ||
    graph.nodes.some((n, i) => n.id !== saved.nodes[i][0]) ||
    graph.edges.some(
      (e, i) =>
        e.from !== saved.edges[i][0] ||
        e.name !== saved.edges[i][1] ||
        (e.kind !== saved.edges[i][2] &&
          !(
            e.kind === "calls" &&
            ["constructs", "references"].includes(saved.edges[i][2])
          )),
    )
  )
    return false;
  graph.nodes.forEach((n, i) => (n.symbol = saved.nodes[i][1]));
  graph.edges.forEach((e, i) => {
    [, , e.kind, e.symbol, e.to, e.resolution] = saved.edges[i];
  });
  return true;
}
export function discoverRust(
  project,
  {
    semantic = false,
    incremental = false,
    trusted = false,
    refresh = false,
    cacheDir,
    standalone = [],
  } = {},
) {
  const root = realpathSync(project);
  if (git(root, "rev-parse", "--show-prefix").trim())
    throw Error("Use repository root");
  if (incremental && !semantic)
    throw Error("--incremental requires --semantic");
  if (semantic && !trusted)
    throw Error(
      "Semantic indexing runs project build scripts. Use --trusted-project only on a trusted disposable checkout.",
    );
  standalone = standalone.map((dir) => {
    const full = realpathSync(resolve(root, dir));
    if (
      isAbsolute(dir) ||
      !full.startsWith(root + "/") ||
      !existsSync(join(full, "Cargo.toml"))
    )
      throw Error("Expected project subdirectory");
    return relative(root, full);
  });
  const cache = resolve(
    cacheDir ?? join(tmpdir(), "swarch-" + process.getuid() + "-" + sha(root)),
  );
  let ancestor = cache;
  while (!existsSync(ancestor)) ancestor = dirname(ancestor);
  if (realpathSync(ancestor) !== ancestor)
    throw Error("Cache path must not use symlinks");
  if (cache === root || cache.startsWith(root + "/"))
    throw Error("Cache must be outside project");
  mkdirSync(cache, { recursive: true, mode: 0o700 });
  const stat = lstatSync(cache);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077)
    throw Error("Use a private cache directory");
  const all = inputs(root);
  const snapshot = (rows) =>
    sha(JSON.stringify([standalone, rows.map((r) => [r.path, r.hash])]));
  const digest = snapshot(all);
  const files = all.filter((f) => f.path.endsWith(".rs"));
  if (!files.length) throw Error("No Rust sources");
  const version = sha(
    read(join(tool, "cargo-adapter/src/syntax.rs")) +
      read(join(tool, "cargo-adapter/Cargo.lock")),
  );
  const key = (f) => join(cache, version + "-" + f.hash + ".json");
  const missing = files.filter((f) => !existsSync(key(f)));
  if (missing.length) {
    const results = adapter(
      ["--syntax"],
      JSON.stringify(missing.map((f) => f.content)),
    );
    if (results.length !== missing.length)
      throw Error("Incomplete syntax results");
    missing.forEach((f, i) => save(key(f), results[i]));
  }
  const diagnostics = [];
  const parsed = files
    .map((f) => ({ ...f, ...JSON.parse(read(key(f))) }))
    .filter((f) => {
      if (!f.error) return true;
      diagnostics.push({ file: f.path, error: f.error, at: f.at });
      return false;
    });
  const configuration = semantic
    ? {
        analyzer: command(root, "rust-analyzer", ["--version"]).trim(),
        compiler: command(root, "rustc", ["-vV"]).trim(),
        target: process.env.CARGO_BUILD_TARGET ?? "host",
        flags: sha(
          JSON.stringify([
            process.env.RUSTFLAGS,
            process.env.CARGO_ENCODED_RUSTFLAGS,
          ]),
        ),
      }
    : null;
  // Cache resolutions by stable syntax order rather than stale source spans.
  // Non-source inputs, build scripts and parse failures always use exact bytes.
  const shapes = new Map(
    parsed
      .filter((f) => f.shape && !f.path.endsWith("build.rs"))
      .map((f) => [f.path, sha(f.shape)]),
  );
  // include_bytes! and include_str! observe source bytes, even comments.
  let opaqueInclude = false;
  const included = new Map();
  if (semantic)
    for (const f of files) {
      for (const match of f.content.matchAll(
        /\binclude_(?:bytes|str)\s*!\s*[({[]\s*(?:"([^"\\]+)")?/g,
      )) {
        const path = match[1] && resolve(root, dirname(f.path), match[1]);
        if (path && path.startsWith(root + "/") && !existsSync(path)) {
          included.set(relative(root, path), null);
          continue;
        }
        if (
          !path ||
          !path.startsWith(root + "/") ||
          !existsSync(path) ||
          realpathSync(path) !== path ||
          !lstatSync(path).isFile()
        ) {
          opaqueInclude = true;
          continue;
        }
        included.set(relative(root, path), sha(readFileSync(path)));
        shapes.delete(relative(root, path));
      }
    }
  const dynamic =
    opaqueInclude ||
    all.some(
      (f) =>
        /(^|\/)build\.rs$/.test(f.path) ||
        (f.path.endsWith("Cargo.toml") &&
          /\b(?:build|proc-macro)["']?\s*=/.test(f.content)),
    );
  const signature =
    semantic && incremental && !dynamic
      ? snapshot(
          all.map((f) => ({
            path: f.path,
            hash: shapes.has(f.path) ? "shape:" + shapes.get(f.path) : f.hash,
          })),
        )
      : digest;
  const indexFile = join(
    cache,
    sha(
      JSON.stringify([
        root,
        signature,
        [...included],
        configuration,
        version,
        "bindings-v1",
      ]),
    ) + ".bindings.json",
  );
  function changed() {
    return (
      snapshot(inputs(root)) !== digest ||
      [...included].some(([name, hash]) => {
        const full = join(root, name);
        return hash === null
          ? existsSync(full)
          : realpathSync(full) !== full || sha(readFileSync(full)) !== hash;
      })
    );
  }
  let graph = link(parsed, []);
  let semanticReuse = "none";
  if (semantic) {
    const saved =
      !refresh && !opaqueInclude && existsSync(indexFile)
        ? JSON.parse(read(indexFile))
        : null;
    if (saved && applyBindings(graph, saved)) {
      semanticReuse = saved.digest === digest ? "exact" : "shape";
    } else {
      const docs = semanticIndex(root, cache, standalone);
      if (!docs.length) throw Error("No semantic data");
      graph = link(parsed, docs);
      if (changed()) throw Error("Project changed during analysis");
      save(indexFile, bindings(graph, digest));
    }
    if (changed()) throw Error("Project changed during analysis");
  }
  const matched = new Set(
    graph.nodes.filter((n) => n.symbol).map((n) => n.file),
  );
  const coverage = {
    matchedFiles: matched.size,
    withoutDefinitions: files
      .map((f) => f.path)
      .filter((path) => !matched.has(path)),
    definitions: graph.nodes.filter((n) => n.symbol).length,
    relations: Object.fromEntries(
      [...Map.groupBy(graph.edges, (e) => e.resolution)].map(([key, rows]) => [
        key,
        rows.length,
      ]),
    ),
  };
  if (semantic) {
    for (const dir of [".", ...standalone]) {
      const belongs = (path) =>
        dir === "."
          ? !standalone.some((d) => path.startsWith(d + "/"))
          : path.startsWith(dir + "/");
      if (![...matched].some(belongs))
        diagnostics.push({
          file: dir,
          error: "No matched semantic definitions",
        });
    }
  }
  return {
    coverage,
    schemaVersion: 1,
    revision: git(root, "rev-parse", "HEAD").trim(),
    digest,
    files: files.length,
    reused: files.length - missing.length,
    semantic: matched.size > 0,
    semanticReuse,
    configuration,
    diagnostics,
    ...graph,
  };
}

export function runRust(args) {
  const { values: v } = parseArgs({
    args,
    options: {
      project: { type: "string", default: "." },
      semantic: { type: "boolean" },
      incremental: { type: "boolean" },
      "trusted-project": { type: "boolean" },
      refresh: { type: "boolean" },
      cache: { type: "string" },
      standalone: { type: "string", multiple: true },
      output: { type: "string" },
      before: { type: "string" },
    },
  });
  const graph = discoverRust(v.project, {
    semantic: v.semantic,
    incremental: v.incremental,
    trusted: v["trusted-project"],
    refresh: v.refresh,
    cacheDir: v.cache,
    standalone: v.standalone,
  });
  if (v.before)
    graph.diff = compareSymbols(JSON.parse(read(v.before)).nodes, graph.nodes);
  if (v.output) writeFileSync(v.output, JSON.stringify(graph), { flag: "wx" });
  else console.log(JSON.stringify(graph));
  if (graph.diagnostics.length) process.exitCode = 2;
}
