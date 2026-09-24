import { execFile } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import ts from "typescript";
import { checkConformance, discoverTypeScript, parseModel } from "../dist/src/index.js";

const exec = promisify(execFile);

async function git(root, ...args) {
  return (await exec("git", args, { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 })).stdout;
}

async function revision(root, ref) {
  if (!ref || ref.startsWith("-")) throw new Error(`Invalid revision: ${ref}`);
  return (await git(root, "rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`)).trim();
}

function inside(root, path) {
  const absolute = resolve(root, path);
  if (!absolute.startsWith(root + sep)) throw new Error("Source path is outside the project root.");
  return absolute;
}

async function blob(root, sha, path) {
  try { return await git(root, "show", `${sha}:${path}`); }
  catch (error) {
    // Only an absent path is an ordinary added/removed source file.
    const paths = (await git(root, "ls-tree", "--name-only", sha, "--", `:(literal)${path}`)).trim();
    if (!paths) return null;
    throw error;
  }
}

/** Historical mappings can name a directory; find the declaration in its tracked TypeScript files. */
async function previousDeclaration(root, sha, entity) {
  if (!entity?.source) return null;
  const path = entity.source.path;
  const paths = (await git(root, "ls-tree", "-r", "-z", "--name-only", sha, "--", `:(literal)${path}`))
    .split("\0").filter(item => /\.(?:[cm]?ts|tsx)$/.test(item));
  const matches = [];
  for (const candidate of paths) {
    const text = await blob(root, sha, candidate);
    if (text === null) continue;
    const range = findDeclaration(text, candidate, entity.source.symbol, entity.kind);
    if (range) matches.push({ path: candidate, text, range });
  }
  if (matches.length > 1) throw new Error(`Base mapping for @${entity.id} resolves to multiple declarations.`);
  return matches[0] ?? null;
}

async function modelAt(root, sha, modelPath) {
  const paths = (await git(root, "ls-tree", "-r", "-z", "--name-only", sha, "--", `:(literal)${modelPath}`))
    .split("\0").filter(path => path.endsWith(".sg"));
  const result = parseModel(await Promise.all(paths.map(async path => ({ path, content: await blob(root, sha, path) }))));
  if (!result.ok) throw new Error(`Model at ${sha} is invalid: ${result.diagnostics[0]?.message ?? "no model files"}`);
  return result.model;
}

/** Locate the same lexical declaration in a historical TypeScript blob. */
export function findDeclaration(content, path, segments, kind) {
  const file = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true);
  let found;
  function walk(node, names) {
    let name;
    let nodeKind;
    let callable;
    if (ts.isClassDeclaration(node)) { name = node.name?.text ?? "default"; nodeKind = "class"; }
    else if (ts.isInterfaceDeclaration(node)) { name = node.name?.text; nodeKind = "interface"; }
    else if (ts.isFunctionDeclaration(node)) { name = node.name?.text ?? "default"; nodeKind = "function"; }
    else if (ts.isMethodDeclaration(node) || ts.isMethodSignature(node)) {
      name = ts.isIdentifier(node.name) ? node.name.text : undefined; nodeKind = "method";
    }
    else if (ts.isEnumDeclaration(node)) { name = node.name.text; nodeKind = "enum"; }
    else if (ts.isTypeAliasDeclaration(node)) { name = node.name.text; nodeKind = "type"; }
    else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) &&
      node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
      name = node.name.text;
      nodeKind = "function";
      callable = node.initializer;
    }
    else if (ts.isPropertyDeclaration(node) && ts.isIdentifier(node.name) &&
      node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
      name = node.name.text;
      nodeKind = "function";
      callable = node.initializer;
    }
    const current = name ? [...names, name] : names;
    if (nodeKind === kind && current.length === segments.length && current.every((part, i) => part === segments[i])) {
      // Prefer the implementation to overload declarations, like discovery v0.
      // Callable-variable collisions keep the FIRST match, mirroring discovery's
      // records guard for a shared identity.
      const candidate = callable ?? node;
      if (!found || (candidate.body && !found.body)) found = candidate;
    }
    if (ts.isSourceFile(node) || ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) ||
        ts.isVariableStatement(node) || ts.isVariableDeclarationList(node) || ts.isBlock(node) ||
        (found !== node && (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) ||
          ts.isArrowFunction(node) || ts.isFunctionExpression(node))))
      ts.forEachChild(node, child => walk(child, current));
  }
  walk(file, []);
  if (!found) return null;
  const start = file.getLineAndCharacterOfPosition(found.getStart(file));
  const end = file.getLineAndCharacterOfPosition(found.getEnd());
  return { start: { line: start.line + 1, column: start.character + 1 },
    end: { line: end.line + 1, column: end.character + 1 } };
}

function linesOf(text, span) {
  if (!span) return [];
  const lines = text.split("\n");
  const last = span.end.column === 1 && span.end.line > span.start.line ? span.end.line - 1 : span.end.line;
  return lines.slice(span.start.line - 1, last).map((content, index) => ({
    number: span.start.line + index, content,
  }));
}

