import path from 'node:path';
import ts from 'typescript';
import { listFiles, readTextFile } from './file-utils';
import { baseComponentPath, pomComponentsDir, pomPagesDir } from './paths';

// The single place that decides what an import line looks like. Every generator in converter.ts
// funnels through here, so a generated file can never reference a class it forgot to import:
// imports are *derived* from the rendered body (see collectRequiredImports) rather than tracked in
// a parallel list that has to be kept in sync by hand. That inversion is what makes "no duplicate
// imports" and "no unused imports" structural properties instead of rules to remember.

export interface ImportSource {
  symbol: string;
  specifier: string;
  /** Rendered as `type X` inside the braces — used for Playwright's Page/Locator types. */
  typeOnly?: boolean;
}

export type ImportRegistry = Map<string, ImportSource>;

function withoutTsExtension(filePath: string): string {
  return filePath.replace(/\.tsx?$/, '');
}

function toPosix(value: string): string {
  return value.split(path.sep).join('/');
}

/**
 * The module specifier `importingFilePath` should use to reach `targetFilePath`: always a relative
 * path, always ending `.js` — the real file on disk is `.ts`, but a `.js`-suffixed specifier
 * resolving to a co-located `.ts` file is the standard idiom under `moduleResolution: "bundler"`
 * (this project's setting) and needs no extra compiler flag, unlike writing a literal `.ts`
 * extension. `./base.page.js` for a sibling in the same directory, `../../src/pom/pages/x.page.js`
 * otherwise — never a bare specifier and never a path alias.
 */
export function specifierFor(importingFilePath: string, targetFilePath: string): string {
  const importingDir = path.dirname(path.resolve(importingFilePath));
  const base = path.basename(withoutTsExtension(targetFilePath));
  const targetDir = path.dirname(path.resolve(targetFilePath));

  const relativeDir = toPosix(path.relative(importingDir, targetDir));
  const prefix =
    relativeDir === '' ? '.' : relativeDir.startsWith('..') ? relativeDir : `./${relativeDir}`;
  return `${prefix}/${base}.js`;
}

// `test` is deliberately absent: generated specs import it from the components fixture, never
// from '@playwright/test' directly, and they pass that mapping in as an override (computed via
// specifierFor, so it's always the correct relative path from wherever the spec lives). Leaving it
// out here means a missing override fails loudly rather than quietly emitting the forbidden import.
const PLAYWRIGHT_BUILTINS: ImportSource[] = [
  { symbol: 'expect', specifier: '@playwright/test' },
  { symbol: 'Page', specifier: '@playwright/test', typeOnly: true },
  { symbol: 'Locator', specifier: '@playwright/test', typeOnly: true },
];

export interface RegistryOptions {
  /** The file the imports will be written into — every specifier is resolved relative to it. */
  importingFilePath: string;
  /** Classes this convert is generating that may not be on disk yet. */
  extraSymbols?: { symbol: string; filePath: string }[];
  /** Highest precedence, e.g. a spec mapping `test` to the components fixture. */
  overrides?: ImportSource[];
  /**
   * The site whose classes may be imported; omitted, the default one. Every site has a LoginPage, so
   * scanning them all would leave which one a spec gets to file order.
   */
  site?: string;
}

/**
 * Symbol -> where it comes from, for one importing file. Precedence, highest first: overrides,
 * then classes this run is generating, then classes already on disk, then Playwright builtins.
 */
