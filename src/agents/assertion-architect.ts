import path from 'node:path';
import ts from 'typescript';
import {
  classesOf,
  constructorAssignments,
  enclosingFunction,
  importsOf,
  indentAt,
  isAsync,
  isLocatorProperty,
  lineOf,
  memberName,
  parse,
  splice,
  walk,
  methodCalledOn,
} from './ast-utils';
import { isBaseFile, isPage } from './context';
import type { AgentContext, LocalAgent, LocalFinding } from './types';

// assertion-architect, local: reviews the assertions of one generated case — its spec, the case page
// object's workflow and the component methods that workflow drives — against the rules of
// .claude/agents/assertion-architect.md. It never invents an assertion: where the expected outcome
// cannot be derived from the code, it leaves the framework's TODO(assertion-architect) marker and the
// finding stays open. Fixes are limited to rewrites that keep the meaning exactly.
//
//   AA-001  no expect() reachable from the test                 blocking; TODO marker added
//   AA-002  incomplete assertion (no matcher, matcher not called, web-first matcher not awaited)
//           blocking; fix: add the missing `await`
//   AA-003  non-retrying check (`expect(await l.isVisible()).toBe(true)`, `expect(page.url())…`)
//           warning; fix: the equivalent web-first assertion
//   AA-004  assertion that can never fail (toBeTruthy/toBeDefined on a Locator)  warning
//   AA-005  hard-coded wait (waitForTimeout, setTimeout promise)  warning (removing it changes timing)
//   AA-006  the workflow ends in an action no assertion verifies   warning; TODO marker added
//   AA-007  visibility asserted right before acting on the same element (the action auto-waits)  info
//   AA-008  brittle assertion (classes, CSS, snapshots, long literal text, positional locator)  info
//   AA-009  an assert* method that asserts nothing                  blocking
//   AA-010  the converter dropped a recorded assertion             warning
//   AA-011  test.only left in the spec                             warning

const WEB_FIRST = new Set([
  'toBeAttached',
  'toBeChecked',
  'toBeDisabled',
  'toBeEditable',
  'toBeEmpty',
  'toBeEnabled',
  'toBeFocused',
  'toBeHidden',
  'toBeInViewport',
  'toBeVisible',
  'toContainText',
  'toHaveAccessibleDescription',
  'toHaveAccessibleName',
  'toHaveAttribute',
  'toHaveClass',
  'toHaveCount',
  'toHaveCSS',
  'toHaveId',
  'toHaveJSProperty',
  'toHaveRole',
  'toHaveScreenshot',
  'toHaveText',
  'toHaveTitle',
  'toHaveURL',
  'toHaveValue',
  'toHaveValues',
  'toPass',
]);
const BRITTLE = new Set([
  'toHaveClass',
  'toHaveCSS',
  'toMatchSnapshot',
  'toHaveScreenshot',
  'toMatchAriaSnapshot',
]);
const ACTIONS =
  /^(click|dblclick|fill|press|pressSequentially|type|check|uncheck|selectOption|hover|tap|setInputFiles|focus|clear)$/;
const ASSERTION_NAME = /^(assert|verify|expect|check|should)(?=[A-Z0-9_]|$)/;
const ASSERTION_WARNING = /assert|dropped|could not convert/i;
const TODO_TAG = 'TODO(assertion-architect)';

/** One function body that is part of the case: a test callback, a page or a component method. */
interface Unit {
  file: string;
  sf: ts.SourceFile;
  node: ts.FunctionLikeDeclaration;
  label: string;
  /** For component methods: the class, so `this.<locator>` can be resolved. */
  cls?: ts.ClassDeclaration;
}

interface ComponentInfo {
  file: string;
  sf: ts.SourceFile;
  cls: ts.ClassDeclaration;
  methods: Map<string, ts.MethodDeclaration>;
}

