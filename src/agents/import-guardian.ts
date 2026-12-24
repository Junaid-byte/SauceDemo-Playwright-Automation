import path from 'node:path';
import ts from 'typescript';
import { specifierFor } from '../core/imports';
import { siteOfPomFile } from '../core/sites';
import {
  declaredNames,
  exportedNames,
  identifierUses,
  importsOf,
  isPascalCase,
  lineOf,
  parse,
  removeNode,
  renderImport,
  splice,
  walk,
  type ImportInfo,
} from './ast-utils';
import { caseFiles, isBaseFile, isComponent, isPage, isSpec } from './context';
import type { AgentContext, LocalAgent, LocalFinding } from './types';

// import-guardian, local: keeps what each file of the case *uses* in step with what it *imports*,
// and keeps the POM dependency pointing one way (spec -> page -> component). The rules and the
// authority boundary are those of .claude/agents/import-guardian.md; only a mechanical import edit
// with exactly one correct answer is fixed, everything else is reported.
//
//   IG-001  class/type used but not imported                     fix when exactly one file of its site exports it
//   IG-002  the same module (or name) imported more than once     fix: merge
//   IG-003  imported name never used                              fix: remove (never side-effect imports)
//   IG-004  relative import that does not resolve                 fix when exactly one file of its site matches
//   IG-005  relative import with a .ts or no extension            fix: use .js
//   IG-006  spec takes test/expect from @playwright/test, or uses them unimported  fix: the fixture
//   IG-007  spec imports a component directly                     blocking
//   IG-008  component imports a page object                       blocking
//   IG-009  page object imports no component                      warning
//   IG-010  named import the target module does not export        blocking
//   IG-011  stale *Page/*Component fixture destructuring in a test blocking
//   IG-012  a package in both dependencies and devDependencies    info

const FIXTURE_FILE = 'src/fixtures/components.fixture.ts';
const PLAYWRIGHT_TYPES = new Set([
  'Page',
  'Locator',
  'BrowserContext',
  'Browser',
  'APIRequestContext',
  'TestInfo',
  'FrameLocator',
  'ElementHandle',
]);
const PLAYWRIGHT_FIXTURES = new Set([
  'page',
  'context',
  'browser',
  'browserName',
  'request',
  'baseURL',
  'playwright',
  'contextOptions',
  'launchOptions',
  'headless',
  'viewport',
  'isMobile',
  'locale',
  'channel',
  'testInfo',
]);

export const importGuardian: LocalAgent = {
  name: 'import-guardian',
  async analyze(ctx, options = {}) {
    const want = (rule: string) => !options.rules || options.rules.has(rule);
    const project = await ctx.project();
    const index = exportIndex(project);
    const findings: LocalFinding[] = [];
    for (const file of caseFiles(ctx)) {
      if (options.files && !options.files.has(file)) continue;
      const text = await ctx.read(file);
      if (text === undefined) continue;
      findings.push(...(await checkFile(ctx, file, text, index, project, want)));
    }
    if (want('IG-012') && !options.files) findings.push(...(await checkPackageJson(ctx)));
    return findings;
  },
};

/** Exported class/type name -> files under src/pom and src/fixtures that export it. */
function exportIndex(project: Map<string, string>): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const [file, text] of project) {
    if (!/^src\/(pom|fixtures)\/.+\.ts$/.test(file)) continue;
    for (const name of exportedNames(parse(text, file)) ?? []) {
      index.set(name, [...(index.get(name) ?? []), file]);
    }
  }
  return index;
}

/** The site a file belongs to: its folder for a POM file, `test.use({ site: '...' })` for a spec. */
function siteOf(file: string, sf: ts.SourceFile): string | undefined {
  if (!isSpec(file)) return siteOfPomFile(path.posix.relative('src/pom', file));
  let site: string | undefined;
  walk(sf, (node) => {
    if (!ts.isCallExpression(node) || node.expression.getText(sf) !== 'test.use') return;
    const options = node.arguments[0];
    if (!options || !ts.isObjectLiteralExpression(options)) return;
    for (const property of options.properties) {
      if (
        ts.isPropertyAssignment(property) &&
        property.name.getText(sf) === 'site' &&
        ts.isStringLiteralLike(property.initializer)
      ) {
        site = property.initializer.text || undefined;
      }
    }
  });
  return site;
}