export async function buildImportRegistry(options: RegistryOptions): Promise<ImportRegistry> {
  const registry: ImportRegistry = new Map();
  const setIfAbsent = (source: ImportSource): void => {
    if (!registry.has(source.symbol)) registry.set(source.symbol, source);
  };

  for (const source of options.overrides ?? []) registry.set(source.symbol, source);

  for (const extra of options.extraSymbols ?? []) {
    setIfAbsent({
      symbol: extra.symbol,
      specifier: specifierFor(options.importingFilePath, extra.filePath),
    });
  }

  const classFiles = [
    ...(await listFiles(pomPagesDir(options.site), '.ts')),
    ...(await listFiles(pomComponentsDir(options.site), '.ts')),
    // Shared by every site, so a site's own folder doesn't contain it.
    ...(options.site ? [baseComponentPath()] : []),
  ];
  for (const filePath of classFiles) {
    for (const className of exportedClassNames(await readTextFile(filePath), filePath)) {
      setIfAbsent({
        symbol: className,
        specifier: specifierFor(options.importingFilePath, filePath),
      });
    }
  }

  for (const builtin of PLAYWRIGHT_BUILTINS) setIfAbsent(builtin);
  return registry;
}

function exportedClassNames(source: string, filePath: string): string[] {
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS,
  );
  const names: string[] = [];
  ts.forEachChild(sourceFile, (node) => {
    if (!ts.isClassDeclaration(node) || !node.name) return;
    const isExported = node.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    );
    if (isExported) names.push(node.name.text);
  });
  return names;
}

function isDeclarationName(node: ts.Identifier): boolean {
  const parent = node.parent as ts.Node | undefined;
  if (!parent) return false;
  if ((parent as ts.Node & { name?: ts.Node }).name !== node) return false;
  return (
    ts.isClassDeclaration(parent) ||
    ts.isMethodDeclaration(parent) ||
    ts.isPropertyDeclaration(parent) ||
    ts.isPropertySignature(parent) ||
    ts.isPropertyAssignment(parent) ||
    ts.isParameter(parent) ||
    ts.isVariableDeclaration(parent) ||
    ts.isFunctionDeclaration(parent) ||
    ts.isBindingElement(parent) ||
    ts.isImportSpecifier(parent) ||
    ts.isTypeAliasDeclaration(parent)
  );
}

// `this.loginPage`, `page.goto` — a trailing identifier that names a member, never a module-level
// binding, so it can never need an import.
function isMemberName(node: ts.Identifier): boolean {
  const parent = node.parent as ts.Node | undefined;
  if (!parent) return false;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node;
  if (ts.isQualifiedName(parent)) return parent.right === node;
  return false;
}

/**
 * The imports `body` needs, and nothing else. Walks the rendered source for identifiers that are
 * genuine references (skipping declaration names and member names), then keeps only those the
 * registry knows about. Because the scan runs over the exact text being written, an import can be
 * neither missing (the identifier is right there) nor unused (nothing else is emitted).
 */
export function collectRequiredImports(body: string, registry: ImportRegistry): ImportSource[] {
  const sourceFile = ts.createSourceFile(
    'generated.ts',
    body,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS,
  );

  // A class declared by this very file is never imported into it.
  const declaredHere = new Set<string>();
  ts.forEachChild(sourceFile, (node) => {
    if (ts.isClassDeclaration(node) && node.name) declaredHere.add(node.name.text);
  });

  const found = new Map<string, ImportSource>();
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && !isDeclarationName(node) && !isMemberName(node)) {
      const source = registry.get(node.text);
      if (source && !declaredHere.has(node.text)) found.set(node.text, source);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  return [...found.values()];
}

// '@playwright/test' leads, then specifiers alphabetically — the order every existing generated
// file already uses, so re-converting an untouched case reproduces it byte for byte.
function compareSpecifiers(a: string, b: string): number {
  if (a === b) return 0;
  if (a === '@playwright/test') return -1;
  if (b === '@playwright/test') return 1;
  return a < b ? -1 : 1;
}

function renderImportStatement(specifier: string, sources: ImportSource[]): string {
  const values = sources.filter((source) => !source.typeOnly).map((source) => source.symbol);
  const types = sources.filter((source) => source.typeOnly).map((source) => source.symbol);
  values.sort();
  types.sort();

  // An all-type import uses the `import type { ... }` form; a mixed module inlines `type` per
  // symbol so one statement covers both (`import { expect, type Locator, type Page }`).
  if (values.length === 0) return `import type { ${types.join(', ')} } from '${specifier}';`;
  const named = [...values, ...types.map((name) => `type ${name}`)];
  return `import { ${named.join(', ')} } from '${specifier}';`;
}