export const assertionArchitect: LocalAgent = {
  name: 'assertion-architect',
  async analyze(ctx) {
    const specPath = ctx.manifest.specPath;
    if (!specPath) return [];
    const specText = await ctx.read(specPath);
    if (specText === undefined) return [];
    const findings: LocalFinding[] = [];
    const specSf = parse(specText, specPath);

    // The case page object and the components it constructs.
    const pageFile = ctx.manifest.generatedFiles
      .map((f) => f.path)
      .find((f) => isPage(f) && !isBaseFile(f) && !/\/login\.page\.ts$/.test(f));
    const pageText = pageFile ? await ctx.read(pageFile) : undefined;
    const pageSf = pageText !== undefined && pageFile ? parse(pageText, pageFile) : undefined;
    const pageClass = pageSf ? classesOf(pageSf)[0] : undefined;
    const components = pageSf && pageFile ? await componentsOf(ctx, pageFile, pageSf) : new Map();
    const fields = pageSf ? componentFields(pageSf) : new Map<string, string>();

    // Test callbacks, and the page methods each one calls.
    const tests = testCallbacks(specSf);
    const units = new Map<string, Unit>();
    const addUnit = (unit: Unit) => units.set(`${unit.file}#${unit.node.getStart()}`, unit);
    const pageMethodsCalled = new Set<string>();
    const pageClassName = pageClass?.name?.text;
    const pageVariables = new Set<string>();
    walk(specSf, (node) => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer &&
        ts.isNewExpression(node.initializer) &&
        ts.isIdentifier(node.initializer.expression) &&
        node.initializer.expression.text === pageClassName
      ) {
        pageVariables.add(node.name.text);
      }
    });

    const reachable = new Map<ts.Node, Set<string>>(); // test -> unit keys it reaches
    for (const test of tests) {
      addUnit({ file: specPath, sf: specSf, node: test.callback, label: `test "${test.title}"` });
      const keys = new Set<string>([`${specPath}#${test.callback.getStart()}`]);
      const calledHere = new Set<string>();
      walk(test.callback, (node) => {
        const method = methodCalledOn(node, pageClassName, pageVariables);
        if (method) {
          calledHere.add(method);
          pageMethodsCalled.add(method);
        }
      });
      for (const name of calledHere) {
        const method = pageClass?.members.find(
          (m): m is ts.MethodDeclaration => ts.isMethodDeclaration(m) && memberName(m) === name,
        );
        if (!method || !pageFile || !pageSf) continue;
        const unit: Unit = {
          file: pageFile,
          sf: pageSf,
          node: method,
          label: `${pageClassName}.${name}()`,
        };
        addUnit(unit);
        keys.add(`${pageFile}#${method.getStart()}`);
        for (const reached of componentMethodsReached(method, fields, components)) {
          addUnit(reached);
          keys.add(`${reached.file}#${reached.node.getStart()}`);
        }
      }
      reachable.set(test.callback, keys);
    }

    const expectsIn = (unit: Unit) => expectUses(unit.node).length;

    // AA-001: a test that verifies nothing.
    for (const test of tests) {
      const reached = reachable.get(test.callback)!;
      const total = [...reached].reduce(
        (sum, key) => sum + (units.get(key) ? expectsIn(units.get(key)!) : 0),
        0,
      );
      if (total > 0) continue;
      const workflow = [...pageMethodsCalled].find((name) =>
        [...reached].some((key) => units.get(key)?.label === `${pageClassName}.${name}()`),
      );
      const fix =
        workflow && pageFile && pageClassName
          ? {
              file: pageFile,
              apply: (t: string) => addTodoToMethod(t, pageClassName, workflow, TODO_NO_ASSERTION),
            }
          : {
              file: specPath,
              apply: (t: string) => addTodoToTest(t, test.title, TODO_NO_ASSERTION),
            };
      findings.push({
        rule: 'AA-001',
        severity: 'blocking',
        resolution: 'open',
        file: specPath,
        line: lineOf(specSf, test.call),
        description: `Test "${test.title}" reaches no expect(): it proves only that the steps did not throw. A ${TODO_TAG} marker records where the outcome assertion belongs; no assertion was invented.`,
        fix,
        annotationOnly: true,
      });
    }

    // AA-002 / AA-003 / AA-004 / AA-008 over every expect() in the case's code.
    for (const unit of units.values()) {
      for (const use of expectUses(unit.node)) findings.push(...checkExpect(unit, use));
      findings.push(...checkWaits(unit));
    }

    // AA-006 / AA-007: the shape of the workflow.
    if (pageClass && pageFile && pageSf) {
      for (const name of pageMethodsCalled) {
        const method = pageClass.members.find(
          (m): m is ts.MethodDeclaration => ts.isMethodDeclaration(m) && memberName(m) === name,
        );
        if (!method?.body) continue;
        findings.push(
          ...checkWorkflow(pageFile, pageSf, pageClassName!, method, fields, components, findings),
        );
      }
    }
    for (const unit of units.values()) {
      if (unit.cls) findings.push(...visibleBeforeAction(unit));
    }

    // AA-009: assert* methods that assert nothing.
    for (const unit of units.values()) {
      if (!unit.cls || !ts.isMethodDeclaration(unit.node)) continue;
      const name = memberName(unit.node);
      if (!name || !ASSERTION_NAME.test(name)) continue;
      if (expectsIn(unit) > 0 || callsOwnMethod(unit.node)) continue;
      findings.push({
        rule: 'AA-009',
        severity: 'blocking',
        resolution: 'open',
        file: unit.file,
        line: lineOf(unit.sf, unit.node),
        description: `${unit.label} is named as an assertion but contains no expect(): it can never fail.`,
      });
    }

    // AA-010: assertions the converter could not carry over.
    for (const warning of ctx.manifest.converterWarnings.filter((w) => ASSERTION_WARNING.test(w))) {
      findings.push({
        rule: 'AA-010',
        severity: 'warning',
        resolution: 'open',
        file: pageFile ?? specPath,
        description: `The converter reported: ${warning}`,
      });
    }

    // AA-011: a focused test left behind.
    walk(specSf, (node) => {
      if (
        ts.isPropertyAccessExpression(node) &&
        node.name.text === 'only' &&
        /^test(\.describe)?$/.test(node.expression.getText(specSf))
      ) {
        findings.push({
          rule: 'AA-011',
          severity: 'warning',
          resolution: 'open',
          file: specPath,
          line: lineOf(specSf, node),
          description: `${node.getText(specSf)} is left in the spec: every other test is skipped (and CI forbids it).`,
        });
      }
    });
    return findings;
  },
};