async function checkFile(
  ctx: AgentContext,
  file: string,
  text: string,
  index: Map<string, string[]>,
  project: Map<string, string>,
  want: (rule: string) => boolean,
): Promise<LocalFinding[]> {
  const out: LocalFinding[] = [];
  const sf = parse(text, file);
  const imports = importsOf(sf);
  const uses = identifierUses(sf);
  const declared = declaredNames(sf);
  const abs = (f: string) => path.join(ctx.root, f);
  const add = (finding: Omit<LocalFinding, 'resolution' | 'file'>) =>
    out.push({ resolution: 'open', file, ...finding });
  const spec = isSpec(file);
  // Every site has classes of the same name (LoginPage), so only the file's own site can supply one;
  // a sole match on another site is the wrong class, not the answer. Base classes are shared.
  const site = siteOf(file, sf);
  const ownSite = (f: string) =>
    !(isPage(f) || isComponent(f)) ||
    isBaseFile(f) ||
    siteOfPomFile(path.posix.relative('src/pom', f)) === site;
  const onSite = site ? ` for the "${site}" site` : '';

  // IG-002: one module imported twice, or one name imported twice in a declaration.
  if (want('IG-002')) {
    const groups = new Map<string, ImportInfo[]>();
    for (const info of imports) {
      if (info.sideEffect) continue;
      const key = `${info.specifier}|${info.typeOnly}`;
      groups.set(key, [...(groups.get(key) ?? []), info]);
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const { specifier, typeOnly } = group[0]!;
      add({
        rule: 'IG-002',
        severity: 'warning',
        line: lineOf(sf, group[1]!.node),
        description: `'${specifier}' is imported ${group.length} times; merged into one import.`,
        fix: { file, apply: (t) => mergeImports(t, specifier, typeOnly) },
      });
    }
    for (const info of imports) {
      const seen = new Set<string>();
      for (const n of info.named) {
        if (!seen.has(n.name)) {
          seen.add(n.name);
          continue;
        }
        add({
          rule: 'IG-002',
          severity: 'warning',
          line: lineOf(sf, info.node),
          description: `${n.name} is imported twice from '${info.specifier}'; the duplicate is removed.`,
          fix: { file, apply: (t) => mergeImports(t, info.specifier, info.typeOnly) },
        });
      }
    }
  }

  // IG-003: unused imports. Side-effect imports (`import './x.js'`) are never touched.
  if (want('IG-003')) {
    for (const info of imports) {
      const names = [
        ...(info.defaultName ? [info.defaultName] : []),
        ...(info.namespaceName ? [info.namespaceName] : []),
        ...info.named.map((n) => n.name),
      ];
      for (const name of names) {
        if ((uses.get(name) ?? 0) > 0) continue;
        add({
          rule: 'IG-003',
          severity: 'warning',
          line: lineOf(sf, info.node),
          description: `${name} is imported from '${info.specifier}' but never used; the import is removed.`,
          fix: { file, apply: (t) => removeImportedName(t, info.specifier, name) },
        });
      }
    }
  }

  // IG-004 / IG-005 / IG-010: relative specifiers.
  for (const info of imports) {
    const specifier = info.specifier;
    if (!specifier.startsWith('.')) continue;
    const line = lineOf(sf, info.node);
    if (want('IG-005') && /\.tsx?$/.test(specifier)) {
      const fixed = specifier.replace(/\.tsx?$/, '.js');
      add({
        rule: 'IG-005',
        severity: 'warning',
        line,
        description: `'${specifier}' uses a .ts extension; this project imports '${fixed}'.`,
        fix: { file, apply: (t) => replaceSpecifier(t, specifier, fixed) },
      });
      continue;
    }
    const target = await resolveRelative(ctx, file, specifier);
    if (
      target &&
      want('IG-005') &&
      !/\.[cm]?js$|\.json$/.test(specifier) &&
      target.endsWith('.ts')
    ) {
      const fixed = `${specifier}.js`;
      add({
        rule: 'IG-005',
        severity: 'warning',
        line,
        description: `'${specifier}' has no extension; this project imports '${fixed}'.`,
        fix: { file, apply: (t) => replaceSpecifier(t, specifier, fixed) },
      });
    }
    if (!target) {
      if (!want('IG-004')) continue;
      const base = path.posix.basename(specifier).replace(/\.[cm]?[jt]s$/, '');
      const matches = [...project.keys()].filter(
        (f) => f.startsWith('src/') && path.posix.basename(f) === `${base}.ts` && ownSite(f),
      );
      if (matches.length === 1) {
        const fixed = specifierFor(abs(file), abs(matches[0]!));
        add({
          rule: 'IG-004',
          severity: 'blocking',
          line,
          description: `'${specifier}' does not resolve; the only ${base}.ts is ${matches[0]}, imported as '${fixed}'.`,
          fix: { file, apply: (t) => replaceSpecifier(t, specifier, fixed) },
        });
      } else {
        add({
          rule: 'IG-004',
          severity: 'blocking',
          line,
          description:
            matches.length === 0
              ? `'${specifier}' does not resolve to any file, and no ${base}.ts exists under src/${onSite}.`
              : `'${specifier}' does not resolve; ${matches.length} files named ${base}.ts exist (${matches.join(', ')}), so the right one is ambiguous.`,
        });
      }
      continue;
    }
    if (want('IG-010') && target.endsWith('.ts') && info.named.length > 0) {
      const targetText = project.get(target) ?? (await ctx.read(target));
      const exported = targetText ? exportedNames(parse(targetText, target)) : undefined;
      for (const n of info.named) {
        if (!exported || exported.has(n.imported)) continue;
        add({
          rule: 'IG-010',
          severity: 'blocking',
          line,
          description: `${n.imported} is imported from '${specifier}', but ${target} does not export it.`,
        });
      }
    }
  }

  // IG-001: a class or Playwright type that is used but imported from nowhere.
  if (want('IG-001')) {
    for (const [name, usage] of referencedClassNames(sf)) {
      if (declared.has(name)) continue;
      const line = usage.line;
      if (PLAYWRIGHT_TYPES.has(name)) {
        add({
          rule: 'IG-001',
          severity: 'blocking',
          line,
          description: `${name} is used but not imported; added \`import type { ${name} } from '@playwright/test'\`.`,
          fix: {
            file,
            apply: (t) => addNamedImport(t, '@playwright/test', name, usage.typeOnly),
          },
        });
        continue;
      }
      const owners = (index.get(name) ?? []).filter((owner) => owner !== file && ownSite(owner));
      if (owners.length === 1) {
        const specifier = specifierFor(abs(file), abs(owners[0]!));
        add({
          rule: 'IG-001',
          severity: 'blocking',
          line,
          description: `${name} is used but not imported; added the import from '${specifier}' (${owners[0]}).`,
          fix: { file, apply: (t) => addNamedImport(t, specifier, name, usage.typeOnly) },
        });
      } else if (owners.length > 1) {
        add({
          rule: 'IG-001',
          severity: 'blocking',
          line,
          description: `${name} is used but not imported, and ${owners.length} files export it (${owners.join(', ')}): pom-architect review required.`,
        });
      } else if (/(Page|Component)$/.test(name)) {
        add({
          rule: 'IG-001',
          severity: 'blocking',
          line,
          description: `${name} is used but no file under src/pom exports it${onSite}: the class has to be authored first (pom-architect).`,
        });
      }
    }
  }

  // IG-006: a spec gets test/expect from the components fixture, never from @playwright/test.
  if (spec && want('IG-006') && file === ctx.manifest.specPath) {
    const fixtureExists = (await ctx.read(FIXTURE_FILE)) !== undefined;
    const fixtureSpecifier = specifierFor(abs(file), abs(FIXTURE_FILE));
    for (const info of imports) {
      if (info.specifier !== '@playwright/test' || info.typeOnly) continue;
      for (const n of info.named.filter(
        (x) => ['test', 'expect'].includes(x.imported) && !x.typeOnly,
      )) {
        add({
          rule: 'IG-006',
          severity: 'blocking',
          line: lineOf(sf, info.node),
          description: fixtureExists
            ? `The spec imports ${n.imported} from '@playwright/test'; it now comes from '${fixtureSpecifier}'.`
            : `The spec imports ${n.imported} from '@playwright/test', and ${FIXTURE_FILE} does not exist.`,
          ...(fixtureExists
            ? {
                fix: {
                  file,
                  apply: (t: string) =>
                    moveNamedImport(t, '@playwright/test', n.imported, fixtureSpecifier),
                },
              }
            : {}),
        });
      }
    }
    for (const name of ['test', 'expect']) {
      if ((uses.get(name) ?? 0) === 0 || declared.has(name) || !fixtureExists) continue;
      add({
        rule: 'IG-006',
        severity: 'blocking',
        description: `The spec uses ${name} without importing it; added it to the '${fixtureSpecifier}' import.`,
        fix: { file, apply: (t) => addNamedImport(t, fixtureSpecifier, name, false) },
      });
    }
  }

  // IG-007 / IG-008 / IG-009: the one-way dependency.
  for (const info of imports) {
    if (spec && want('IG-007') && /\/pom\/components\//.test(info.specifier)) {
      add({
        rule: 'IG-007',
        severity: 'blocking',
        line: lineOf(sf, info.node),
        description: `The spec imports a component directly ('${info.specifier}'); it must go through its case page object (pom-architect review required).`,
      });
    }
    if (isComponent(file) && want('IG-008') && /(^|\/)pages\//.test(info.specifier)) {
      add({
        rule: 'IG-008',
        severity: 'blocking',
        line: lineOf(sf, info.node),
        description: `A component imports a page object ('${info.specifier}'): the forbidden direction. The behaviour has to move (pom-architect review required).`,
      });
    }
  }
  if (isPage(file) && !isBaseFile(file) && want('IG-009')) {
    if (!imports.some((info) => /(^|\/)components\//.test(info.specifier))) {
      add({
        rule: 'IG-009',
        severity: 'warning',
        description:
          'The page object imports no component: either it is dead, or its component import was dropped.',
      });
    }
  }

  // IG-011: a test destructuring a page object or component, or an unknown fixture.
  if (spec && want('IG-011')) {
    const known = new Set([...PLAYWRIGHT_FIXTURES, ...(await runtimeFixtureNames(ctx))]);
    walk(sf, (node) => {
      if (!ts.isCallExpression(node) || !isTestCall(node.expression)) return;
      const callback = node.arguments.find(
        (a): a is ts.ArrowFunction | ts.FunctionExpression =>
          ts.isArrowFunction(a) || ts.isFunctionExpression(a),
      );
      const first = callback?.parameters[0]?.name;
      if (!first || !ts.isObjectBindingPattern(first)) return;
      for (const element of first.elements) {
        const name = ts.isIdentifier(element.name) ? element.name.text : undefined;
        if (!name || known.has(name)) continue;
        const stale = /(Page|Component)$/.test(name);
        add({
          rule: 'IG-011',
          severity: stale ? 'blocking' : 'warning',
          line: lineOf(sf, element),
          description: stale
            ? `The test destructures ${name}, left over from the old fixture registration: construct the case page object from \`page\` instead (never add a fixture entry).`
            : `The test destructures ${name}, which is neither a Playwright fixture nor one of src/fixtures.`,
        });
      }
    });
  }
  return out;
}

function isTestCall(callee: ts.Expression): boolean {
  if (ts.isIdentifier(callee)) return callee.text === 'test';
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === 'test' &&
    ['only', 'skip', 'fixme', 'fail', 'slow'].includes(callee.name.text)
  );
}

