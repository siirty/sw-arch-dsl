import ts from "typescript";
import type { SourceRange } from "./ir.js";

/** Observed TypeScript declarations, independent of authored model IDs and contracts. */
export const IMPLEMENTATION_GRAPH_VERSION = "0" as const;
export type SymbolKind = "module" | "class" | "interface" | "function" | "method" | "enum" | "type";
export interface ImplementationLocation extends SourceRange { readonly file: string }
export interface Parameter {
  readonly name: string;
  readonly type: string;
  readonly optional: boolean;
  readonly rest: boolean;
}
export interface Signature {
  readonly parameters: readonly Parameter[];
  readonly returns: string;
  readonly typeParameters: readonly string[];
}
export interface ImplementationSymbol {
  /** Repository-relative path plus lexical symbol segments; independent of offsets and types. */
  readonly id: string;
  readonly kind: SymbolKind;
  readonly name: string;
  readonly path: string;
  readonly symbols: readonly string[];
  readonly location: ImplementationLocation;
  /** True when reachable through an ES module export (including a barrel export). */
  readonly exported: boolean;
  readonly signatures: readonly Signature[];
}
export type StructuralKind = "contains" | "extends" | "implements" | "calls";
export interface ImplementationEdge {
  readonly kind: StructuralKind;
  readonly from: string;
  readonly to: string;
  /** The call or heritage clause, when relevant. */
  readonly location?: ImplementationLocation;
}
export interface ImplementationImport {
  readonly from: string;
  readonly specifier: string;
  /** Internal source module ID if the specifier resolves to a discovered file. */
  readonly to?: string;
  readonly location: ImplementationLocation;
}
export interface ImplementationGraph {
  readonly schemaVersion: typeof IMPLEMENTATION_GRAPH_VERSION;
  readonly symbols: readonly ImplementationSymbol[];
  readonly edges: readonly ImplementationEdge[];
  readonly imports: readonly ImplementationImport[];
  /** Calls in nested callbacks whose lexical owner is known, but whose execution is not. */
  readonly uncertainCalls?: readonly ImplementationEdge[];
}
export interface DiscoveryDiagnostic {
  readonly code: string;
  readonly message: string;
  readonly location?: ImplementationLocation;
}
export type DiscoveryResult =
  | { readonly ok: true; readonly graph: ImplementationGraph; readonly diagnostics: readonly DiscoveryDiagnostic[] }
  | { readonly ok: false; readonly diagnostics: readonly DiscoveryDiagnostic[] };

function pathInRoot(root: string, path: string): string | undefined {
  const absolute = ts.sys.resolvePath(path).replaceAll("\\", "/");
  return absolute.startsWith(root + "/") ? absolute.slice(root.length + 1) : undefined;
}

function span(node: ts.Node, file: ts.SourceFile, root: string): ImplementationLocation {
  const start = node.getStart(file), end = node.getEnd();
  const point = (offset: number) => {
    const p = file.getLineAndCharacterOfPosition(offset);
    return { line: p.line + 1, column: p.character + 1, offset };
  };
  return { file: pathInRoot(root, file.fileName)!, start: point(start), end: point(end) };
}

function key(path: string, segments: readonly string[]): string {
  return `ts:${encodeURIComponent(path)}#${segments.map(encodeURIComponent).join("/")}`;
}

function declarationName(node: ts.Node): string | undefined {
  if (!("name" in node) || !node.name || !ts.isIdentifier(node.name as ts.Node)) return undefined;
  return (node.name as ts.Identifier).text;
}

function kindOf(node: ts.Node): SymbolKind | undefined {
  if (ts.isClassDeclaration(node)) return "class";
  if (ts.isInterfaceDeclaration(node)) return "interface";
  if (ts.isFunctionDeclaration(node)) return "function";
  if (ts.isMethodDeclaration(node) || ts.isMethodSignature(node)) return "method";
  if (ts.isEnumDeclaration(node)) return "enum";
  if (ts.isTypeAliasDeclaration(node)) return "type";
  return undefined;
}

function isAnonymousDefault(node: ts.Node): boolean {
  return (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) &&
    !!ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword);
}

