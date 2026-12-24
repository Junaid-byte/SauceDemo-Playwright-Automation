import ts from 'typescript';
import { listFiles, readTextFile } from './file-utils';
import { pomComponentsDir } from './paths';
import type { LiteralArg, LocatorStep, LocatorStrategy } from './types';

// Parses a component's `this.<prop> = page.<strategy>(...).<strategy>(...)` constructor
// assignments back into the same LocatorStep[] shape a recording produces, so a chain reconstructed
// from disk source and a chain freshly parsed from a recording can be compared for exact content
// equality. Used by converter.ts to match a re-converted case's locators back to their existing
// property names by content rather than by name — see `existingLocatorChainsByName` below for why
// name alone isn't a safe identity — and by component-registry.ts to work out which component, if
// any, already owns the screen a new recording just touched.
//
// dedup.ts uses the same index and the same full-chain identity, so what the converter calls a
// shared locator and what the dedup report lists can't disagree.
//
// This is the single strategy set for the whole pipeline — parser.ts imports it rather than
// keeping a second copy, so a chain can never be readable from a recording but unreadable from the
// component it was written into, or the reverse.

export const LOCATOR_STRATEGIES: Set<LocatorStrategy> = new Set([
  'getByRole',
  'getByLabel',
  'getByPlaceholder',
  'getByText',
  'getByTestId',
  'getByAltText',
  'getByTitle',
  'locator',
  'filter',
  'first',
  'last',
  'nth',
]);

const printer = ts.createPrinter({ removeComments: true, omitTrailingSemicolon: true });

/**
 * A raw arg holds the text of an expression the literal model cannot represent — the nested locator
 * inside `filter({ has: page.getByText('x') })`, most commonly. That text is part of a chain's
 * content identity, and the copy read back from a component has been through Prettier: it may have
 * been wrapped across several lines and given a trailing comma the recording never had.
 *
 * So the text is re-printed from the AST rather than taken from the source. Two expressions that
 * differ only in formatting have the same tree and therefore the same printed form, which is what
 * lets a re-convert match the property it already created instead of minting a second one beside
 * it. Collapsing whitespace is not enough — `getByText('Cart')` and `getByText(\n 'Cart',\n)` stay
 * different strings under any purely textual rule. parser.ts prints through this same function; the
 * two must stay in step or that match breaks.
 */
export function rawExpressionText(node: ts.Node): string {
  const sourceFile = node.getSourceFile();
  try {
    return printer.printNode(ts.EmitHint.Unspecified, node, sourceFile).replace(/\s+/g, ' ').trim();
  } catch {
    // A synthesized or detached node has no source file to print against. Falling back to the
    // node's own text keeps a chain readable rather than throwing mid-conversion; the worst case is
    // the pre-existing behavior of a formatting difference reading as a different locator.
    return node.getText().replace(/\s+/g, ' ').trim();
  }
}

export function nodeToLiteralArg(node: ts.Expression): LiteralArg {
  if (ts.isStringLiteralLike(node)) return { kind: 'string', value: node.text };
  if (ts.isNumericLiteral(node)) return { kind: 'number', value: Number(node.text) };
  if (node.kind === ts.SyntaxKind.TrueKeyword) return { kind: 'boolean', value: true };
  if (node.kind === ts.SyntaxKind.FalseKeyword) return { kind: 'boolean', value: false };
  if (ts.isObjectLiteralExpression(node)) {
    const value: Record<string, LiteralArg> = {};
    for (const prop of node.properties) {
      if (
        !ts.isPropertyAssignment(prop) ||
        !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))
      ) {
        return { kind: 'raw', text: rawExpressionText(node) };
      }
      value[prop.name.text] = nodeToLiteralArg(prop.initializer);
    }
    return { kind: 'object', value };
  }
  return { kind: 'raw', text: rawExpressionText(node) };
}

/**
 * Walks a `page.strategy(args).strategy(args)...` expression back into its full step chain, in
 * source order. Returns undefined for anything that isn't a locator chain rooted at `page` — an
 * unrelated constructor statement, or one scoped from another property such as
 * `this.productCards.nth(1)`. The caller skips those rather than guessing.
 */
export function flattenAssignmentChain(expr: ts.Expression): LocatorStep[] | undefined {
  const steps: LocatorStep[] = [];
  let current: ts.Expression = expr;
  while (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression)) {
    const name = current.expression.name.text;
    if (!LOCATOR_STRATEGIES.has(name as LocatorStrategy)) return undefined;
    steps.unshift({
      strategy: name as LocatorStrategy,
      args: current.arguments.map((arg) => nodeToLiteralArg(arg)),
    });
    current = current.expression.expression;
  }
  if (!(ts.isIdentifier(current) && current.text === 'page')) return undefined;
  return steps;
}