/** Property names of every type literal in src/fixtures: the project's own fixtures. */
async function runtimeFixtureNames(ctx: AgentContext): Promise<string[]> {
  const names: string[] = [];
  for (const [file, text] of await ctx.project()) {
    if (!file.startsWith('src/fixtures/')) continue;
    walk(parse(text, file), (node) => {
      if (ts.isPropertySignature(node) && ts.isIdentifier(node.name)) names.push(node.name.text);
    });
  }
  return names;
}

/** PascalCase names used as `new X`, a type, `extends X` or `X.member`, and whether only as types. */
function referencedClassNames(sf: ts.SourceFile): Map<string, { line: number; typeOnly: boolean }> {
  const out = new Map<string, { line: number; typeOnly: boolean }>();
  const note = (name: string, node: ts.Node, typeOnly: boolean) => {
    if (!isPascalCase(name)) return;
    const prior = out.get(name);
    out.set(name, {
      line: prior?.line ?? lineOf(sf, node),
      typeOnly: (prior?.typeOnly ?? true) && typeOnly,
    });
  };
  walk(sf, (node) => {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
      note(node.expression.text, node, false);
    } else if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
      note(node.typeName.text, node, true);
    } else if (ts.isExpressionWithTypeArguments(node) && ts.isIdentifier(node.expression)) {
      note(node.expression.text, node, false);
    } else if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      !ts.isPropertyAccessExpression(node.parent) // only the root of a chain
    ) {
      note(node.expression.text, node, false);
    }
  });
  return out;
}

