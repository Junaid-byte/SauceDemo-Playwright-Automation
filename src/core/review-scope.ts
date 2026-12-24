import { createHash } from 'node:crypto';
import path from 'node:path';
import ts from 'typescript';
import { exists, readTextFile } from './file-utils';
import { automationRoot } from './paths';

// What one case's review actually needs to look at. A screen component is shared by every case that
// drives it (dashboard.component.ts serves four), so "the files this run touched" is far wider than
// "the code this case runs". The page object says exactly what that is: its workflow calls a handful
// of component methods, and those methods use a handful of locators. Handing the agent that list —
// with line numbers — replaces a scan of the project with a few targeted reads.

export interface ScopeFile {
  path: string;
  role: 'spec' | 'page' | 'component';
  /** Members this case uses, e.g. `view() L213-222`. Absent: the whole file is in scope. */
  members?: string[];
}

export interface ReviewScope {
  /** The page object's workflow as component calls, in order, e.g. `DashboardComponent.view()`. */
  workflow: string[];
  files: ScopeFile[];
}

interface Line {
  start: number;
  end: number;
}

export async function computeReviewScope(
  specPath: string | null,
  generatedFiles: { path: string }[],
  root = automationRoot(),
): Promise<ReviewScope> {
  const resolve = (file: string) => path.resolve(root, file);
  const files: ScopeFile[] = [];
  const workflow: string[] = [];
  if (specPath) files.push({ path: specPath, role: 'spec' });

  const pages = generatedFiles.filter((f) => /^src\/pom\/pages\/.+\.page\.ts$/.test(f.path));
  const driven = new Map<string, { file: string; methods: Set<string> }>();
  for (const page of pages) {
    const absolute = resolve(page.path);
    if (!(await exists(absolute))) continue;
    files.push({ path: page.path, role: 'page' });
    const parsed = parse(await readTextFile(absolute));
    const imports = componentImports(parsed, page.path);
    const fields = componentFields(parsed);
    visit(parsed, (node) => {
      const call = componentCall(node, fields);
      if (!call) return;
      const file = imports.get(call.className);
      if (!file) return;
      workflow.push(`${call.className}.${call.method}(${call.args})`);
      const entry = driven.get(call.className) ?? { file, methods: new Set<string>() };
      entry.methods.add(call.method);
      driven.set(call.className, entry);
    });
  }

  for (const [className, { file, methods }] of driven) {
    const absolute = resolve(file);
    if (!(await exists(absolute))) continue;
    files.push({
      path: file,
      role: 'component',
      members: membersUsed(parse(await readTextFile(absolute)), className, methods),
    });
  }
  return { workflow, files };
}

function parse(source: string): ts.SourceFile {
  return ts.createSourceFile('x.ts', source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
}

function visit(node: ts.Node, fn: (node: ts.Node) => void): void {
  fn(node);
  ts.forEachChild(node, (child) => visit(child, fn));
}

function lineOf(sourceFile: ts.SourceFile, node: ts.Node): Line {
  return {
    start: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
    end: sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line + 1,
  };
}

const describe = ({ start, end }: Line) => (start === end ? `L${start}` : `L${start}-${end}`);

/** Class name -> repo-relative component file, from `import { X } from '../components/x.js'`. */
function componentImports(sourceFile: ts.SourceFile, pagePath: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const specifier = statement.moduleSpecifier.text;
    if (!specifier.startsWith('.') || !/component(\.js|\.ts)?$/.test(specifier)) continue;
    const target = path.posix
      .normalize(path.posix.join(path.posix.dirname(pagePath), specifier))
      .replace(/\.js$/, '.ts');
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) map.set(element.name.text, target);
    }
  }
  return map;
}

/** Field name -> component class, from `this.field = new XComponent(page)`. */
function componentFields(sourceFile: ts.SourceFile): Map<string, string> {
  const fields = new Map<string, string>();
  visit(sourceFile, (node) => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      node.left.expression.kind === ts.SyntaxKind.ThisKeyword &&
      ts.isNewExpression(node.right) &&
      ts.isIdentifier(node.right.expression)
    ) {
      fields.set(node.left.name.text, node.right.expression.text);
    }
  });
  return fields;
}

