import path from 'node:path';
import ts from 'typescript';
import { locatorDoc } from '../core/doc-comments';
import {
  classesOf,
  constructorAssignments,
  constructorOf,
  hasJsDoc,
  importsOf,
  indentAt,
  isLocatorProperty,
  lineOf,
  memberName,
  parse,
  propertyReferenceCount,
  splice,
  walk,
  constructs,
  methodCalledOn,
} from './ast-utils';
import { caseFiles, isBaseFile, isComponent, isPage, membersInScope } from './context';
import type { AgentContext, LocalAgent, LocalFinding } from './types';

// pom-architect, local: checks the case's page object, components and spec against the quality gates
// of .claude/agents/pom-architect.md (the authority on POM architecture). It validates; it does not
// restructure working classes. Fixes are limited to edits with one correct answer, and to files this
// generation created, so a shared component another case relies on is never reshaped.
//
//   PA-001  component does not extend BaseComponent                    blocking
//   PA-002  page object extends a class, or declares Locator members     blocking
//   PA-003  locator not `readonly`, or not built in the constructor from `page`   fix (created files)
//   PA-004  locator / method without its JSDoc block            fix for locators (generator text)
//   PA-005  recorder-echo, numeric-suffix or data-baked member name       warning
//   PA-006  absolute URL in goto()                                        warning
//   PA-007  .nth() stacked on .filter()                                   warning
//   PA-008  spec <-> case page object relationship                         blocking
//   PA-009  locator declared but never used                               warning
//   PA-010  a page object or component registered in a fixture            blocking

export const pomArchitect: LocalAgent = {
  name: 'pom-architect',
  async analyze(ctx) {
    const findings: LocalFinding[] = [];
    for (const file of caseFiles(ctx)) {
      if (!(isComponent(file) || isPage(file)) || isBaseFile(file)) continue;
      const text = await ctx.read(file);
      if (text === undefined) continue;
      findings.push(...(await checkClassFile(ctx, file, text)));
    }
    findings.push(...(await checkSpecRelationship(ctx)));
    findings.push(...(await checkFixtures(ctx)));
    return findings;
  },
};

// `divLocator`, `typeLocator`, `locator211`, `nth3AdidasOriginal…`, `divMarketingSources`.
const RECORDER_ECHO =
  /^(div|span|type|locator|element)(Locator|Element|\d+)?$|^nth\d+|^locator\d+|^(div|span)[A-Z]/;

/**
 * Why a member name breaks the naming rules. A numeric suffix whose base name is also a member is
 * left to dedup-guardian (DG-004), which owns that pair, so it is not reported twice.
 */
function nameProblems(name: string, siblings: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  if (RECORDER_ECHO.test(name)) {
    problems.push('it echoes the recorder call instead of naming the element');
  }
  const suffix = /^(.*[A-Za-z])\d+$/.exec(name);
  if (suffix && !/^h[1-6]$/i.test(name) && !siblings.has(suffix[1]!)) {
    problems.push('it has a numeric suffix instead of a descriptive name');
  }
  if (/\d{3,}/.test(name)) problems.push('it bakes test data (a number) into a permanent name');
  return problems;
}

