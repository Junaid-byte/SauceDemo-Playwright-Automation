import ts from 'typescript';

// TypeScript-AST helpers shared by the local agents. Everything is syntactic (ts.createSourceFile),
// so analysis takes milliseconds and needs no compiler program; the type-check that guards a fix is
// a separate step (apply-fixes.ts).

export function parse(text: string, fileName = 'file.ts'): ts.SourceFile {
  return ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
}

/** Syntax errors only (no type information): what makes a file unparseable. */
export function syntaxErrors(text: string): string[] {
  const result = ts.transpileModule(text, {
    reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return (result.diagnostics ?? [])
    .filter((d) => d.category === ts.DiagnosticCategory.Error)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

export function walk(node: ts.Node, fn: (node: ts.Node) => void): void {
  fn(node);
  ts.forEachChild(node, (child) => walk(child, fn));
}

export function lineOf(sourceFile: ts.SourceFile, node: ts.Node): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

export function isPascalCase(name: string): boolean {
  return /^[A-Z][A-Za-z0-9]*$/.test(name);
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface NamedImport {
  /** The local name. */
  name: string;
  /** The exported name (differs from `name` for `a as b`). */
  imported: string;
  typeOnly: boolean;
}

export interface ImportInfo {
  node: ts.ImportDeclaration;
  specifier: string;
  /** `import type { … }` */
  typeOnly: boolean;
  defaultName?: string;
  namespaceName?: string;
  named: NamedImport[];
  /** `import './x.js'` */
  sideEffect: boolean;
}

export function importsOf(sourceFile: ts.SourceFile): ImportInfo[] {
  const out: ImportInfo[] = [];
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const clause = statement.importClause;
    const info: ImportInfo = {
      node: statement,
      specifier: statement.moduleSpecifier.text,
      typeOnly: !!clause?.isTypeOnly,
      named: [],
      sideEffect: !clause,
    };
    if (clause?.name) info.defaultName = clause.name.text;
    const bindings = clause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) info.namespaceName = bindings.name.text;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        info.named.push({
          name: element.name.text,
          imported: element.propertyName?.text ?? element.name.text,
          typeOnly: element.isTypeOnly,
        });
      }
    }
    out.push(info);
  }
  return out;
}

/** The text of one import declaration, in the repo's style (single quotes, semicolon). */
export function renderImport(info: {
  specifier: string;
  typeOnly: boolean;
  defaultName?: string;
  namespaceName?: string;
  named: NamedImport[];
}): string {
  const parts: string[] = [];
  if (info.defaultName) parts.push(info.defaultName);
  if (info.namespaceName) parts.push(`* as ${info.namespaceName}`);
  if (info.named.length > 0) {
    const names = info.named.map(
      (n) =>
        `${n.typeOnly && !info.typeOnly ? 'type ' : ''}${n.imported !== n.name ? `${n.imported} as ` : ''}${n.name}`,
    );
    parts.push(`{ ${names.join(', ')} }`);
  }
  if (parts.length === 0) return `import '${info.specifier}';`;
  return `import ${info.typeOnly ? 'type ' : ''}${parts.join(', ')} from '${info.specifier}';`;
}

function insideImport(node: ts.Node): boolean {
  for (let current: ts.Node | undefined = node; current; current = current.parent) {
    if (ts.isImportDeclaration(current)) return true;
  }
  return false;
}

/** How often each identifier is referenced outside the file's import declarations. */
export function identifierUses(sourceFile: ts.SourceFile): Map<string, number> {
  const uses = new Map<string, number>();
  walk(sourceFile, (node) => {
    if (!ts.isIdentifier(node) || insideImport(node)) return;
    // `obj.name` — `name` is a property, not a reference to a binding called `name`.
    if (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) return;
    // `{ name: value }` keys and member names are not references either.
    if (ts.isPropertyAssignment(node.parent) && node.parent.name === node) return;
    if (
      (ts.isMethodDeclaration(node.parent) ||
        ts.isPropertyDeclaration(node.parent) ||
        ts.isPropertySignature(node.parent) ||
        ts.isMethodSignature(node.parent)) &&
      node.parent.name === node
    ) {
      return;
    }
    uses.set(node.text, (uses.get(node.text) ?? 0) + 1);
  });
  // `export { x }` and `{ x }` shorthand are references, and covered above as identifiers.
  return uses;
}

/** Names the file binds itself: classes, functions, variables, parameters, types, imports. */
export function declaredNames(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const addBinding = (name: ts.BindingName) => {
    if (ts.isIdentifier(name)) names.add(name.text);
    else
      for (const element of name.elements)
        if (!ts.isOmittedExpression(element)) addBinding(element.name);
  };
  walk(sourceFile, (node) => {
    if (
      (ts.isClassDeclaration(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isEnumDeclaration(node)) &&
      node.name
    ) {
      names.add(node.name.text);
    }
    if (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) {
      addBinding(node.name);
    }
    if (ts.isTypeParameterDeclaration(node)) names.add(node.name.text);
  });
  for (const info of importsOf(sourceFile)) {
    if (info.defaultName) names.add(info.defaultName);
    if (info.namespaceName) names.add(info.namespaceName);
    for (const n of info.named) names.add(n.name);
  }
  return names;
}

/** Names a module exports, or undefined when it re-exports `*` (the set cannot be known here). */
export function exportedNames(sourceFile: ts.SourceFile): Set<string> | undefined {
  const names = new Set<string>();
  const exported = (node: ts.Node) =>
    ts.canHaveModifiers(node) &&
    !!ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  for (const statement of sourceFile.statements) {
    if (ts.isExportDeclaration(statement)) {
      if (!statement.exportClause) return undefined; // export * from …
      if (ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) names.add(element.name.text);
      }
      continue;
    }
    if (!exported(statement)) continue;
    if (
      (ts.isClassDeclaration(statement) ||
        ts.isFunctionDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name
    ) {
      names.add(statement.name.text);
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.add(declaration.name.text);
      }
    }
  }
  return names;
}