function componentCall(
  node: ts.Node,
  fields: Map<string, string>,
): { className: string; method: string; args: string } | undefined {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
  const target = node.expression.expression;
  if (
    !ts.isPropertyAccessExpression(target) ||
    target.expression.kind !== ts.SyntaxKind.ThisKeyword
  ) {
    return;
  }
  const className = fields.get(target.name.text);
  if (!className) return;
  const args = node.arguments.map((a) => a.getText()).join(', ');
  return {
    className,
    method: node.expression.name.text,
    args: args.length > 60 ? `${args.slice(0, 57)}...` : args,
  };
}

/** The driven methods of `className`, plus every locator property they reference. */
function membersUsed(sourceFile: ts.SourceFile, className: string, methods: Set<string>): string[] {
  let cls: ts.ClassDeclaration | undefined;
  ts.forEachChild(sourceFile, (node) => {
    if (ts.isClassDeclaration(node) && node.name?.text === className) cls = node;
  });
  if (!cls) return [...methods].map((m) => `${m}()`);

  const declarations = new Map<string, Line[]>();
  const add = (name: string, line: Line) =>
    declarations.set(name, [...(declarations.get(name) ?? []), line]);
  for (const member of cls.members) {
    if (ts.isPropertyDeclaration(member) && ts.isIdentifier(member.name)) {
      add(member.name.text, lineOf(sourceFile, member));
    }
    if (ts.isConstructorDeclaration(member) && member.body) {
      for (const statement of member.body.statements) {
        if (
          ts.isExpressionStatement(statement) &&
          ts.isBinaryExpression(statement.expression) &&
          ts.isPropertyAccessExpression(statement.expression.left) &&
          statement.expression.left.expression.kind === ts.SyntaxKind.ThisKeyword
        ) {
          add(statement.expression.left.name.text, lineOf(sourceFile, statement));
        }
      }
    }
  }

  const found: string[] = [];
  const locators = new Set<string>();
  for (const member of cls.members) {
    if (!ts.isMethodDeclaration(member) || !ts.isIdentifier(member.name)) continue;
    if (!methods.has(member.name.text)) continue;
    // The JSDoc above a method belongs with it: the agent must update it alongside the body.
    const jsDoc = ts.getJSDocCommentsAndTags(member)[0];
    const line = lineOf(sourceFile, member);
    if (jsDoc) line.start = lineOf(sourceFile, jsDoc).start;
    found.push(`${member.name.text}() ${describe(line)}`);
    visit(member, (node) => {
      if (
        ts.isPropertyAccessExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ThisKeyword &&
        declarations.has(node.name.text)
      ) {
        locators.add(node.name.text);
      }
    });
  }
  for (const name of locators) {
    found.push(`${name} ${declarations.get(name)!.map(describe).join(', ')}`);
  }
  return found;
}

/** Repo-relative paths of every file in scope, for hashing. */
export function scopePaths(scope: ReviewScope): string[] {
  return [...new Set(scope.files.map((f) => f.path))].sort();
}

/**
 * One hash over the code in scope: the spec and page object whole, and of a component only the
 * members the case drives (line endings ignored, as everywhere else in the pipeline). A shared
 * component gains members with every case recorded against its screen; those don't change what this
 * case runs, so they must not change its hash. Pass a scope computed just now: line ranges go stale
 * as soon as the file is edited.
 */
export async function hashScope(scope: ReviewScope, root = automationRoot()): Promise<string> {
  const digest = createHash('sha256');
  for (const file of [...scope.files].sort((a, b) => a.path.localeCompare(b.path))) {
    const absolute = path.resolve(root, file.path);
    const content = (await exists(absolute)) ? await readTextFile(absolute) : '<missing>';
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    const parts = file.members
      ? file.members.map((member) => {
          const ranges = [...member.matchAll(/L(\d+)(?:-(\d+))?/g)].map((m) =>
            lines.slice(Number(m[1]) - 1, Number(m[2] ?? m[1])).join('\n'),
          );
          return `${member.split(' ')[0]}\n${ranges.join('\n')}`;
        })
      : [lines.join('\n')];
    digest.update(`${file.path}\u0000${parts.join('\u0000')}\u0000`);
  }
  return digest.digest('hex');
}