async function resolveRelative(
  ctx: AgentContext,
  file: string,
  specifier: string,
): Promise<string | undefined> {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
  const candidates = /\.js$/.test(specifier)
    ? [base.replace(/\.js$/, '.ts'), base]
    : /\.mjs$/.test(specifier)
      ? [base]
      : /\.[a-z]+$/.test(path.posix.basename(specifier))
        ? [base]
        : [`${base}.ts`, `${base}/index.ts`, base];
  for (const candidate of candidates) {
    if ((await ctx.read(candidate)) !== undefined) return candidate;
  }
  return undefined;
}

async function checkPackageJson(ctx: AgentContext): Promise<LocalFinding[]> {
  const text = await ctx.read('package.json');
  if (!text) return [];
  let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  try {
    pkg = JSON.parse(text);
  } catch {
    return [];
  }
  const both = Object.keys(pkg.dependencies ?? {}).filter(
    (name) => name in (pkg.devDependencies ?? {}),
  );
  return both.map((name) => ({
    rule: 'IG-012',
    severity: 'info' as const,
    resolution: 'open' as const,
    file: 'package.json',
    description: `${name} is listed in both dependencies and devDependencies.`,
  }));
}

// ---------------------------------------------------------------------------------------------
// Fixes. Each re-locates its import by specifier and name in the text it is given.

