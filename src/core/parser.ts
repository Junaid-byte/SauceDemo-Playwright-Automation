import ts from 'typescript';
import { LOCATOR_STRATEGIES, rawExpressionText } from './locator-ast';
import type {
  ActionKind,
  LiteralArg,
  LocatorStep,
  LocatorStrategy,
  ParsedRecording,
  ParsedTestBlock,
  RecordedAction,
} from './types';

const ACTION_KIND_BY_METHOD: Record<string, ActionKind> = {
  goto: 'goto',
  click: 'click',
  fill: 'fill',
  check: 'check',
  uncheck: 'uncheck',
  selectOption: 'selectOption',
  press: 'press',
  type: 'type',
  hover: 'hover',
};

interface ChainStep {
  name: string;
  args: readonly ts.Expression[];
}

// The set of strategies lives in locator-ast.ts and is imported, not restated. A copy here would
// let a chain be readable from a recording but unreadable from the component it was written into,
// which is exactly how a re-convert silently mints a duplicate property for a locator it already
// owns. `filter` is in that set, so `getByRole('listitem').filter({ hasText: 'Cart' })` parses to a
// two-step chain rather than collapsing to nothing and taking its assertion down with it.
type ChainResult =
  | { chain: LocatorStep[]; unsupportedStep?: undefined }
  | { chain: undefined; unsupportedStep: string };

// Codegen's `--target playwright-test` output is real TypeScript with nested call chains
// (`page.getByRole('button', { name: 'Sign in' }).click()`) — the AST resolves nested parens,
// escaped strings, and multi-line statements for free, which a regex would have to reimplement.
export function parseRecording(source: string, sourceFilePath: string): ParsedRecording {
  const sourceFile = ts.createSourceFile(
    sourceFilePath,
    source,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS,
  );
  const testBlocks: ParsedTestBlock[] = [];

  function visit(node: ts.Node): void {
    if (isTestCall(node)) testBlocks.push(parseTestBlock(node, sourceFile));
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);

  return { sourceFilePath, testBlocks };
}

function isTestCall(node: ts.Node): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) return false;
  const callee = node.expression;
  let isTestIdentifier = false;
  if (ts.isIdentifier(callee)) {
    isTestIdentifier = callee.text === 'test';
  } else if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
    isTestIdentifier =
      callee.expression.text === 'test' &&
      (callee.name.text === 'only' || callee.name.text === 'skip');
  }
  if (!isTestIdentifier) return false;
  const [titleArg, fnArg] = node.arguments;
  return (
    !!titleArg &&
    ts.isStringLiteralLike(titleArg) &&
    !!fnArg &&
    (ts.isArrowFunction(fnArg) || ts.isFunctionExpression(fnArg))
  );
}

function parseTestBlock(callExpr: ts.CallExpression, sourceFile: ts.SourceFile): ParsedTestBlock {
  const titleArg = callExpr.arguments[0] as ts.StringLiteralLike;
  const fnArg = callExpr.arguments[1] as ts.ArrowFunction | ts.FunctionExpression;
  const actions: RecordedAction[] = [];
  if (fnArg.body && ts.isBlock(fnArg.body)) {
    for (const statement of fnArg.body.statements) {
      actions.push(parseStatement(statement, sourceFile));
    }
  }
  return { title: titleArg.text, actions };
}

function parseStatement(statement: ts.Statement, sourceFile: ts.SourceFile): RecordedAction {
  const line = sourceFile.getLineAndCharacterOfPosition(statement.getStart(sourceFile)).line + 1;
  const rawText = statement.getText(sourceFile);
  const unknown = (unsupportedStep?: string): RecordedAction => ({
    kind: 'unknown',
    locatorChain: [],
    actionArgs: [],
    rawText,
    line,
    unsupportedStep,
  });

  if (!ts.isExpressionStatement(statement)) return unknown();

  let expr: ts.Expression = statement.expression;
  if (ts.isAwaitExpression(expr)) expr = expr.expression;
  if (!ts.isCallExpression(expr)) return unknown();

  const { steps, base } = flattenChain(expr);
  if (steps.length === 0) return unknown();
  const terminal = steps[steps.length - 1];
  if (!terminal) return unknown();

  const { expr: expectCandidate, negated } = unwrapNegation(base);
  const boundary = screenBoundaryUrl(expectCandidate, base, terminal, negated);
  if (boundary !== undefined) {
    return {
      kind: 'navigate',
      locatorChain: [],
      actionArgs: [{ kind: 'string', value: boundary }],
      rawText,
      line,
    };
  }
  if (isExpectCall(expectCandidate)) {
    const innerArg = expectCandidate.arguments[0];
    // An expect() whose argument isn't a locator chain at all (`expect(page)`, `expect(someVar)`)
    // reports no unsupported step — there is no offending method to name, and the caller's warning
    // reads better without inventing one.
    const result = innerArg
      ? flattenToLocatorChain(innerArg, sourceFile)
      : ({ chain: undefined, unsupportedStep: '' } as ChainResult);
    return {
      kind: 'expect',
      locatorChain: result.chain ?? [],
      actionArgs: literalArgsToValues(terminal.args, sourceFile),
      rawText,
      line,
      matcher: terminal.name,
      negated,
      unsupportedStep: result.chain ? undefined : result.unsupportedStep || undefined,
    };
  }

  if (!(ts.isIdentifier(base) && base.text === 'page')) return unknown();

  const actionKind = ACTION_KIND_BY_METHOD[terminal.name];
  const result = stepsToLocatorChain(steps.slice(0, -1), sourceFile);
  if (!actionKind) return unknown();
  if (!result.chain) return unknown(result.unsupportedStep);

  return {
    kind: actionKind,
    locatorChain: result.chain,
    actionArgs: literalArgsToValues(terminal.args, sourceFile),
    rawText,
    line,
  };
}