const TODO_NO_ASSERTION = `${TODO_TAG}: Expected outcome unclear — nothing in this workflow verifies that it succeeded. Confirm what success looks like (a redirect, a heading, a confirmation message) before adding an outcome assertion here.`;
const TODO_FINAL_STEP = `${TODO_TAG}: The last step of this workflow is not verified by any assertion. Confirm the outcome it should produce before asserting it here.`;

// ---------------------------------------------------------------------------------------------
// Discovery

function testCallbacks(
  sf: ts.SourceFile,
): { title: string; call: ts.CallExpression; callback: ts.FunctionLikeDeclaration }[] {
  const out: { title: string; call: ts.CallExpression; callback: ts.FunctionLikeDeclaration }[] =
    [];
  walk(sf, (node) => {
    if (!ts.isCallExpression(node)) return;
    const callee = node.expression.getText(sf);
    if (!/^test(\.(only|skip|fixme|fail|slow))?$/.test(callee)) return;
    const title = node.arguments[0];
    const callback = node.arguments.find(
      (a): a is ts.ArrowFunction | ts.FunctionExpression =>
        ts.isArrowFunction(a) || ts.isFunctionExpression(a),
    );
    if (!callback || !title || !ts.isStringLiteralLike(title)) return;
    out.push({ title: title.text, call: node, callback });
  });
  return out;
}