export function classesOf(sourceFile: ts.SourceFile): ts.ClassDeclaration[] {
  return sourceFile.statements.filter(
    (s): s is ts.ClassDeclaration => ts.isClassDeclaration(s) && !!s.name,
  );
}

export function memberName(member: ts.ClassElement): string | undefined {
  return member.name && ts.isIdentifier(member.name) ? member.name.text : undefined;
}

export function hasJsDoc(node: ts.Node): boolean {
  return ts.getJSDocCommentsAndTags(node).some((doc) => ts.isJSDoc(doc));
}

export function constructorOf(cls: ts.ClassDeclaration): ts.ConstructorDeclaration | undefined {
  return cls.members.find((m): m is ts.ConstructorDeclaration => ts.isConstructorDeclaration(m));
}

/** `this.<name> = <expr>` statements in the constructor, by property name. */
export function constructorAssignments(
  cls: ts.ClassDeclaration,
): Map<string, ts.ExpressionStatement & { expression: ts.BinaryExpression }> {
  const out = new Map<string, ts.ExpressionStatement & { expression: ts.BinaryExpression }>();
  for (const statement of constructorOf(cls)?.body?.statements ?? []) {
    if (
      ts.isExpressionStatement(statement) &&
      ts.isBinaryExpression(statement.expression) &&
      statement.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(statement.expression.left) &&
      statement.expression.left.expression.kind === ts.SyntaxKind.ThisKeyword
    ) {
      out.set(
        statement.expression.left.name.text,
        statement as ts.ExpressionStatement & { expression: ts.BinaryExpression },
      );
    }
  }
  return out;
}

/** True for a property declared with the type annotation `Locator`. */
export function isLocatorProperty(member: ts.ClassElement): member is ts.PropertyDeclaration {
  return (
    ts.isPropertyDeclaration(member) &&
    !!member.type &&
    ts.isTypeReferenceNode(member.type) &&
    ts.isIdentifier(member.type.typeName) &&
    member.type.typeName.text === 'Locator'
  );
}

/**
 * Removes a statement or class member together with its leading JSDoc/comments, but not a comment
 * that ends the previous line (that belongs to the previous code).
 */
export function removeNode(text: string, node: ts.Node): string {
  const fullStart = node.getFullStart();
  const start = node.getStart();
  const trivia = text.slice(fullStart, start);
  const newline = trivia.indexOf('\n');
  const from = newline >= 0 ? fullStart + newline : fullStart;
  return text.slice(0, from) + text.slice(node.getEnd());
}

/** The whitespace at the start of the line `position` is on. */
export function indentAt(text: string, position: number): string {
  const lineStart = text.lastIndexOf('\n', position - 1) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart))?.[0] ?? '';
}

/** Replaces [start, end) with `replacement`. */
export function splice(text: string, start: number, end: number, replacement: string): string {
  return text.slice(0, start) + replacement + text.slice(end);
}

/** The enclosing function-like node, if any. */
export function enclosingFunction(node: ts.Node): ts.FunctionLikeDeclaration | undefined {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isFunctionLike(current) && 'body' in current) {
      return current as ts.FunctionLikeDeclaration;
    }
  }
  return undefined;
}

export function isAsync(fn: ts.FunctionLikeDeclaration | undefined): boolean {
  return (
    !!fn &&
    !!ts.getModifiers(fn as ts.HasModifiers)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
  );
}

/** Counts `.name` references (property accesses) in `text`, a conservative over-count. */
export function propertyReferenceCount(text: string, name: string): number {
  return [...text.matchAll(new RegExp(`\\.${escapeRegExp(name)}\\b`, 'g'))].length;
}

/**
 * When `call` is `x.method(…)` on an instance of `className` — a variable holding one, or the
 * construction itself (`new CasePage(page).run()`) — the method's name; otherwise undefined.
 */
export function methodCalledOn(
  call: ts.Node,
  className: string | undefined,
  variables: ReadonlySet<string>,
): string | undefined {
  if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression))
    return undefined;
  let receiver: ts.Expression = call.expression.expression;
  while (ts.isParenthesizedExpression(receiver)) receiver = receiver.expression;
  const onVariable = ts.isIdentifier(receiver) && variables.has(receiver.text);
  const onNew =
    !!className &&
    ts.isNewExpression(receiver) &&
    ts.isIdentifier(receiver.expression) &&
    receiver.expression.text === className;
  return onVariable || onNew ? call.expression.name.text : undefined;
}

/** Whether `node` contains `new className(…)`. */
export function constructs(node: ts.Node, className: string): boolean {
  let found = false;
  walk(node, (n) => {
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === className)
      found = true;
  });
  return found;
}