// Flattens `page.getByRole('button', {...}).click()` into ordered steps
// [{name:'getByRole',...}, {name:'click',...}] plus the base expression the chain starts from.
function flattenChain(expr: ts.Expression): { steps: ChainStep[]; base: ts.Expression } {
  const steps: ChainStep[] = [];
  let current: ts.Expression = expr;
  while (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression)) {
    const propAccess = current.expression;
    steps.unshift({ name: propAccess.name.text, args: current.arguments });
    current = propAccess.expression;
  }
  return { steps, base: current };
}

// The URL of a screen-boundary marker, or undefined when the statement is not one. Two spellings
// count, both with a plain string URL: `page.waitForURL('<url>')` (what the recorder writes) and
// `expect(page).toHaveURL('<url>')` (what a person adding a boundary by hand is likely to write). A
// regex or glob argument names no single screen, so it is left to the existing paths — dropped with
// a warning, as before.
function screenBoundaryUrl(
  expectCandidate: ts.Expression,
  base: ts.Expression,
  terminal: ChainStep,
  negated: boolean,
): string | undefined {
  const urlArg = terminal.args[0];
  if (!urlArg || !ts.isStringLiteralLike(urlArg)) return undefined;

  const isPage = (node: ts.Expression | undefined): boolean =>
    !!node && ts.isIdentifier(node) && node.text === 'page';

  if (terminal.name === 'waitForURL' && isPage(base)) return urlArg.text;
  if (
    terminal.name === 'toHaveURL' &&
    !negated &&
    isExpectCall(expectCandidate) &&
    isPage(expectCandidate.arguments[0])
  ) {
    return urlArg.text;
  }
  return undefined;
}

function isExpectCall(node: ts.Expression): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'expect'
  );
}

// `expect(x).not.toBeVisible()` leaves `expect(x).not` as the chain base — a property access, not
// a call — so without peeling `.not` off first the whole assertion parses as `unknown` and is
// silently dropped.
function unwrapNegation(node: ts.Expression): { expr: ts.Expression; negated: boolean } {
  if (ts.isPropertyAccessExpression(node) && node.name.text === 'not') {
    return { expr: node.expression, negated: true };
  }
  return { expr: node, negated: false };
}

// Returns the failing method name alongside the failure rather than a bare undefined, so the
// converter's dropped-statement warning can name the step that actually blocked conversion instead
// of citing a fixed example that may have nothing to do with what the user recorded.
function stepsToLocatorChain(steps: ChainStep[], sourceFile: ts.SourceFile): ChainResult {
  const chain: LocatorStep[] = [];
  for (const step of steps) {
    if (!LOCATOR_STRATEGIES.has(step.name as LocatorStrategy)) {
      return { chain: undefined, unsupportedStep: step.name };
    }
    chain.push({
      strategy: step.name as LocatorStrategy,
      args: literalArgsToValues(step.args, sourceFile),
    });
  }
  return { chain };
}

// Used for `expect(page.getByRole(...)).toBeVisible()` — the expect() argument is a pure
// locator expression (no terminal action), so every step in its chain is a locator step.
function flattenToLocatorChain(node: ts.Expression, sourceFile: ts.SourceFile): ChainResult {
  if (!ts.isCallExpression(node)) return { chain: undefined, unsupportedStep: '' };
  const { steps, base } = flattenChain(node);
  if (!(ts.isIdentifier(base) && base.text === 'page')) {
    return { chain: undefined, unsupportedStep: '' };
  }
  return stepsToLocatorChain(steps, sourceFile);
}

function literalArgsToValues(
  args: readonly ts.Expression[],
  sourceFile: ts.SourceFile,
): LiteralArg[] {
  return args.map((arg) => nodeToLiteralArg(arg, sourceFile));
}

function nodeToLiteralArg(node: ts.Expression, sourceFile: ts.SourceFile): LiteralArg {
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
      value[prop.name.text] = nodeToLiteralArg(prop.initializer, sourceFile);
    }
    return { kind: 'object', value };
  }
  // Normalized identically to locator-ast.ts: a raw arg read back from a Prettier-formatted
  // component must compare equal to the same arg parsed straight out of the recording.
  return { kind: 'raw', text: rawExpressionText(node) };
}