/** Field -> component class, from `this.field = new XComponent(page)`. */
function componentFields(sf: ts.SourceFile): Map<string, string> {
  const fields = new Map<string, string>();
  walk(sf, (node) => {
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

async function componentsOf(
  ctx: AgentContext,
  pageFile: string,
  pageSf: ts.SourceFile,
): Promise<Map<string, ComponentInfo>> {
  const out = new Map<string, ComponentInfo>();
  for (const info of importsOf(pageSf)) {
    if (!info.specifier.startsWith('.') || !/component(\.js)?$/.test(info.specifier)) continue;
    const file = path.posix
      .normalize(path.posix.join(path.posix.dirname(pageFile), info.specifier))
      .replace(/\.js$/, '.ts');
    const text = await ctx.read(file);
    if (text === undefined) continue;
    const sf = parse(text, file);
    for (const n of info.named) {
      const cls = classesOf(sf).find((c) => c.name!.text === n.imported);
      if (!cls) continue;
      const methods = new Map<string, ts.MethodDeclaration>();
      for (const member of cls.members) {
        if (ts.isMethodDeclaration(member) && memberName(member))
          methods.set(memberName(member)!, member);
      }
      out.set(n.name, { file, sf, cls, methods });
    }
  }
  return out;
}

/** Component methods a page method calls through its fields, and the ones those call on `this`. */
function componentMethodsReached(
  pageMethod: ts.MethodDeclaration,
  fields: Map<string, string>,
  components: Map<string, ComponentInfo>,
): Unit[] {
  const units: Unit[] = [];
  const seen = new Set<ts.Node>();
  const queue: { component: ComponentInfo; className: string; method: ts.MethodDeclaration }[] = [];
  walk(pageMethod, (node) => {
    const call = fieldCall(node, fields);
    const component = call && components.get(call.className);
    const method = component?.methods.get(call!.method);
    if (component && method) queue.push({ component, className: call!.className, method });
  });
  while (queue.length > 0) {
    const { component, className, method } = queue.shift()!;
    if (seen.has(method)) continue;
    seen.add(method);
    units.push({
      file: component.file,
      sf: component.sf,
      node: method,
      label: `${className}.${memberName(method)}()`,
      cls: component.cls,
    });
    walk(method, (node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.expression.kind === ts.SyntaxKind.ThisKeyword
      ) {
        const next = component.methods.get(node.expression.name.text);
        if (next) queue.push({ component, className, method: next });
      }
    });
  }
  return units;
}

function fieldCall(
  node: ts.Node,
  fields: Map<string, string>,
): { className: string; method: string; call: ts.CallExpression } | undefined {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression))
    return undefined;
  const target = node.expression.expression;
  if (
    !ts.isPropertyAccessExpression(target) ||
    target.expression.kind !== ts.SyntaxKind.ThisKeyword
  ) {
    return undefined;
  }
  const className = fields.get(target.name.text);
  return className ? { className, method: node.expression.name.text, call: node } : undefined;
}

function callsOwnMethod(method: ts.MethodDeclaration): boolean {
  let calls = false;
  walk(method, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.kind === ts.SyntaxKind.ThisKeyword
    ) {
      calls = true;
    }
  });
  return calls;
}

// ---------------------------------------------------------------------------------------------
// expect() analysis

interface ExpectUse {
  expectCall: ts.CallExpression;
  /** Property names after `expect(...)`, e.g. ['not', 'toBeVisible']. */
  chain: string[];
  matcher?: string;
  matcherCall?: ts.CallExpression;
  negated: boolean;
  /** The outermost expression of the assertion. */
  outer: ts.Expression;
  awaited: boolean;
  /** The statement that is exactly this assertion, if it stands alone. */
  statement?: ts.ExpressionStatement;
}

function isExpectCallee(callee: ts.Expression): boolean {
  if (ts.isIdentifier(callee)) return callee.text === 'expect';
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === 'expect' &&
    callee.name.text === 'soft'
  );
}

function expectUses(root: ts.Node): ExpectUse[] {
  const out: ExpectUse[] = [];
  walk(root, (node) => {
    if (!ts.isCallExpression(node) || !isExpectCallee(node.expression)) return;
    const chain: string[] = [];
    let current: ts.Expression = node;
    let matcherCall: ts.CallExpression | undefined;
    while (ts.isPropertyAccessExpression(current.parent) && current.parent.expression === current) {
      chain.push(current.parent.name.text);
      current = current.parent;
      if (ts.isCallExpression(current.parent) && current.parent.expression === current) {
        matcherCall = current.parent;
        current = current.parent;
        break;
      }
    }
    const awaited = ts.isAwaitExpression(current.parent);
    const holder = awaited ? current.parent : current;
    out.push({
      expectCall: node,
      chain,
      matcher: matcherCall ? chain[chain.length - 1] : undefined,
      matcherCall,
      negated: chain.includes('not'),
      outer: current,
      awaited,
      statement: ts.isExpressionStatement(holder.parent) ? holder.parent : undefined,
    });
  });
  return out;
}