function canonicalSymbol(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol {
  return symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

/** Analyze one tsconfig project. Discovery reads code but never evaluates it. */
export function discoverTypeScript(projectRoot: string, tsconfig = "tsconfig.json"): DiscoveryResult {
  const root = ts.sys.resolvePath(projectRoot).replaceAll("\\", "/").replace(/\/$/, "");
  const configPath = ts.sys.resolvePath(root + "/" + tsconfig).replaceAll("\\", "/");
  const diagnostics: DiscoveryDiagnostic[] = [];
  if (!pathInRoot(root, configPath)) {
    return { ok: false, diagnostics: [{ code: "discovery.config_path", message: "tsconfig must be inside the project root." }] };
  }
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error) {
    return { ok: false, diagnostics: [{ code: "discovery.config", message: ts.flattenDiagnosticMessageText(config.error.messageText, "\n") }] };
  }
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, configPath.slice(0, configPath.lastIndexOf("/")), undefined, configPath);
  if (parsed.errors.length) {
    return { ok: false, diagnostics: parsed.errors.map(d => ({
      code: "discovery.config",
      message: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
    })) };
  }
  const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options });
  const checker = program.getTypeChecker();
  const sourceFiles = program.getSourceFiles().filter(file =>
    !file.isDeclarationFile && pathInRoot(root, file.fileName) !== undefined,
  ).sort((a, b) => a.fileName.localeCompare(b.fileName, "en"));
  // A broken project must not produce a graph that appears authoritative.
  const errors = ts.getPreEmitDiagnostics(program).filter(d => d.category === ts.DiagnosticCategory.Error);
  if (errors.length) {
    return { ok: false, diagnostics: errors.map(d => ({
      code: "discovery.typescript",
      message: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
      ...(d.file && d.start !== undefined
        ? { location: spanAt(d.file, d.start, d.length ?? 0, root) } : {}),
    })) };
  }

  const records = new Map<string, { value: ImplementationSymbol; tsSymbol?: ts.Symbol }>();
  const bySymbol = new Map<ts.Symbol, string>();
  const nodes = new Map<ts.Node, string>();
  const edges: ImplementationEdge[] = [];
  const imports: ImplementationImport[] = [];
  const uncertainCalls: ImplementationEdge[] = [];
  const moduleId = (file: ts.SourceFile) => key(pathInRoot(root, file.fileName)!, []);
  for (const file of sourceFiles) {
    const path = pathInRoot(root, file.fileName)!;
    records.set(moduleId(file), {
      value: { id: moduleId(file), kind: "module", name: path, path, symbols: [],
        location: span(file, file, root), exported: false, signatures: [] },
    });
  }
  function signatures(node: ts.Node, symbol: ts.Symbol | undefined): Signature[] {
    if (!symbol || !(ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isMethodSignature(node))) return [];
    const type = checker.getTypeOfSymbolAtLocation(symbol, node);
    return checker.getSignaturesOfType(type, ts.SignatureKind.Call).map(signature => ({
      parameters: signature.getParameters().map(param => {
        const declaration = param.valueDeclaration ?? param.declarations?.[0];
        return {
          name: param.getName(),
          type: checker.typeToString(checker.getTypeOfSymbolAtLocation(param, declaration ?? node)),
          optional: !!(param.flags & ts.SymbolFlags.Optional) ||
            !!(declaration && ts.isParameter(declaration) && declaration.questionToken),
          rest: !!(declaration && ts.isParameter(declaration) && declaration.dotDotDotToken),
        };
      }),
      returns: checker.typeToString(signature.getReturnType()),
      typeParameters: signature.typeParameters?.map(tp => tp.symbol.name) ?? [],
    }));
  }
  function discover(node: ts.Node, file: ts.SourceFile, parent: string, segments: string[]): void {
    const kind = kindOf(node);
    const name = kind && (declarationName(node) ?? (isAnonymousDefault(node) ? "default" : undefined));
    let owner = parent;
    let children = segments;
    if (kind && name) {
      const path = pathInRoot(root, file.fileName)!;
      children = [...segments, name];
      const id = key(path, children);
      const nameNode = (node as ts.NamedDeclaration).name;
      const module = checker.getSymbolAtLocation(file);
      const symbol = nameNode ? checker.getSymbolAtLocation(nameNode)
        : module && checker.getExportsOfModule(module).find(exp =>
          exp.name === "default" && exp.declarations?.includes(node as ts.Declaration));
      // Overload declarations share one identity. Prefer the implementation span.
      if (!records.has(id)) {
        records.set(id, { value: {
          id, kind, name, path, symbols: children, location: span(node, file, root),
          exported: false, signatures: signatures(node, symbol),
        }, ...(symbol ? { tsSymbol: symbol } : {}) });
        edges.push({ kind: "contains", from: parent, to: id });
      } else if (symbol && (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.body) {
        const existing = records.get(id)!;
        records.set(id, { ...existing, value: { ...existing.value, location: span(node, file, root) } });
      }
      if (symbol) bySymbol.set(symbol, id);
      nodes.set(node, id);
      owner = id;
      if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) {
        for (const clause of node.heritageClauses ?? []) for (const type of clause.types) {
          pendingHeritage.push({ from: id, kind: clause.token === ts.SyntaxKind.ImplementsKeyword ? "implements" : "extends",
            type, file });
        }
      }
    }
    // Only symbol-owning containers can pass down a changed lexical context.
    // Function bodies are scanned for calls separately; local declarations are outside v0.
    if (ts.isSourceFile(node) || ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) {
      ts.forEachChild(node, child => discover(child, file, owner, children));
    }
  }
  const pendingHeritage: { from: string; kind: "extends" | "implements"; type: ts.ExpressionWithTypeArguments; file: ts.SourceFile }[] = [];
  for (const file of sourceFiles) discover(file, file, moduleId(file), []);
  for (const file of sourceFiles) {
    const module = checker.getSymbolAtLocation(file);
    if (!module) continue;
    for (const exp of checker.getExportsOfModule(module)) {
      const id = bySymbol.get(canonicalSymbol(checker, exp));
      if (id) {
        const record = records.get(id)!;
        records.set(id, { ...record, value: { ...record.value, exported: true } });
      }
    }
  }
  // Members of exported classes/interfaces form part of the observable API unless private/protected.
  for (const record of records.values()) {
    if (record.value.kind !== "method") continue;
    const parent = key(record.value.path, record.value.symbols.slice(0, -1));
    if (!records.get(parent)?.value.exported) continue;
    const declaration = record.tsSymbol?.valueDeclaration ?? record.tsSymbol?.declarations?.[0];
    if (declaration && ts.canHaveModifiers(declaration)) {
      const modifiers = ts.getModifiers(declaration) ?? [];
      if (modifiers.some(m => m.kind === ts.SyntaxKind.PrivateKeyword || m.kind === ts.SyntaxKind.ProtectedKeyword)) continue;
    }
    record.value = { ...record.value, exported: true };
  }
  function target(node: ts.Node): string | undefined {
    const symbol = checker.getSymbolAtLocation(node);
    return symbol ? bySymbol.get(canonicalSymbol(checker, symbol)) : undefined;
  }
  for (const h of pendingHeritage) {
    const to = target(h.type.expression);
    if (to) edges.push({ kind: h.kind, from: h.from, to, location: span(h.type, h.file, root) });
  }
  for (const file of sourceFiles) {
    for (const statement of file.statements) {
      if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
        const specifier = statement.moduleSpecifier.text;
        const resolved = ts.resolveModuleName(specifier, file.fileName, parsed.options, ts.sys).resolvedModule?.resolvedFileName;
        const to = resolved && pathInRoot(root, resolved) ? key(pathInRoot(root, resolved)!, []) : undefined;
        imports.push({ from: moduleId(file), specifier, ...(to && records.has(to) ? { to } : {}),
          location: span(statement, file, root) });
      }
    }
  }
  for (const [node, from] of nodes) {
    if (!(ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node))) continue;
    if (!node.body) continue;
    const file = node.getSourceFile();
    const callTarget = (call: ts.CallExpression): string | undefined => {
      const expression = call.expression;
      const name = ts.isPropertyAccessExpression(expression) ? expression.name : expression;
      const selected = checker.getResolvedSignature(call)?.declaration;
      const selectedName = selected && "name" in selected ? selected.name : undefined;
      const selectedSymbol = selectedName && typeof selectedName === "object" && "kind" in selectedName
        ? checker.getSymbolAtLocation(selectedName as ts.Node) : undefined;
      const to = (selectedSymbol && bySymbol.get(selectedSymbol)) ?? target(name);
      return to && (records.get(to)?.value.kind === "function" || records.get(to)?.value.kind === "method") ? to : undefined;
    };
    const visit = (child: ts.Node): void => {
      if (child !== node && ts.isFunctionLike(child)) {
        // A callback may execute later or elsewhere. Keep its target as uncertain
        // evidence so the absence of a direct edge cannot prove a prohibition.
        const scan = (nested: ts.Node): void => {
          if (ts.isCallExpression(nested)) {
            const to = callTarget(nested);
            if (to) uncertainCalls.push({ kind: "calls", from, to, location: span(nested, file, root) });
          }
          ts.forEachChild(nested, scan);
        };
        scan(child);
        return;
      }
      if (ts.isCallExpression(child)) {
        const to = callTarget(child);
        if (to) {
          edges.push({ kind: "calls", from, to, location: span(child, file, root) });
        }
      }
      ts.forEachChild(child, visit);
    };
    visit(node.body);
  }
  const symbols = [...records.values()].map(r => r.value).sort((a, b) => a.id.localeCompare(b.id, "en"));
  edges.sort((a, b) => JSON.stringify([a.from, a.kind, a.to, a.location?.start.offset ?? -1])
    .localeCompare(JSON.stringify([b.from, b.kind, b.to, b.location?.start.offset ?? -1]), "en"));
  imports.sort((a, b) => JSON.stringify([a.from, a.specifier, a.location.start.offset])
    .localeCompare(JSON.stringify([b.from, b.specifier, b.location.start.offset]), "en"));
  uncertainCalls.sort((a, b) => JSON.stringify([a.from, a.to, a.location?.start.offset])
    .localeCompare(JSON.stringify([b.from, b.to, b.location?.start.offset]), "en"));
  return { ok: true, graph: { schemaVersion: IMPLEMENTATION_GRAPH_VERSION, symbols, edges, imports,
    ...(uncertainCalls.length ? { uncertainCalls } : {}) }, diagnostics };
}

function spanAt(file: ts.SourceFile, start: number, length: number, root: string): ImplementationLocation {
  const point = (offset: number) => {
    const p = file.getLineAndCharacterOfPosition(offset);
    return { line: p.line + 1, column: p.character + 1, offset };
  };
  return { file: pathInRoot(root, file.fileName) ?? file.fileName, start: point(start), end: point(start + length) };
}