function parseSource(source: string, filePath: string): ts.SourceFile {
  return ts.createSourceFile(filePath, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
}

function chainsFromClass(node: ts.ClassDeclaration): Map<string, LocatorStep[]> {
  const chains = new Map<string, LocatorStep[]>();
  for (const member of node.members) {
    if (!ts.isConstructorDeclaration(member) || !member.body) continue;
    for (const statement of member.body.statements) {
      if (!ts.isExpressionStatement(statement) || !ts.isBinaryExpression(statement.expression)) {
        continue;
      }
      const assignment = statement.expression;
      if (assignment.operatorToken.kind !== ts.SyntaxKind.EqualsToken) continue;
      if (
        !ts.isPropertyAccessExpression(assignment.left) ||
        assignment.left.expression.kind !== ts.SyntaxKind.ThisKeyword
      ) {
        continue;
      }
      const chain = flattenAssignmentChain(assignment.right);
      if (chain && chain.length > 0) chains.set(assignment.left.name.text, chain);
    }
  }
  return chains;
}

/**
 * property name -> full locator chain, read from `className`'s constructor in `source`. Empty map
 * if the class or its constructor can't be found — callers treat that as "no history available"
 * and fall back to their own degrade-safely behavior, the same way a missing prior model does.
 */
export function existingLocatorChainsByName(
  source: string,
  filePath: string,
  className: string,
): Map<string, LocatorStep[]> {
  let found: ts.ClassDeclaration | undefined;
  ts.forEachChild(parseSource(source, filePath), (node) => {
    if (ts.isClassDeclaration(node) && node.name?.text === className) found = node;
  });
  return found ? chainsFromClass(found) : new Map();
}

/** The identity two chains are compared on — the same key converter.ts keys `chainEntries` by. */
export function chainSignature(chain: LocatorStep[]): string {
  return JSON.stringify(chain);
}

export interface ComponentIndexEntry {
  className: string;
  filePath: string;
  /** chainSignature(chain) -> the property name this component already gave that chain. */
  chainsBySignature: Map<string, string>;
  methodNames: Set<string>;
  /**
   * This component's own `open()`, when it declares one. `url` is the single string literal passed
   * to `this.goto(...)`, absent when the body is anything less obvious. converter.ts calls an
   * existing `open()` only when it takes no parameters and navigates to the exact URL the new
   * recording starts at: `LoginComponent.open(baseUrl)` must never be called for another screen.
   */
  openMethod?: { url?: string; hasParams: boolean };
}

function openMethodOf(node: ts.ClassDeclaration): ComponentIndexEntry['openMethod'] {
  for (const member of node.members) {
    if (!ts.isMethodDeclaration(member) || !ts.isIdentifier(member.name)) continue;
    if (member.name.text !== 'open') continue;

    let url: string | undefined;
    const visit = (child: ts.Node): void => {
      if (
        url === undefined &&
        ts.isCallExpression(child) &&
        ts.isPropertyAccessExpression(child.expression) &&
        child.expression.name.text === 'goto' &&
        child.expression.expression.kind === ts.SyntaxKind.ThisKeyword
      ) {
        const arg = child.arguments[0];
        if (arg && ts.isStringLiteralLike(arg)) url = arg.text;
      }
      ts.forEachChild(child, visit);
    };
    if (member.body) visit(member.body);

    return { url, hasParams: member.parameters.length > 0 };
  }
  return undefined;
}

function methodNamesOf(node: ts.ClassDeclaration): Set<string> {
  // Seeded with what BaseComponent supplies, matching the inherited-method set converter.ts uses.
  const names = new Set<string>(['goto', 'title', 'waitForLoad']);
  for (const member of node.members) {
    if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name)) names.add(member.name.text);
  }
  return names;
}

/**
 * Every `*Component` class under `src/pom/components/`, indexed by the locator chains it already
 * declares. This is what makes reuse possible: a recording's chains are looked up here to find the
 * component that already owns the screen, instead of assuming the case needs a component of its
 * own. `base.component.ts` is skipped — it declares no locators and is never a reuse target.
 * Covers one site: the default one, or `site`'s own folder.
 */
export async function scanComponentLocatorIndex(site?: string): Promise<ComponentIndexEntry[]> {
  const entries: ComponentIndexEntry[] = [];
  for (const filePath of await listFiles(pomComponentsDir(site), '.ts')) {
    if (filePath.endsWith('base.component.ts')) continue;
    const sourceFile = parseSource(await readTextFile(filePath), filePath);
    ts.forEachChild(sourceFile, (node) => {
      if (!ts.isClassDeclaration(node) || !node.name) return;
      if (!node.name.text.endsWith('Component')) return;
      const chainsBySignature = new Map<string, string>();
      for (const [propertyName, chain] of chainsFromClass(node)) {
        chainsBySignature.set(chainSignature(chain), propertyName);
      }
      entries.push({
        className: node.name.text,
        filePath,
        chainsBySignature,
        methodNames: methodNamesOf(node),
        openMethod: openMethodOf(node),
      });
    });
  }
  return entries;
}
