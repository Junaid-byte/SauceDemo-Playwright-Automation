import ts from 'typescript';
import { triageDuplication, type DuplicateGroup } from '../core/dedup-analysis';
import {
  classesOf,
  constructorAssignments,
  escapeRegExp,
  isLocatorProperty,
  memberName,
  parse,
  removeNode,
  splice,
  walk,
} from './ast-utils';
import type { AgentContext, Fix, LocalAgent, LocalFinding } from './types';

// dedup-guardian, local. Detection is the deterministic triage (src/core/dedup-analysis.ts) over the
// dedup report and every component, the rules of .claude/agents/dedup-guardian.md:
//
//   DG-001  finding of the dedup report                  DG-005  same method body as another component
//   DG-002  one class declares the same locator twice    DG-006  raw locator call in the spec/page object
//   DG-003  one class has methods with identical bodies  DG-007  converter reused a member on name alone
//   DG-004  numeric-suffix sibling (`search2` beside `search`)
//
// The safe fixes, for DG-002 and DG-003 inside one class only:
//   - remove a copy nothing references (with its JSDoc and its constructor assignment);
//   - re-point the references to the kept copy and then remove it, when every reference is inside the
//     class itself or in a file this generation wrote (a case page object driving the component).
// Moving a member between components, or deciding which of two *different* members is right, is an
// architectural decision: reported, never done here (pom-architect review required).

export const dedupGuardian: LocalAgent = {
  name: 'dedup-guardian',
  async analyze(ctx) {
    const triage = await triageDuplication(ctx.manifest, ctx.dir, ctx.root);
    const groups = new Map(triage.groups.map((g) => [g.key, g]));
    const project = await ctx.project();
    const findings: LocalFinding[] = [];
    for (const { key, ...finding } of triage.findings) {
      const group = groups.get(key);
      // A group a former review judged acceptable (now info) is left exactly as it is.
      const fix =
        group && finding.severity === 'blocking' ? planGroupFix(ctx, group, project) : undefined;
      findings.push({
        ...finding,
        rule: finding.rule ?? 'DG-001',
        ...(fix ? { fix: fix.fixes, description: `${finding.description} ${fix.summary}` } : {}),
      });
    }
    return findings;
  },
};

interface PlannedGroupFix {
  fixes: Fix[];
  summary: string;
}

/** `.name` references (for a method: `.name(` calls) in one text. */
function referenceCount(text: string, name: string, method: boolean): number {
  const pattern = method ? `\\.${escapeRegExp(name)}\\s*\\(` : `\\.${escapeRegExp(name)}\\b`;
  return [...text.matchAll(new RegExp(pattern, 'g'))].length;
}

