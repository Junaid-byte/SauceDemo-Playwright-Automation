import ts from 'typescript';
import { chainSignature } from './locator-ast';
import { uniqueName } from './naming';
import type { ActionKind, LocatorStep, RecordedAction } from './types';

// Decides when a recorded step may reuse a member a component already has.
//
// The rule is content, never name. Names are derived from accessible text, so different elements
// routinely derive the same one: the second and third "View" buttons on a product list both give
// `view()`. Reusing on the name alone makes the generated test click whichever element got there
// first, which still compiles, still runs, and tests something nobody recorded.

// `press` is deliberately absent: its argument is a key name ('Tab', 'Enter'), not test data.
// Parameterizing it pushes a keystroke up into the spec as if it were a credential.
export const PARAMETERIZABLE_KINDS = new Set<ActionKind>(['fill', 'type', 'selectOption']);

/**
 * Identity of a run of recorded steps, shared by the converter and dedup so both mean the same thing
 * by "the same method". A typed value is left out because it becomes a method parameter. Everything
 * else that ends up in the method body counts: which key was pressed, which matcher was used and
 * with what expectation, and whether it was negated.
 */
export function stepsSignature(steps: RecordedAction[]): string {
  return JSON.stringify(
    steps.map((step) => {
      const isParameter =
        PARAMETERIZABLE_KINDS.has(step.kind) && step.actionArgs[0]?.kind === 'string';
      return [
        step.kind,
        step.locatorChain,
        isParameter ? null : step.actionArgs,
        step.matcher ?? null,
        !!step.negated,
      ];
    }),
  );
}

// Serializes a node by structure, so quotes, wrapping, trailing commas and comments don't count as
// differences: one side has been through Prettier and the other was rendered a moment ago.
// Parameters are numbered by position because their names carry no behavior.
function canonical(node: ts.Node, params: Map<string, string>, sourceFile: ts.SourceFile): string {
  if (ts.isIdentifier(node)) return params.get(node.text) ?? node.text;
  if (ts.isStringLiteralLike(node)) return JSON.stringify(node.text);
  // A property name is never a reference to a parameter, even when the two are spelled alike
  // (`this.email.fill(email)`), so it must not go through the substitution above.
  if (ts.isPropertyAccessExpression(node)) {
    const dot = node.questionDotToken ? '?.' : '.';
    return `${canonical(node.expression, params, sourceFile)}${dot}${node.name.text}`;
  }
  if (ts.isPropertyAssignment(node)) {
    const name =
      ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)
        ? node.name.text
        : node.name.getText(sourceFile);
    return `${name}:${canonical(node.initializer, params, sourceFile)}`;
  }

  const children: string[] = [];
  ts.forEachChild(node, (child) => {
    children.push(canonical(child, params, sourceFile));
  });
  // The operator of a unary expression is a field rather than a child node.
  const operator =
    ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)
      ? `#${node.operator}`
      : '';
  if (children.length === 0) return `${node.kind}${operator}:${node.getText(sourceFile)}`;
  return `${node.kind}${operator}(${children.join(',')})`;
}

export interface MethodShape {
  paramCount: number;
  fingerprint: string;
  /** False for private/protected/static methods, which a page object could not call. */
  callable: boolean;
}

function shapeOf(method: ts.MethodDeclaration, sourceFile: ts.SourceFile): MethodShape {
  const params = new Map<string, string>();
  method.parameters.forEach((parameter, i) => {
    if (ts.isIdentifier(parameter.name)) params.set(parameter.name.text, `$${i}`);
  });
  const body = method.body ? canonical(method.body, params, sourceFile) : '';
  const hidden = new Set([
    ts.SyntaxKind.PrivateKeyword,
    ts.SyntaxKind.ProtectedKeyword,
    ts.SyntaxKind.StaticKeyword,
  ]);
  return {
    paramCount: method.parameters.length,
    fingerprint: `${method.parameters.length}|${body}`,
    callable: !method.modifiers?.some((modifier) => hidden.has(modifier.kind)),
  };
}