function checkExpect(unit: Unit, use: ExpectUse): LocalFinding[] {
  const out: LocalFinding[] = [];
  const { sf, file } = unit;
  const line = lineOf(sf, use.expectCall);
  const text = use.outer.getText(sf);
  const add = (finding: Omit<LocalFinding, 'resolution' | 'file' | 'line'>) =>
    out.push({ resolution: 'open', file, line, ...finding });

  if (use.chain.length === 0) {
    add({
      rule: 'AA-002',
      severity: 'blocking',
      description: `\`${text}\` in ${unit.label} has no matcher: it checks nothing.`,
    });
    return out;
  }
  if (!use.matcherCall) {
    add({
      rule: 'AA-002',
      severity: 'blocking',
      description: `\`${text}\` in ${unit.label} never calls its matcher: it checks nothing.`,
    });
    return out;
  }
  const matcher = use.matcher!;
  const subject = use.expectCall.arguments[0];

  if (WEB_FIRST.has(matcher) && !use.awaited && use.statement) {
    const asyncFn = isAsync(enclosingFunction(use.expectCall));
    const statementText = use.statement.getText(sf);
    add({
      rule: 'AA-002',
      severity: 'blocking',
      description: `\`${text}\` in ${unit.label} is not awaited: the test moves on without waiting for it, and its failure is lost.${asyncFn ? ' Added `await`.' : ''}`,
      ...(asyncFn ? { fix: { file, apply: (t: string) => addAwait(t, statementText) } } : {}),
    });
  }

  if (subject && use.statement) {
    const rewrite = webFirstRewrite(subject, use, sf);
    if (rewrite) {
      const statementText = use.statement.getText(sf);
      add({
        rule: 'AA-003',
        severity: 'warning',
        description: `\`${statementText}\` in ${unit.label} checks the state once, without retrying; rewritten as \`${rewrite}\`, which waits for it.`,
        fix: { file, apply: (t: string) => replaceStatement(t, statementText, rewrite) },
      });
    }
  }

  const locatorSubject = subject && isLocatorExpression(subject, unit, sf);
  if (
    locatorSubject &&
    (['toBeTruthy', 'toBeDefined'].includes(matcher) ||
      (use.negated && ['toBeNull', 'toBeUndefined', 'toBeFalsy'].includes(matcher)))
  ) {
    add({
      rule: 'AA-004',
      severity: 'warning',
      description: `\`${text}\` in ${unit.label} asserts that a Locator object exists, which is always true: it can never fail. Assert the element's state (e.g. toBeVisible) instead.`,
    });
  }

  if (BRITTLE.has(matcher)) {
    add({
      rule: 'AA-008',
      severity: 'info',
      description: `\`${text}\` in ${unit.label} uses ${matcher}, which pins implementation details; prefer the user-visible state.`,
    });
  }
  const literal = use.matcherCall.arguments[0];
  if (
    ['toHaveText', 'toBe', 'toEqual'].includes(matcher) &&
    literal &&
    ts.isStringLiteralLike(literal) &&
    literal.text.length >= 80
  ) {
    add({
      rule: 'AA-008',
      severity: 'info',
      description: `${unit.label} matches ${literal.text.length} characters of exact text; toContainText on the meaningful part survives copy edits.`,
    });
  }
  if (subject) {
    const target = locatorText(subject, unit) ?? subject.getText(sf);
    if (/\.(nth|first|last)\(/.test(target)) {
      add({
        rule: 'AA-008',
        severity: 'info',
        description: `\`${text}\` in ${unit.label} asserts on a positional locator (${target.replace(/\s+/g, ' ').slice(0, 90)}); it breaks when the order changes.`,
      });
    }
  }
  return out;
}

/** The initializer of `this.<locator>` when `subject` is one, else undefined. */
function locatorText(subject: ts.Expression, unit: Unit): string | undefined {
  if (
    !unit.cls ||
    !ts.isPropertyAccessExpression(subject) ||
    subject.expression.kind !== ts.SyntaxKind.ThisKeyword
  ) {
    return undefined;
  }
  return constructorAssignments(unit.cls).get(subject.name.text)?.expression.right.getText(unit.sf);
}

function isLocatorExpression(subject: ts.Expression, unit: Unit, sf: ts.SourceFile): boolean {
  if (ts.isAwaitExpression(subject)) return false;
  if (
    ts.isPropertyAccessExpression(subject) &&
    subject.expression.kind === ts.SyntaxKind.ThisKeyword &&
    unit.cls
  ) {
    return unit.cls.members.some(
      (m) => isLocatorProperty(m) && memberName(m) === subject.name.text,
    );
  }
  return (
    /\.(getBy\w+|locator)\(/.test(subject.getText(sf)) &&
    !/\)\s*\.\s*(is\w+|count|textContent|innerText|inputValue|getAttribute)\(/.test(
      subject.getText(sf),
    )
  );
}

const BOOLEAN_STATE: Record<string, [string, string]> = {
  isVisible: ['toBeVisible', 'toBeHidden'],
  isHidden: ['toBeHidden', 'toBeVisible'],
  isEnabled: ['toBeEnabled', 'toBeDisabled'],
  isDisabled: ['toBeDisabled', 'toBeEnabled'],
  isChecked: ['toBeChecked', 'not.toBeChecked'],
  isEditable: ['toBeEditable', 'not.toBeEditable'],
};

/** The web-first statement equivalent to a one-shot check, or undefined when there is none. */
function webFirstRewrite(
  subject: ts.Expression,
  use: ExpectUse,
  sf: ts.SourceFile,
): string | undefined {
  const matcher = use.matcher!;
  const args = use.matcherCall!.arguments.map((a) => a.getText(sf));
  const inner = ts.isAwaitExpression(subject) ? subject.expression : subject;
  if (!ts.isCallExpression(inner) || !ts.isPropertyAccessExpression(inner.expression))
    return undefined;
  const method = inner.expression.name.text;
  const receiver = inner.expression.expression.getText(sf);
  const callArgs = inner.arguments.map((a) => a.getText(sf));
  const soft = use.expectCall.expression.getText(sf) === 'expect.soft' ? 'expect.soft' : 'expect';
  const build = (target: string, matcherText: string) => `await ${soft}(${target}).${matcherText};`;

  if (BOOLEAN_STATE[method] && callArgs.length === 0 && ts.isAwaitExpression(subject)) {
    let value: boolean | undefined;
    if (matcher === 'toBeTruthy') value = true;
    else if (matcher === 'toBeFalsy') value = false;
    else if (
      ['toBe', 'toEqual', 'toStrictEqual'].includes(matcher) &&
      (args[0] === 'true' || args[0] === 'false')
    ) {
      value = args[0] === 'true';
    }
    if (value === undefined) return undefined;
    if (use.negated) value = !value;
    const [yes, no] = BOOLEAN_STATE[method]!;
    return build(receiver, `${value ? yes : no}()`);
  }
  if (!ts.isAwaitExpression(subject) && method !== 'url') return undefined;
  const not = use.negated ? 'not.' : '';
  const equality = ['toBe', 'toEqual', 'toStrictEqual'].includes(matcher) && args.length === 1;
  if (method === 'count' && callArgs.length === 0 && equality && !use.negated) {
    return build(receiver, `toHaveCount(${args[0]})`);
  }
  if ((method === 'textContent' || method === 'innerText') && callArgs.length === 0) {
    if (equality) return build(receiver, `${not}toHaveText(${args[0]})`);
    if (matcher === 'toContain' && args.length === 1)
      return build(receiver, `${not}toContainText(${args[0]})`);
  }
  if (method === 'inputValue' && callArgs.length === 0 && equality) {
    return build(receiver, `${not}toHaveValue(${args[0]})`);
  }
  if (method === 'getAttribute' && callArgs.length === 1 && equality) {
    return build(receiver, `${not}toHaveAttribute(${callArgs[0]}, ${args[0]})`);
  }
  if (method === 'url' && callArgs.length === 0 && equality && /(^|\.)page$/.test(receiver)) {
    return build(receiver, `${not}toHaveURL(${args[0]})`);
  }
  if (method === 'title' && callArgs.length === 0 && equality && /(^|\.)page$/.test(receiver)) {
    return build(receiver, `${not}toHaveTitle(${args[0]})`);
  }
  return undefined;
}

function checkWaits(unit: Unit): LocalFinding[] {
  const out: LocalFinding[] = [];
  walk(unit.node, (node) => {
    const hardWait =
      (ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'waitForTimeout') ||
      (ts.isNewExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'Promise' &&
        /\bsetTimeout\s*\(/.test(node.getText(unit.sf)));
    if (!hardWait) return;
    out.push({
      rule: 'AA-005',
      severity: 'warning',
      resolution: 'open',
      file: unit.file,
      line: lineOf(unit.sf, node),
      description: `${unit.label} waits a fixed time (\`${node.getText(unit.sf).replace(/\s+/g, ' ').slice(0, 80)}\`). Wait for the condition instead (a web-first assertion or the action's own auto-wait); not removed automatically, since that changes the timing.`,
    });
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// The workflow's shape

function checkWorkflow(
  file: string,
  sf: ts.SourceFile,
  className: string,
  method: ts.MethodDeclaration,
  fields: Map<string, string>,
  components: Map<string, ComponentInfo>,
  sofar: LocalFinding[],
): LocalFinding[] {
  const out: LocalFinding[] = [];
  const name = memberName(method)!;
  const steps = method.body!.statements.map((statement) =>
    classifyStep(statement, fields, components),
  );
  const lastAssertion = steps.lastIndexOf('assertion');
  const lastAction = steps.lastIndexOf('action');
  const markedAlready = sofar.some((f) => f.rule === 'AA-001' && f.file !== undefined);
  if (lastAction > lastAssertion && lastAssertion >= 0 && !markedAlready) {
    const step = method.body!.statements[lastAction]!;
    out.push({
      rule: 'AA-006',
      severity: 'warning',
      resolution: 'open',
      file,
      line: lineOf(sf, step),
      description: `${className}.${name}() ends with \`${step.getText(sf).replace(/\s+/g, ' ').slice(0, 80)}\`, which no assertion verifies. A ${TODO_TAG} marker records it; no assertion was invented.`,
      fix: { file, apply: (t) => addTodoToMethod(t, className, name, TODO_FINAL_STEP) },
      annotationOnly: true,
    });
  }

  // AA-007 across the workflow: an assert*-only-visibility call right before an action on that element.
  const statements = method.body!.statements;
  for (let i = 0; i + 1 < statements.length; i += 1) {
    const first = stepCall(statements[i]!, fields, components);
    const second = stepCall(statements[i + 1]!, fields, components);
    if (!first || !second || first.component !== second.component) continue;
    const checked = visibilityOnly(first.method);
    const acted = firstActionTarget(second.method);
    if (checked && acted && checked.has(acted)) {
      out.push({
        rule: 'AA-007',
        severity: 'info',
        resolution: 'open',
        file,
        line: lineOf(sf, statements[i]!),
        description: `${className}.${name}() asserts ${acted} is visible right before ${memberName(second.method)}() acts on it; the action already waits for that. Not removed (assertions are never deleted automatically).`,
      });
    }
  }
  return out;
}

function stepCall(
  statement: ts.Statement,
  fields: Map<string, string>,
  components: Map<string, ComponentInfo>,
): { component: ComponentInfo; method: ts.MethodDeclaration } | undefined {
  if (!ts.isExpressionStatement(statement)) return undefined;
  const expression = ts.isAwaitExpression(statement.expression)
    ? statement.expression.expression
    : statement.expression;
  const call = fieldCall(expression, fields);
  const component = call && components.get(call.className);
  const method = component?.methods.get(call!.method);
  return component && method ? { component, method } : undefined;
}

function classifyStep(
  statement: ts.Statement,
  fields: Map<string, string>,
  components: Map<string, ComponentInfo>,
): 'assertion' | 'action' | 'other' {
  if (expectUses(statement).length > 0) return 'assertion';
  const step = stepCall(statement, fields, components);
  if (!step) return 'other';
  const name = memberName(step.method) ?? '';
  if (ASSERTION_NAME.test(name) || expectUses(step.method).length > 0) return 'assertion';
  return 'action';
}

/** The locators a method only asserts visible, when that is all it does. */
function visibilityOnly(method: ts.MethodDeclaration): Set<string> | undefined {
  const statements = method.body?.statements ?? ts.factory.createNodeArray();
  if (statements.length === 0) return undefined;
  const names = new Set<string>();
  for (const statement of statements) {
    const uses = expectUses(statement);
    if (uses.length !== 1 || uses[0]!.matcher !== 'toBeVisible' || uses[0]!.negated)
      return undefined;
    const subject = uses[0]!.expectCall.arguments[0];
    if (
      !subject ||
      !ts.isPropertyAccessExpression(subject) ||
      subject.expression.kind !== ts.SyntaxKind.ThisKeyword
    ) {
      return undefined;
    }
    names.add(subject.name.text);
  }
  return names;
}

/** `this.<locator>` the method's first statement acts on (click, fill, …). */
function firstActionTarget(method: ts.MethodDeclaration): string | undefined {
  const first = method.body?.statements[0];
  if (!first || !ts.isExpressionStatement(first)) return undefined;
  const expression = ts.isAwaitExpression(first.expression)
    ? first.expression.expression
    : first.expression;
  if (!ts.isCallExpression(expression) || !ts.isPropertyAccessExpression(expression.expression))
    return undefined;
  if (!ACTIONS.test(expression.expression.name.text)) return undefined;
  const target = expression.expression.expression;
  return ts.isPropertyAccessExpression(target) &&
    target.expression.kind === ts.SyntaxKind.ThisKeyword
    ? target.name.text
    : undefined;
}

/** AA-007 inside one component method: `await expect(this.x).toBeVisible(); await this.x.click();` */
function visibleBeforeAction(unit: Unit): LocalFinding[] {
  const out: LocalFinding[] = [];
  const body = (unit.node as ts.MethodDeclaration).body;
  if (!body) return out;
  const statements = body.statements;
  for (let i = 0; i + 1 < statements.length; i += 1) {
    const uses = expectUses(statements[i]!);
    const subject =
      uses.length === 1 && uses[0]!.matcher === 'toBeVisible' && !uses[0]!.negated
        ? uses[0]!.expectCall.arguments[0]
        : undefined;
    if (
      !subject ||
      !ts.isPropertyAccessExpression(subject) ||
      subject.expression.kind !== ts.SyntaxKind.ThisKeyword
    )
      continue;
    const next = statements[i + 1]!;
    if (!ts.isExpressionStatement(next)) continue;
    const expression = ts.isAwaitExpression(next.expression)
      ? next.expression.expression
      : next.expression;
    if (
      ts.isCallExpression(expression) &&
      ts.isPropertyAccessExpression(expression.expression) &&
      ACTIONS.test(expression.expression.name.text) &&
      expression.expression.expression.getText(unit.sf) === subject.getText(unit.sf)
    ) {
      out.push({
        rule: 'AA-007',
        severity: 'info',
        resolution: 'open',
        file: unit.file,
        line: lineOf(unit.sf, statements[i]!),
        description: `${unit.label} asserts ${subject.getText(unit.sf)} is visible right before acting on it; the action already waits for that. Not removed (assertions are never deleted automatically).`,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Fixes

function findStatement(text: string, statementText: string): ts.ExpressionStatement | undefined {
  let found: ts.ExpressionStatement | undefined;
  walk(parse(text), (node) => {
    if (!found && ts.isExpressionStatement(node) && node.getText() === statementText) found = node;
  });
  return found;
}

function addAwait(text: string, statementText: string): string | undefined {
  const statement = findStatement(text, statementText);
  if (!statement || ts.isAwaitExpression(statement.expression)) return undefined;
  const start = statement.getStart();
  return splice(text, start, start, 'await ');
}

function replaceStatement(
  text: string,
  statementText: string,
  replacement: string,
): string | undefined {
  const statement = findStatement(text, statementText);
  if (!statement) return undefined;
  return splice(text, statement.getStart(), statement.getEnd(), replacement);
}

function commentLines(message: string, indent: string): string {
  const lines: string[] = [];
  let current = '';
  for (const word of message.split(/\s+/)) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && indent.length + 3 + candidate.length > 100) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines.map((line) => `${indent}// ${line}`).join('\n');
}

function insertTodo(text: string, body: ts.Block, message: string): string | undefined {
  if (body.getText().includes(TODO_TAG)) return undefined;
  const last = body.statements[body.statements.length - 1];
  const indent = last ? indentAt(text, last.getStart()) : `${indentAt(text, body.getStart())}  `;
  const at = last ? last.getEnd() : body.getStart() + 1;
  return splice(text, at, at, `\n${commentLines(message, indent)}`);
}

export function addTodoToMethod(
  text: string,
  className: string,
  methodName: string,
  message: string,
): string | undefined {
  const cls = classesOf(parse(text)).find((c) => c.name!.text === className);
  const method = cls?.members.find(
    (m): m is ts.MethodDeclaration => ts.isMethodDeclaration(m) && memberName(m) === methodName,
  );
  return method?.body ? insertTodo(text, method.body, message) : undefined;
}

function addTodoToTest(text: string, title: string, message: string): string | undefined {
  const test = testCallbacks(parse(text)).find((t) => t.title === title);
  const body = test?.callback.body;
  return body && ts.isBlock(body) ? insertTodo(text, body, message) : undefined;
}