function importsBySpecifier(text: string, specifier: string): ImportInfo[] {
  return importsOf(parse(text)).filter((info) => info.specifier === specifier);
}

/** Merges every import of `specifier` with the same type-only-ness into the first one. */
export function mergeImports(
  text: string,
  specifier: string,
  typeOnly: boolean,
): string | undefined {
  const group = importsBySpecifier(text, specifier).filter(
    (info) => info.typeOnly === typeOnly && !info.sideEffect,
  );
  if (group.length === 0) return undefined;
  const defaults = new Set(group.flatMap((g) => (g.defaultName ? [g.defaultName] : [])));
  const namespaces = new Set(group.flatMap((g) => (g.namespaceName ? [g.namespaceName] : [])));
  if (defaults.size > 1 || namespaces.size > 1 || (namespaces.size > 0 && group.length > 1)) {
    return undefined; // Two different default/namespace bindings: not mechanical.
  }
  const named = new Map<string, ImportInfo['named'][number]>();
  for (const g of group) for (const n of g.named) if (!named.has(n.name)) named.set(n.name, n);
  const merged = renderImport({
    specifier,
    typeOnly,
    defaultName: [...defaults][0],
    namespaceName: [...namespaces][0],
    named: [...named.values()],
  });
  const [first, ...rest] = group;
  if (rest.length === 0 && first!.node.getText() === merged) return undefined;
  let out = text;
  for (const info of [...rest].reverse()) out = removeNode(out, info.node);
  return splice(out, first!.node.getStart(), first!.node.getEnd(), merged);
}