async function checkClassFile(
  ctx: AgentContext,
  file: string,
  text: string,
): Promise<LocalFinding[]> {
  const out: LocalFinding[] = [];
  const sf = parse(text, file);
  const created = ctx.createdFiles.has(file);
  const inScope = membersInScope(ctx, file);
  const covers = (name: string | undefined) => !!name && (!inScope || inScope.has(name));
  const add = (finding: Omit<LocalFinding, 'resolution' | 'file'>) =>
    out.push({ resolution: 'open', file, ...finding });
  const project = await ctx.project();

  for (const cls of classesOf(sf)) {
    const className = cls.name!.text;
    const heritage = cls.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword);
    const base = heritage?.types[0]?.expression.getText(sf);

    if (isComponent(file) && base !== 'BaseComponent') {
      add({
        rule: 'PA-001',
        severity: 'blocking',
        line: lineOf(sf, cls),
        description: `${className} ${base ? `extends ${base}` : 'extends nothing'}; every component extends BaseComponent.`,
      });
    }
    if (isPage(file)) {
      if (base) {
        add({
          rule: 'PA-002',
          severity: 'blocking',
          line: lineOf(sf, cls),
          description: `${className} extends ${base}; a case page object extends nothing and delegates to its components.`,
        });
      }
      for (const member of cls.members.filter(isLocatorProperty)) {
        add({
          rule: 'PA-002',
          severity: 'blocking',
          line: lineOf(sf, member),
          description: `${className}.${memberName(member)} is a Locator on a page object; locators live on the component.`,
        });
      }
    }

    const siblings = new Set(cls.members.map(memberName).filter((n): n is string => !!n));
    const assignments = constructorAssignments(cls);
    const ctor = constructorOf(cls);
    const pageParam = ctor?.parameters.find(
      (p) => ts.isIdentifier(p.name) && p.name.text === 'page',
    );

    for (const member of cls.members) {
      const name = memberName(member);
      if (!name || !covers(name)) continue;
      const line = lineOf(sf, member);

      if (isLocatorProperty(member) && isComponent(file)) {
        const readonly = ts
          .getModifiers(member)
          ?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword);
        if (!readonly) {
          const reassigned = new RegExp(`this\\.${name}\\s*=[^=]`, 'g');
          const safe = created && [...text.matchAll(reassigned)].length <= 1;
          add({
            rule: 'PA-003',
            severity: 'warning',
            line,
            description: `${className}.${name} is a Locator but not readonly.${safe ? ' Marked readonly.' : ''}`,
            ...(safe
              ? { fix: { file, apply: (t: string) => makeReadonly(t, className, name) } }
              : {}),
          });
        }
        const assignment = assignments.get(name);
        if (!assignment) {
          add({
            rule: 'PA-003',
            severity: 'warning',
            line,
            description: `${className}.${name} is not built in the constructor (\`this.${name} = page.…\`), the shape the converter and the locator healer read back.`,
          });
        } else if (/^this\s*\.\s*page\s*\./.test(assignment.expression.right.getText(sf))) {
          add({
            rule: 'PA-003',
            severity: 'warning',
            line: lineOf(sf, assignment),
            description: `${className}.${name} is built from \`this.page\`; it must be built from the \`page\` constructor parameter.${created && pageParam ? ' Rewritten.' : ''}`,
            ...(created && pageParam
              ? { fix: { file, apply: (t: string) => useConstructorPage(t, className, name) } }
              : {}),
          });
        }
        if (!hasJsDoc(member)) {
          add({
            rule: 'PA-004',
            severity: 'warning',
            line,
            description: `${className}.${name} has no JSDoc block; added the generator's "Returns the locator helper for … Locator." comment.`,
            fix: { file, apply: (t) => addLocatorDoc(t, className, name) },
          });
        }
        const initializer = assignment?.expression.right.getText(sf) ?? '';
        if (/\.filter\([\s\S]*\)\s*\.nth\(/.test(initializer)) {
          add({
            rule: 'PA-007',
            severity: 'warning',
            line: assignment ? lineOf(sf, assignment) : line,
            description: `${className}.${name} stacks .nth() on .filter(): it breaks silently when order changes. Narrow the filter instead.`,
          });
        }
        const references =
          [...project].reduce(
            (sum, [other, otherText]) =>
              sum + (other === file ? 0 : propertyReferenceCount(otherText, name)),
            0,
          ) +
          propertyReferenceCount(text, name) -
          (assignment ? 1 : 0);
        if (references <= 0) {
          add({
            rule: 'PA-009',
            severity: 'warning',
            line,
            description: `${className}.${name} is declared but never used.`,
          });
        }
      }

      if (ts.isMethodDeclaration(member) && !hasJsDoc(member)) {
        add({
          rule: 'PA-004',
          severity: 'warning',
          line,
          description: `${className}.${name}() has no JSDoc block describing what it does.`,
        });
      }

      if (isLocatorProperty(member) || ts.isMethodDeclaration(member)) {
        const problems = nameProblems(name, siblings);
        if (problems.length > 0) {
          add({
            rule: 'PA-005',
            severity: 'warning',
            line,
            description: `${className}.${name}: ${problems.join('; ')}.`,
          });
        }
      }

      if (ts.isMethodDeclaration(member)) {
        walk(member, (node) => {
          if (
            ts.isCallExpression(node) &&
            ts.isPropertyAccessExpression(node.expression) &&
            node.expression.name.text === 'goto' &&
            node.arguments[0] &&
            ts.isStringLiteralLike(node.arguments[0]) &&
            /^https?:\/\//.test(node.arguments[0].text)
          ) {
            add({
              rule: 'PA-006',
              severity: 'warning',
              line: lineOf(sf, node),
              description: `${className}.${name}() opens an absolute URL (${node.arguments[0].text}); pass a path relative to baseURL.`,
            });
          }
        });
      }
    }
  }
  return out;
}