function planGroupFix(
  ctx: AgentContext,
  group: DuplicateGroup,
  project: Map<string, string>,
): PlannedGroupFix | undefined {
  const classText = project.get(group.file);
  if (classText === undefined) return undefined;
  const method = group.kind === 'same-method';
  // A locator's own constructor assignment (`this.x = …`) is one `.x` in its class file.
  const selfReferences = method ? 0 : 1;

  const references = new Map<string, { inClass: number; elsewhere: Map<string, number> }>();
  for (const name of group.names) {
    const elsewhere = new Map<string, number>();
    for (const [file, text] of project) {
      if (file === group.file) continue;
      const count = referenceCount(text, name, method);
      if (count > 0) elsewhere.set(file, count);
    }
    references.set(name, {
      inClass: referenceCount(classText, name, method) - selfReferences,
      elsewhere,
    });
  }
  const total = (name: string) => {
    const r = references.get(name)!;
    return r.inClass + [...r.elsewhere.values()].reduce((a, b) => a + b, 0);
  };

  // Keep the copy used most widely (outside the class first); ties keep the first declared.
  const ranked = [...group.names].sort(
    (a, b) =>
      references.get(b)!.elsewhere.size - references.get(a)!.elsewhere.size ||
      total(b) - total(a) ||
      group.names.indexOf(a) - group.names.indexOf(b),
  );
  const kept = ranked[0]!;
  const drop = ranked.slice(1);
  // Every reference to a dropped copy must be somewhere this fix can re-point safely.
  for (const name of drop) {
    for (const file of references.get(name)!.elsewhere.keys()) {
      if (!ctx.runFiles.has(file) || !/^src\/pom\/pages\//.test(file)) return undefined;
    }
  }

  const fixes: Fix[] = [];
  const otherFiles = new Set(drop.flatMap((name) => [...references.get(name)!.elsewhere.keys()]));
  for (const file of otherFiles) {
    fixes.push({
      file,
      apply: (text) => repointInPage(text, group.className, drop, kept),
    });
  }
  fixes.push({
    file: group.file,
    apply: (text) => removeCopies(text, group, drop, kept),
  });
  const what = method ? 'method' : 'locator';
  const repointed = drop.filter((name) => total(name) > 0);
  return {
    fixes,
    summary:
      `Kept ${group.className}.${kept}; removed the duplicate ${what}(s) ${drop.join(', ')}` +
      (repointed.length > 0 ? `, re-pointing their references to ${kept}.` : ' (unreferenced).'),
  };
}

/** In the component: `this.<dropped>` -> `this.<kept>`, then remove each dropped member. */
function removeCopies(
  text: string,
  group: DuplicateGroup,
  drop: string[],
  kept: string,
): string | undefined {
  let out = renameThisReferences(text, group.className, drop, kept, group.kind === 'same-locator');
  for (const name of drop) {
    const sf = parse(out);
    const cls = classesOf(sf).find((c) => c.name!.text === group.className);
    if (!cls) return undefined;
    const member = cls.members.find(
      (m) =>
        memberName(m) === name &&
        (group.kind === 'same-method' ? ts.isMethodDeclaration(m) : isLocatorProperty(m)),
    );
    if (!member) return undefined;
    // Remove later text first so earlier positions stay valid.
    const pieces: ts.Node[] = [member];
    if (group.kind === 'same-locator') {
      const assignment = constructorAssignments(cls).get(name);
      if (!assignment) return undefined;
      pieces.push(assignment);
    }
    for (const node of pieces.sort((a, b) => b.getStart() - a.getStart())) {
      out = removeNode(out, node);
    }
  }
  return out === text ? undefined : out;
}

/** Renames `this.<from>` reads (and calls) inside the class, leaving its declarations alone. */
function renameThisReferences(
  text: string,
  className: string,
  from: string[],
  to: string,
  locator: boolean,
): string {
  const sf = parse(text);
  const cls = classesOf(sf).find((c) => c.name!.text === className);
  if (!cls) return text;
  const assignments = locator ? constructorAssignments(cls) : new Map();
  const edits: { start: number; end: number }[] = [];
  walk(cls, (node) => {
    if (
      !ts.isPropertyAccessExpression(node) ||
      node.expression.kind !== ts.SyntaxKind.ThisKeyword ||
      !from.includes(node.name.text)
    ) {
      return;
    }
    // The dropped locator's own `this.x = …` is removed with it, not renamed.
    const assignment = assignments.get(node.name.text);
    if (assignment && assignment.expression.left === node) return;
    edits.push({ start: node.name.getStart(), end: node.name.getEnd() });
  });
  let out = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    out = splice(out, edit.start, edit.end, to);
  }
  return out;
}

/** In a case page object: `this.<field>.<dropped>` -> `this.<field>.<kept>` for fields of the class. */
function repointInPage(
  text: string,
  className: string,
  drop: string[],
  kept: string,
): string | undefined {
  const sf = parse(text);
  const fields = new Set<string>();
  walk(sf, (node) => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      node.left.expression.kind === ts.SyntaxKind.ThisKeyword &&
      ts.isNewExpression(node.right) &&
      ts.isIdentifier(node.right.expression) &&
      node.right.expression.text === className
    ) {
      fields.add(node.left.name.text);
    }
  });
  const edits: { start: number; end: number }[] = [];
  walk(sf, (node) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      drop.includes(node.name.text) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.kind === ts.SyntaxKind.ThisKeyword &&
      fields.has(node.expression.name.text)
    ) {
      edits.push({ start: node.name.getStart(), end: node.name.getEnd() });
    }
  });
  if (edits.length === 0) return undefined;
  let out = text;
  for (const edit of edits.sort((a, b) => b.start - a.start))
    out = splice(out, edit.start, edit.end, kept);
  return out;
}