export function removeImportedName(
  text: string,
  specifier: string,
  name: string,
): string | undefined {
  const info = importsBySpecifier(text, specifier).find(
    (i) =>
      i.defaultName === name || i.namespaceName === name || i.named.some((n) => n.name === name),
  );
  if (!info) return undefined;
  const next = {
    specifier,
    typeOnly: info.typeOnly,
    defaultName: info.defaultName === name ? undefined : info.defaultName,
    namespaceName: info.namespaceName === name ? undefined : info.namespaceName,
    named: info.named.filter((n) => n.name !== name),
  };
  if (!next.defaultName && !next.namespaceName && next.named.length === 0) {
    return removeNode(text, info.node);
  }
  return splice(text, info.node.getStart(), info.node.getEnd(), renderImport(next));
}

export function replaceSpecifier(text: string, from: string, to: string): string | undefined {
  const info = importsBySpecifier(text, from)[0];
  if (!info) return undefined;
  const literal = info.node.moduleSpecifier;
  return splice(text, literal.getStart(), literal.getEnd(), `'${to}'`);
}

/** Adds `name` to an existing import of `specifier`, or a new import after the last one. */
export function addNamedImport(
  text: string,
  specifier: string,
  name: string,
  typeOnly: boolean,
): string | undefined {
  const sf = parse(text);
  const all = importsOf(sf);
  if (
    all.some(
      (i) =>
        i.defaultName === name || i.namespaceName === name || i.named.some((n) => n.name === name),
    )
  ) {
    return undefined;
  }
  const existing =
    all.find(
      (i) =>
        i.specifier === specifier && !i.sideEffect && !i.namespaceName && i.typeOnly === typeOnly,
    ) ??
    all.find((i) => i.specifier === specifier && !i.sideEffect && !i.namespaceName && !i.typeOnly);
  if (existing) {
    const named = [
      ...existing.named,
      { name, imported: name, typeOnly: typeOnly && !existing.typeOnly },
    ];
    return splice(
      text,
      existing.node.getStart(),
      existing.node.getEnd(),
      renderImport({ ...existing, named }),
    );
  }
  const statement = renderImport({
    specifier,
    typeOnly,
    named: [{ name, imported: name, typeOnly: false }],
  });
  const last = all[all.length - 1];
  if (!last) return `${statement}\n${text}`;
  return splice(text, last.node.getEnd(), last.node.getEnd(), `\n${statement}`);
}

function moveNamedImport(
  text: string,
  fromSpecifier: string,
  name: string,
  toSpecifier: string,
): string | undefined {
  // An import that holds only this name, with nowhere else to merge into, keeps its place: only its
  // specifier changes, so the import order stays as written.
  const all = importsOf(parse(text));
  const source = all.find(
    (i) => i.specifier === fromSpecifier && !i.typeOnly && i.named.some((n) => n.imported === name),
  );
  const target = all.some((i) => i.specifier === toSpecifier && !i.sideEffect && !i.namespaceName);
  if (
    source &&
    !target &&
    source.named.length === 1 &&
    !source.defaultName &&
    !source.namespaceName
  ) {
    const literal = source.node.moduleSpecifier;
    return splice(text, literal.getStart(), literal.getEnd(), `'${toSpecifier}'`);
  }
  const removed = removeImportedName(text, fromSpecifier, name);
  if (removed === undefined) return undefined;
  return addNamedImport(removed, toSpecifier, name, false) ?? removed;
}