/** tests/<slug>/<slug>.spec.ts constructs and drives its own case page object. */
async function checkSpecRelationship(ctx: AgentContext): Promise<LocalFinding[]> {
  const specPath = ctx.manifest.specPath;
  if (!specPath) return [];
  const specText = await ctx.read(specPath);
  if (specText === undefined) return [];
  const out: LocalFinding[] = [];
  const add = (
    description: string,
    severity: LocalFinding['severity'] = 'blocking',
    line?: number,
  ) =>
    out.push({
      rule: 'PA-008',
      severity,
      resolution: 'open',
      file: specPath,
      description,
      ...(line ? { line } : {}),
    });

  const pages = ctx.manifest.generatedFiles
    .map((f) => f.path)
    .filter((f) => isPage(f) && !isBaseFile(f) && !/\/login\.page\.ts$/.test(f));
  if (pages.length === 0) {
    add('No case page object was generated for this spec; every test case gets exactly one.');
    return out;
  }
  if (pages.length > 1) {
    add(
      `This generation wrote ${pages.length} case page objects (${pages.join(', ')}); a case has exactly one.`,
      'warning',
    );
  }
  const pageFile = pages[0]!;
  const pageText = await ctx.read(pageFile);
  if (pageText === undefined) {
    add(`${pageFile} does not exist.`);
    return out;
  }
  const pageClass = classesOf(parse(pageText, pageFile))[0];
  if (!pageClass) {
    add(`${pageFile} declares no class.`);
    return out;
  }
  const className = pageClass.name!.text;
  const workflow = new Set(
    pageClass.members
      .filter((m): m is ts.MethodDeclaration => ts.isMethodDeclaration(m))
      .filter((m) => !ts.getModifiers(m)?.some((x) => x.kind === ts.SyntaxKind.PrivateKeyword))
      .map((m) => memberName(m)!)
      .filter(Boolean),
  );
  if (workflow.size === 0) add(`${className} exposes no workflow method for the spec to call.`);

  const sf = parse(specText, specPath);
  const imported = importsOf(sf).find((i) => i.named.some((n) => n.imported === className));
  const expectedFile = path.posix
    .normalize(path.posix.join(path.posix.dirname(specPath), imported?.specifier ?? ''))
    .replace(/\.js$/, '.ts');
  if (!imported) {
    add(`The spec does not import its case page object ${className} (${pageFile}).`);
  } else if (expectedFile !== pageFile) {
    add(`The spec imports ${className} from '${imported.specifier}', which is not ${pageFile}.`);
  }

  const variables = new Set<string>();
  walk(sf, (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isNewExpression(node.initializer) &&
      ts.isIdentifier(node.initializer.expression) &&
      node.initializer.expression.text === className
    ) {
      variables.add(node.name.text);
    }
  });
  if (variables.size === 0 && !constructs(sf, className)) {
    add(
      `The spec never constructs ${className}; it must run its own case page object, not only LoginPage.`,
    );
    return out;
  }
  let calls = 0;
  walk(sf, (node) => {
    const method = methodCalledOn(node, className, variables);
    if (method && workflow.has(method)) calls += 1;
  });
  if (calls === 0) add(`The spec constructs ${className} but never calls its workflow method.`);
  return out;
}

/** The fixtures carry runtime values only; nothing is registered per case. */
async function checkFixtures(ctx: AgentContext): Promise<LocalFinding[]> {
  const out: LocalFinding[] = [];
  for (const [file, text] of await ctx.project()) {
    if (!file.startsWith('src/fixtures/')) continue;
    const sf = parse(text, file);
    for (const info of importsOf(sf)) {
      if (!/\/pom\/(pages|components)\//.test(info.specifier)) continue;
      out.push({
        rule: 'PA-010',
        severity: 'blocking',
        resolution: 'open',
        file,
        line: lineOf(sf, info.node),
        description: `${file} imports '${info.specifier}': fixtures carry runtime values only, never a page object or component.`,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Fixes

function findClass(
  text: string,
  className: string,
): { sf: ts.SourceFile; cls: ts.ClassDeclaration } | undefined {
  const sf = parse(text);
  const cls = classesOf(sf).find((c) => c.name!.text === className);
  return cls ? { sf, cls } : undefined;
}

function makeReadonly(text: string, className: string, name: string): string | undefined {
  const found = findClass(text, className);
  const member = found?.cls.members.find(
    (m): m is ts.PropertyDeclaration =>
      ts.isPropertyDeclaration(m) && isLocatorProperty(m) && memberName(m) === name,
  );
  if (!member || ts.getModifiers(member)?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword)) {
    return undefined;
  }
  const at = member.name.getStart();
  return splice(text, at, at, 'readonly ');
}

function useConstructorPage(text: string, className: string, name: string): string | undefined {
  const found = findClass(text, className);
  const assignment = found && constructorAssignments(found.cls).get(name);
  if (!assignment) return undefined;
  const right = assignment.expression.right;
  const source = right.getText();
  const match = /^this\s*\.\s*page\s*\./.exec(source);
  if (!match) return undefined;
  const start = right.getStart();
  return splice(text, start, start + match[0].length, 'page.');
}

function addLocatorDoc(text: string, className: string, name: string): string | undefined {
  const found = findClass(text, className);
  const member = found?.cls.members.find((m) => isLocatorProperty(m) && memberName(m) === name);
  if (!member || hasJsDoc(member)) return undefined;
  const start = member.getStart();
  const indent = indentAt(text, start);
  return splice(text, start, start, `${locatorDoc(name, indent).trimStart()}\n${indent}`);
}
