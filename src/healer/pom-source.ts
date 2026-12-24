import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { chainSignature, flattenAssignmentChain, rawExpressionText } from '../core/locator-ast';
import type { LocatorStep } from '../core/types';
import { parseLocatorDescription } from './intent';
import type { LocatorDeclaration } from './types';

// Maps a failing action back to the one line of POM source that declares its locator, and rewrites
// exactly that initializer. Built on the same TypeScript-AST reading as src/core/locator-ast.ts, so a
// healed locator reads back as the same chain the converter and dedup see.

export interface CallSite {
  file: string;
  line: number;
  column: number;
}

function normalizePath(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isUnder(file: string, roots: string[]): boolean {
  const target = normalizePath(file);
  return roots.some((root) => {
    const base = normalizePath(root);
    return target === base || target.startsWith(base + path.sep);
  });
}

const FRAME = /\(?((?:file:\/\/\/?)?(?:[A-Za-z]:[\\/]|\/)[^()]*?\.[cm]?[jt]sx?):(\d+):(\d+)\)?\s*$/;

/** The first stack frame inside one of the POM roots: the component line that issued the action. */
export function callSiteFrom(stack: string | undefined, pomRoots: string[]): CallSite | undefined {
  if (!stack) return undefined;
  for (const raw of stack.split('\n').slice(1)) {
    const match = FRAME.exec(raw.trim());
    if (!match) continue;
    let file = match[1]!;
    if (file.startsWith('file:')) {
      try {
        file = fileURLToPath(file);
      } catch {
        continue;
      }
    }
    if (isUnder(file, pomRoots)) {
      return { file: path.resolve(file), line: Number(match[2]), column: Number(match[3]) };
    }
  }
  return undefined;
}

export function hashContent(source: string): string {
  return createHash('sha256').update(source.replace(/\r\n/g, '\n')).digest('hex');
}

export function hashText(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

function parse(source: string, filePath: string): ts.SourceFile {
  return ts.createSourceFile(filePath, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
}

interface Assignment {
  className: string;
  property: string;
  initializer: ts.Expression;
  /** Start of the statement's line, for indentation. */
  statement: ts.Statement;
}

function constructorAssignments(sourceFile: ts.SourceFile): Assignment[] {
  const found: Assignment[] = [];
  const visitClass = (node: ts.ClassDeclaration) => {
    const className = node.name?.text ?? '<anonymous>';
    for (const member of node.members) {
      if (!ts.isConstructorDeclaration(member) || !member.body) continue;
      for (const statement of member.body.statements) {
        if (!ts.isExpressionStatement(statement) || !ts.isBinaryExpression(statement.expression)) continue;
        const assignment = statement.expression;
        if (assignment.operatorToken.kind !== ts.SyntaxKind.EqualsToken) continue;
        if (
          !ts.isPropertyAccessExpression(assignment.left) ||
          assignment.left.expression.kind !== ts.SyntaxKind.ThisKeyword
        ) {
          continue;
        }
        found.push({
          className,
          property: assignment.left.name.text,
          initializer: assignment.right,
          statement,
        });
      }
    }
  };
  const visit = (node: ts.Node) => {
    if (ts.isClassDeclaration(node)) visitClass(node);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

/** The `this.<prop>` accessed on the call-site line, preferring the one nearest the column. */
function propertyAtCallSite(sourceFile: ts.SourceFile, site: CallSite): { property: string; className?: string } | undefined {
  const hits: { property: string; column: number; className?: string }[] = [];
  const visit = (node: ts.Node, className?: string) => {
    let cls = className;
    if (ts.isClassDeclaration(node)) cls = node.name?.text;
    if (
      ts.isPropertyAccessExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ThisKeyword &&
      node.name.text !== 'page'
    ) {
      const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
      if (pos.line + 1 === site.line) hits.push({ property: node.name.text, column: pos.character + 1, className: cls });
    }
    ts.forEachChild(node, (child) => visit(child, cls));
  };
  visit(sourceFile);
  if (hits.length === 0) return undefined;
  hits.sort((a, b) => Math.abs(a.column - site.column) - Math.abs(b.column - site.column));
  return hits[0];
}

const fileCache = new Map<string, { source: string; sourceFile: ts.SourceFile }>();

function load(filePath: string): { source: string; sourceFile: ts.SourceFile } {
  const source = readFileSync(filePath, 'utf-8');
  const cached = fileCache.get(filePath);
  if (cached && cached.source === source) return cached;
  const entry = { source, sourceFile: parse(source, filePath) };
  fileCache.set(filePath, entry);
  return entry;
}

function chainsEqual(a: LocatorStep[] | undefined, b: LocatorStep[] | undefined): boolean {
  return !!a && !!b && chainSignature(a) === chainSignature(b);
}

export interface ResolveOptions {
  rootDir: string;
  /** locator.toString() of the locator actually acted on; checked against the declaration. */
  description?: string;
}

/**
 * The declaration behind a POM call site. `persistable` is false (with a reason) when the locator
 * acted on is not exactly the declared one — a chain built at call time, a declaration scoped from
 * another property — because rewriting the declaration would then change a different locator.
 */
export function resolveDeclaration(site: CallSite, options: ResolveOptions): LocatorDeclaration | undefined {
  let loaded: { source: string; sourceFile: ts.SourceFile };
  try {
    loaded = load(site.file);
  } catch {
    return undefined;
  }
  const hit = propertyAtCallSite(loaded.sourceFile, site);
  if (!hit) return undefined;
  const assignment = constructorAssignments(loaded.sourceFile).find(
    (a) => a.property === hit.property && (!hit.className || a.className === hit.className),
  );
  if (!assignment) return undefined;

  const file = path.relative(options.rootDir, site.file).split(path.sep).join('/');
  const declaredChain = flattenAssignmentChain(assignment.initializer);
  const declaration: LocatorDeclaration = {
    file,
    className: assignment.className,
    property: assignment.property,
    expression: assignment.initializer.getText(loaded.sourceFile),
    printed: rawExpressionText(assignment.initializer),
    fileHash: hashContent(loaded.source),
    persistable: true,
  };
  if (!declaredChain || declaredChain.length === 0) {
    declaration.persistable = false;
    declaration.reason = 'the declaration is not a locator chain rooted at `page`';
  } else if (options.description) {
    const actedOn = parseLocatorDescription(options.description);
    if (!chainsEqual(actedOn, declaredChain)) {
      declaration.persistable = false;
      declaration.reason = 'the locator acted on is derived from the declaration at call time';
    }
  }
  return declaration;
}

export interface RewriteResult {
  source: string;
  /** 1-based line of the rewritten statement. */
  line: number;
}

/**
 * Replaces only the initializer of `this.<property> = ...` in `className`'s constructor. Returns
 * undefined when the declaration is no longer what the heal was based on (`expectedPrinted`).
 * `format` lays the new statement out (Prettier in production) at the statement's indentation.
 */
export async function rewriteInitializer(
  source: string,
  filePath: string,
  target: { className: string; property: string; expectedPrinted: string },
  newExpression: string,
  format: (statement: string, indent: string) => string | Promise<string> = (s) => s,
): Promise<RewriteResult | undefined> {
  const sourceFile = parse(source, filePath);
  const assignment = constructorAssignments(sourceFile).find(
    (a) => a.className === target.className && a.property === target.property,
  );
  if (!assignment) return undefined;
  if (rawExpressionText(assignment.initializer) !== target.expectedPrinted) return undefined;

  const statementStart = assignment.statement.getStart(sourceFile);
  const lineStart = source.lastIndexOf('\n', statementStart - 1) + 1;
  const indent = source.slice(lineStart, statementStart);
  if (!/^\s*$/.test(indent)) return undefined;

  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const statement = `this.${target.property} = ${newExpression};`;
  const formatted = (await format(statement, indent))
    .replace(/\r\n/g, '\n')
    .trimEnd()
    .split('\n')
    .map((line, i) => (i === 0 ? line.trimStart() : line))
    .join(eol);

  const statementEnd = assignment.statement.getEnd();
  const line = sourceFile.getLineAndCharacterOfPosition(statementStart).line + 1;
  return {
    source: source.slice(0, statementStart) + formatted + source.slice(statementEnd),
    line,
  };
}

/** Every `this.<prop> = page...` locator chain in every class of a file, by `Class.prop`. */
export function locatorChainsInSource(source: string, filePath: string): Map<string, LocatorStep[]> {
  const chains = new Map<string, LocatorStep[]>();
  for (const a of constructorAssignments(parse(source, filePath))) {
    const chain = flattenAssignmentChain(a.initializer);
    if (chain && chain.length) chains.set(`${a.className}.${a.property}`, chain);
  }
  return chains;
}

/** The chain of a rendered replacement expression (`page.getByRole(...)`). */
export function chainOfExpression(expression: string): LocatorStep[] | undefined {
  const sourceFile = parse(`${expression};`, 'replacement.ts');
  const statement = sourceFile.statements[0];
  if (!statement || !ts.isExpressionStatement(statement)) return undefined;
  return flattenAssignmentChain(statement.expression);
}