function groupBySpecifier(imports: ImportSource[]): Map<string, ImportSource[]> {
  const bySpecifier = new Map<string, ImportSource[]>();
  const seen = new Set<string>();
  for (const source of imports) {
    if (seen.has(source.symbol)) continue;
    seen.add(source.symbol);
    const bucket = bySpecifier.get(source.specifier);
    if (bucket) bucket.push(source);
    else bySpecifier.set(source.specifier, [source]);
  }
  return bySpecifier;
}

/** Deduplicated, grouped, ordered import statements — one line per module, no trailing newline. */
export function renderImportBlock(imports: ImportSource[]): string {
  return [...groupBySpecifier(imports).entries()]
    .sort((a, b) => compareSpecifiers(a[0], b[0]))
    .map(([specifier, sources]) => renderImportStatement(specifier, sources))
    .join('\n');
}

interface ExistingImport {
  specifier: string;
  statementStart: number;
  statementEnd: number;
  symbols: string[];
  isTypeOnlyStatement: boolean;
}

function readExistingImports(source: string): ExistingImport[] {
  const sourceFile = ts.createSourceFile(
    'existing.ts',
    source,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS,
  );
  const results: ExistingImport[] = [];
  ts.forEachChild(sourceFile, (node) => {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) return;
    const bindings = node.importClause?.namedBindings;
    const symbols: string[] = [];
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) symbols.push(element.name.text);
    }
    results.push({
      specifier: node.moduleSpecifier.text,
      statementStart: node.getStart(sourceFile),
      statementEnd: node.end,
      symbols,
      isTypeOnlyStatement: !!node.importClause?.isTypeOnly,
    });
  });
  return results;
}

/**
 * Adds only the imports `source` is missing, leaving everything else — formatting and comments
 * included — untouched. A symbol needed from a module that's already imported widens that existing
 * statement instead of adding a second one from the same module. Used on the splice path, where an
 * existing page object gains methods referencing something it didn't reference before.
 */
export function ensureImports(source: string, imports: ImportSource[]): string {
  const existing = readExistingImports(source);
  const alreadyImported = new Set(existing.flatMap((entry) => entry.symbols));

  const missing = [...groupBySpecifier(imports)]
    .map(([specifier, sources]) => ({
      specifier,
      sources: sources.filter((entry) => !alreadyImported.has(entry.symbol)),
    }))
    .filter((entry) => entry.sources.length > 0);
  if (missing.length === 0) return source;

  // Widening rewrites a statement in place, so the edits are applied back-to-front: an earlier
  // splice would otherwise invalidate every offset after it.
  const edits: { start: number; end: number; text: string }[] = [];
  const appended: string[] = [];

  for (const entry of missing) {
    const host = existing.find((candidate) => candidate.specifier === entry.specifier);
    if (!host) {
      appended.push(renderImportStatement(entry.specifier, entry.sources));
      continue;
    }
    const merged: ImportSource[] = [
      ...host.symbols.map((symbol) => ({
        symbol,
        specifier: entry.specifier,
        typeOnly: host.isTypeOnlyStatement,
      })),
      ...entry.sources,
    ];
    edits.push({
      start: host.statementStart,
      end: host.statementEnd,
      text: renderImportStatement(entry.specifier, merged),
    });
  }

  let result = source;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }

  if (appended.length > 0) {
    const block = appended.sort(compareSpecifiers).join('\n');
    const lastImportEnd = existing.reduce((end, entry) => Math.max(end, entry.statementEnd), -1);
    result =
      lastImportEnd >= 0
        ? `${result.slice(0, lastImportEnd)}\n${block}${result.slice(lastImportEnd)}`
        : `${block}\n${result}`;
  }
  return result;
}