async function changedLines(before, after, baseSpan, headSpan) {
  if (!baseSpan) return linesOf(after, headSpan).map(line => ({ type: "added", headLine: line.number, content: line.content }));
  if (before === null) return linesOf(after, headSpan).map(line => ({ type: "added", headLine: line.number, content: line.content }));
  if (after === null) return linesOf(before, baseSpan).map(line => ({ type: "removed", baseLine: line.number, content: line.content }));
  const directory = await mkdtemp(join(tmpdir(), "swarch-source-"));
  try {
    const left = join(directory, "base.ts"), right = join(directory, "head.ts");
    await Promise.all([writeFile(left, before), writeFile(right, after)]);
    let patch;
    try { patch = await git(directory, "diff", "--no-index", "--no-ext-diff", "--unified=0", "--", left, right); }
    catch (error) {
      if (error.code !== 1) throw error;
      patch = error.stdout;
    }
    const changes = [];
    let baseLine = 0, headLine = 0, inHunk = false;
    for (const line of patch.split("\n")) {
      const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (hunk) { baseLine = Number(hunk[1]); headLine = Number(hunk[2]); inHunk = true; continue; }
      if (!inHunk || line.startsWith("\\")) continue;
      if (line.startsWith("-")) {
        if (linesOfRange(baseSpan, baseLine)) changes.push({ type: "removed", baseLine, content: line.slice(1) });
        baseLine++;
      } else if (line.startsWith("+")) {
        if (linesOfRange(headSpan, headLine)) changes.push({ type: "added", headLine, content: line.slice(1) });
        headLine++;
      } else if (line.startsWith(" ")) { baseLine++; headLine++; }
      else inHunk = false;
    }
    return changes;
  } finally { await rm(directory, { recursive: true, force: true }); }
}

function linesOfRange(span, line) {
  return span && line >= span.start.line && line <= (span.end.column === 1 ? span.end.line - 1 : span.end.line);
}

export async function createSourceResolver(root, model, { tsconfig = "tsconfig.json", modelPath = "architecture", base, head } = {}) {
  root = await realpath(root);
  if (Boolean(base) !== Boolean(head)) throw new Error("Review mode requires both --base and --head.");
  let review;
  if (base) {
    const repository = await realpath((await git(root, "rev-parse", "--show-toplevel")).trim());
    if (repository !== root) throw new Error("Review mode requires --project to be the Git root.");
    const [baseSha, headSha, current, dirty] = await Promise.all([
      revision(root, base), revision(root, head), git(root, "rev-parse", "HEAD"), git(root, "status", "--porcelain", "--untracked-files=all"),
    ]);
    if (current.trim() !== headSha || dirty.trim()) throw new Error("Review mode requires a clean checkout at --head; source ranges must match the selected revision.");
    const previous = await modelAt(root, baseSha, modelPath);
    review = { base: baseSha, head: headSha, previous };
  }
  const discovered = discoverTypeScript(root, tsconfig);
  // checkConformance returns the assurance level as a sibling of the summary;
  // the review payload mirrors the CLI's shape with a merged `assurance.level`.
  const conformance = discovered.ok
    ? (() => {
      const result = checkConformance(model, discovered.graph);
      return { ...result, assurance: { ...result.assurance, level: result.assuranceLevel } };
    })()
    : { ok: false, checks: [], diagnostics: discovered.diagnostics, discoveryFailed: true,
      assurance: undefined };
  const checks = conformance.checks;
  const fileText = new Map();
  if (discovered.ok && !review) {
    await Promise.all([...new Set(discovered.graph.symbols.map(item => item.path))].map(async path => {
      const actual = await realpath(inside(root, path));
      if (!actual.startsWith(root + sep)) throw new Error(`Source path escapes project root: ${path}`);
      fileText.set(path, await readFile(actual, "utf8"));
    }));
  }
  const bySubject = new Map();
  for (const check of checks) {
    if (!bySubject.has(check.subject)) bySubject.set(check.subject, []);
    bySubject.get(check.subject).push(check);
  }
  const cache = new Map();
  async function source(id) {
    const entity = model.entities.find(item => item.id === id);
    if (!entity) return { error: { code: "source.unknown", message: `Unknown model node @${id}.` } };
    if (!entity.source) return { error: { code: "source.unmapped", message: `Node @${id} has no source mapping.` } };
    if (!discovered.ok) return { error: { code: "source.discovery", message: discovered.diagnostics[0]?.message ?? "TypeScript discovery failed." } };
    const findings = bySubject.get(id) ?? [];
    const failed = findings.find(check => check.status === "fail" &&
      (check.code === "conformance.mapping_missing" || check.code === "conformance.mapping_ambiguous" || check.code === "conformance.kind"));
    if (failed) return { error: { code: failed.code, message: failed.message, modelLocation: failed.modelLocation } };
    const location = findings.find(check => check.code === "conformance.mapping" && check.status === "pass")?.sourceLocation;
    const found = location && discovered.graph.symbols.find(item =>
      item.kind === entity.kind && item.location.file === location.file && item.location.start.offset === location.start.offset);
    if (!found) return { error: { code: "source.ambiguous", message: `@${id} does not resolve to one source symbol.` } };
    const path = found.path;
    const text = review ? await blob(root, review.head, path) : fileText.get(path);
    if (text === null) return { error: { code: "source.missing", message: `${path} is missing at the selected revision.` } };
    const range = found.location;
    const output = { id, path, kind: found.kind, range, lines: linesOf(text, range) };
    if (review) {
      const oldEntity = review.previous.entities.find(item => item.id === id);
      const previous = await previousDeclaration(root, review.base, oldEntity);
      const oldPath = previous?.path ?? oldEntity?.source?.path ?? path;
      const oldRange = previous?.range ?? null;
      const changes = await changedLines(previous?.text ?? null, text, oldRange, range);
      output.review = { base: review.base, head: review.head, basePath: oldPath, baseRange: oldRange,
        status: !oldRange ? "added" : oldPath !== path ? "moved" : changes.length ? "changed" : "unchanged", changes };
    }
    return output;
  }
  return { review, conformance, async get(id) {
    if (!cache.has(id)) cache.set(id, source(id).catch(error => ({ error: { code: "source.input", message: error.message } })));
    return cache.get(id);
  } };
}