/** Every method `className` declares in `source`, by name. Empty when the class isn't there. */
export function methodShapesByName(source: string, className: string): Map<string, MethodShape> {
  const sourceFile = ts.createSourceFile('component.ts', source, ts.ScriptTarget.ES2022, true);
  const shapes = new Map<string, MethodShape>();
  ts.forEachChild(sourceFile, (node) => {
    if (!ts.isClassDeclaration(node) || node.name?.text !== className) return;
    for (const member of node.members) {
      if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name)) {
        shapes.set(member.name.text, shapeOf(member, sourceFile));
      }
    }
  });
  return shapes;
}

/** What this case's previous conversion called each member of one component, keyed by content. */
export interface PriorMemberNames {
  /** stepsSignature -> method name */
  methods: Map<string, string>;
  /** chainSignature -> property name */
  locators: Map<string, string>;
}

/**
 * Names the methods of one component over one conversion. First match wins:
 *  1. a method with the same body, on disk or already rendered in this run;
 *  2. the method this same case used for these same steps last time. That keeps a method someone has
 *     since edited by hand (stronger assertions, say) instead of adding the raw version beside it;
 *  3. a new method, numbered if the natural name is taken.
 */
export class MethodNamer {
  private readonly taken: Set<string>;
  private readonly namesByFingerprint = new Map<string, string[]>();

  constructor(
    private readonly existing: Map<string, MethodShape>,
    reservedNames: Iterable<string>,
    private readonly prior: Map<string, string>,
  ) {
    this.taken = new Set([...reservedNames, ...existing.keys()]);
    for (const [name, shape] of existing) {
      if (shape.callable) this.remember(shape.fingerprint, name);
    }
  }

  resolve(
    baseName: string,
    render: (name: string) => string,
    signature?: string,
  ): { name: string; reused: boolean; code: string } {
    const { fingerprint, paramCount } = this.shapeOfRendered(render('rendered'));

    const sameBody = this.namesByFingerprint.get(fingerprint);
    if (sameBody) {
      const name = sameBody.includes(baseName) ? baseName : sameBody[0]!;
      return { name, reused: true, code: render(name) };
    }

    const priorName = signature === undefined ? undefined : this.prior.get(signature);
    const priorShape = priorName === undefined ? undefined : this.existing.get(priorName);
    if (priorName && priorShape?.callable && priorShape.paramCount === paramCount) {
      return { name: priorName, reused: true, code: render(priorName) };
    }

    const name = uniqueName(baseName, this.taken);
    this.taken.add(name);
    this.remember(fingerprint, name);
    return { name, reused: false, code: render(name) };
  }

  private remember(fingerprint: string, name: string): void {
    this.namesByFingerprint.set(fingerprint, [
      ...(this.namesByFingerprint.get(fingerprint) ?? []),
      name,
    ]);
  }

  private shapeOfRendered(code: string): MethodShape {
    const shape = methodShapesByName(`class Rendered {\n${code}\n}`, 'Rendered').get('rendered');
    if (!shape) throw new Error(`Generated method could not be parsed back:\n${code}`);
    return shape;
  }
}

export interface LocatorNameContext {
  /** Every property the component declares. */
  declaredNames: Set<string>;
  /** The subset whose constructor assignment could be read back into a chain. */
  chainsByName: Map<string, LocatorStep[]>;
  /** chainSignature -> property name, from this case's previous conversion of this component. */
  prior: Map<string, string>;
}

/**
 * The existing property a recorded chain may reuse, or undefined when it needs its own. A property
 * known to hold a *different* chain is never matched on name. `byNameOnly` marks the one guess that
 * remains: a property of that name exists but its declaration can't be read (it is scoped from
 * another property, for example), so the caller must tell the user to check it.
 */
export function findReusableLocator(
  chain: LocatorStep[],
  baseName: string,
  context: LocatorNameContext,
): { name: string; byNameOnly: boolean } | undefined {
  const signature = chainSignature(chain);

  const sameChain = [...context.chainsByName]
    .filter(([, existing]) => chainSignature(existing) === signature)
    .map(([name]) => name);
  if (sameChain.length > 0) {
    return {
      name: sameChain.includes(baseName) ? baseName : sameChain[0]!,
      byNameOnly: false,
    };
  }

  const priorName = context.prior.get(signature);
  if (priorName && context.declaredNames.has(priorName)) {
    return { name: priorName, byNameOnly: false };
  }

  if (context.declaredNames.has(baseName) && !context.chainsByName.has(baseName)) {
    return { name: baseName, byNameOnly: true };
  }
  return undefined;
}
