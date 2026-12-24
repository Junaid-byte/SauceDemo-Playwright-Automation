import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';
import { computeReviewScope, hashScope, type ReviewScope } from '../core/review-scope';
import type { RiskContext, RiskFinding } from './types';

// Static, local evidence for the flaky layer — no test run, no AI:
//
//   - which code a spec runs (spec -> page objects -> the component members it drives, via the review
//     scope), hashed so that evidence is only compared between runs of the same code;
//   - which other specs a change or a root cause affects (the impact index), at member level: a member
//     added to a shared component for another case changes nothing for this one;
//   - flakiness risks in the code the test runs (FT-001..FT-005), reported for the test under
//     investigation only — this is evidence for one diagnosis, not a project-wide lint. Rules the
//     review agents own (AA-003/005/008, PA-007) are not re-implemented: their stored findings are read
//     from .automation/reviews/*.review.json instead.

const posix = (p: string) => p.split(path.sep).join('/');

async function readText(root: string, file: string): Promise<string | undefined> {
  try {
    return (await fs.readFile(path.join(root, file), 'utf-8')).replace(/\r\n/g, '\n');
  } catch {
    return undefined;
  }
}

async function walk(root: string, dir: string, out: string[] = []): Promise<string[]> {
  let entries: import('node:fs').Dirent[];
  try {
    entries = await fs.readdir(path.join(root, dir), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      await walk(root, rel, out);
    } else if (entry.name.endsWith('.ts')) {
      out.push(rel);
    }
  }
  return out;
}

/** Every product (browser) spec: tests/**\/*.spec.ts outside tests/unit and tests/healer. */
export async function listE2eSpecs(root: string): Promise<string[]> {
  return (await walk(root, 'tests'))
    .filter((f) => f.endsWith('.spec.ts'))
    .filter((f) => !/^tests\/(unit|healer)\//.test(f))
    .sort();
}

const IMPORT = /import\s+[^;]*?from\s+['"](\.[^'"]+)['"]/g;

/** The page objects a spec imports, repo-relative. */
export function pagesOfSpecText(spec: string, text: string): string[] {
  const pages = new Set<string>();
  for (const match of text.matchAll(IMPORT)) {
    const target = path.posix
      .normalize(path.posix.join(path.posix.dirname(spec), match[1]!))
      .replace(/\.js$/, '.ts');
    if (/^src\/pom\/pages\/.+\.page\.ts$/.test(target)) pages.add(target);
  }
  return [...pages].sort();
}

export async function pagesOfSpec(root: string, spec: string): Promise<string[]> {
  return pagesOfSpecText(spec, (await readText(root, spec)) ?? '');
}

export interface SpecInfo {
  spec: string;
  pages: string[];
  scope: ReviewScope;
  /** Account (e-mail) literals hardcoded in the spec. */
  accounts: string[];
  /** Uses the shared `testCredentials` fixture rather than literals. */
  usesTestCredentials: boolean;
  /** The workflow changes server state (orders, cart, registration, deletion). */
  mutating: boolean;
  /** The workflow creates an entity (registration, sign-up). */
  creates: boolean;
  /** FT-004 in the spec: the line of a `login()` whose next step navigates without waiting. */
  loginRace?: number;
  /** FT-004 in a page method: a state change directly followed by a navigation in that method. */
  workflowRace?: { page: string; steps: string };
  text: string;
}

const EMAIL = /['"`]([\w.+-]+@[\w-]+(?:\.[\w-]+)+)['"`]/g;
const MUTATING =
  /place-?order|checkout|regist|sign-?up|add\w*to-?cart|add-?to-?cart|remove|delete|submit-?order|payment|purchase/i;
const CREATES = /regist|sign-?up|create-?account|new-?account/i;
// A sign-up meant to be rejected because the account already exists needs its fixed email: FT-002
// would tell the healer to make unique exactly the value the test depends on. The converter keeps
// the recorded email for the same cases (EXISTING_ACCOUNT_TITLE in src/core/converter.ts).
const EXPECTS_EXISTING_ACCOUNT = /already|existing|exists|duplicate|taken|in[\s_-]*use/i;

export async function specInfo(root: string, spec: string): Promise<SpecInfo> {
  const text = (await readText(root, spec)) ?? '';
  const pages = pagesOfSpecText(spec, text);
  const scope = await computeReviewScope(
    spec,
    pages.map((p) => ({ path: p })),
    root,
  );
  const behaviour = `${scope.workflow.join('\n')}\n${text}`;
  const methods = new Map<string, string[]>();
  let workflowRace: SpecInfo['workflowRace'];
  for (const page of pages) {
    const steps = awaitedSteps((await readText(root, page)) ?? '');
    for (const [name, list] of steps) if (!methods.has(name)) methods.set(name, list);
    const race = workflowRaceIn(steps);
    if (race && !workflowRace) workflowRace = { page, steps: race };
  }
  return {
    spec,
    pages,
    scope,
    accounts: [...new Set([...text.matchAll(EMAIL)].map((m) => m[1]!.toLowerCase()))],
    usesTestCredentials: /async\s*\(\s*\{[^}]*\btestCredentials\b[^}]*\}/.test(text),
    mutating: MUTATING.test(behaviour),
    creates: CREATES.test(behaviour),
    loginRace: loginRaceLine(text, methods),
    workflowRace,
    text,
  };
}

export async function specInfos(root: string, specs?: string[]): Promise<SpecInfo[]> {
  return Promise.all((specs ?? (await listE2eSpecs(root))).map((spec) => specInfo(root, spec)));
}

// ---------------------------------------------------------------------------------------------
// Code hashes and snapshots

/** Shared code every spec may run: fixtures, utils and the base page/component classes. */
export async function globalHash(root: string): Promise<string> {
  const files = [
    ...(await walk(root, 'src/fixtures')),
    ...(await walk(root, 'src/utils')),
    ...(await walk(root, 'src/pom')).filter((f) => /\/base\.[\w-]+\.ts$/.test(f)),
  ].sort();
  const digest = createHash('sha256');
  for (const file of files)
    digest.update(`${file}\u0000${(await readText(root, file)) ?? ''}\u0000`);
  return digest.digest('hex');
}

/** One hash for the code a spec runs: its scope (member level) plus the shared code. */
export async function codeHashOf(root: string, info: SpecInfo, global: string): Promise<string> {
  const scopeHash = await hashScope(info.scope, root);
  return createHash('sha256').update(`${scopeHash}\u0000${global}`).digest('hex').slice(0, 16);
}

export async function codeHashes(root: string, specs: string[]): Promise<Record<string, string>> {
  const global = await globalHash(root);
  const out: Record<string, string> = {};
  for (const info of await specInfos(root, specs))
    out[info.spec] = await codeHashOf(root, info, global);
  return out;
}

export interface Snapshot {
  /** sha1 of every .ts file under src/ and tests/. */
  files: Record<string, string>;
  /** codeHash of every e2e spec. */
  scopes: Record<string, string>;
  global: string;
}

export async function snapshot(root: string, infos?: SpecInfo[]): Promise<Snapshot> {
  const files: Record<string, string> = {};
  for (const file of [...(await walk(root, 'src')), ...(await walk(root, 'tests'))].sort()) {
    files[file] = createHash('sha1')
      .update((await readText(root, file)) ?? '')
      .digest('hex');
  }
  const global = await globalHash(root);
  const scopes: Record<string, string> = {};
  for (const info of infos ?? (await specInfos(root))) {
    scopes[info.spec] = await codeHashOf(root, info, global);
  }
  return { files, scopes, global };
}

export function changedFiles(before: Snapshot, after: Snapshot): string[] {
  const all = new Set([...Object.keys(before.files), ...Object.keys(after.files)]);
  return [...all].filter((f) => before.files[f] !== after.files[f]).sort();
}

/** Specs whose code changed between two snapshots: all of them when shared code changed. */
export function impactedSpecs(before: Snapshot, after: Snapshot): string[] {
  const specs = new Set([...Object.keys(before.scopes), ...Object.keys(after.scopes)]);
  if (before.global !== after.global) return [...specs].sort();
  return [...specs].filter((s) => before.scopes[s] !== after.scopes[s]).sort();
}

// ---------------------------------------------------------------------------------------------
// Impact of a location

/** The class member (method, or property assigned in the constructor) that contains `line`. */
export function memberAt(text: string, line: number): string | undefined {
  const source = ts.createSourceFile('x.ts', text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const lineOf = (pos: number) => source.getLineAndCharacterOfPosition(pos).line + 1;
  let found: string | undefined;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (ts.isClassDeclaration(node)) {
      for (const member of node.members) {
        const start = lineOf(member.getStart(source));
        const end = lineOf(member.getEnd());
        if (line < start || line > end) continue;
        if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name)) {
          found = member.name.text;
        } else if (ts.isConstructorDeclaration(member) && member.body) {
          for (const statement of member.body.statements) {
            if (line < lineOf(statement.getStart(source)) || line > lineOf(statement.getEnd()))
              continue;
            const expr = ts.isExpressionStatement(statement) ? statement.expression : undefined;
            if (
              expr &&
              ts.isBinaryExpression(expr) &&
              ts.isPropertyAccessExpression(expr.left) &&
              expr.left.expression.kind === ts.SyntaxKind.ThisKeyword
            ) {
              found = expr.left.name.text;
            }
          }
        } else if (ts.isPropertyDeclaration(member) && ts.isIdentifier(member.name)) {
          found = member.name.text;
        }
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** `{ file, line }` from `src/pom/components/x.component.ts:42`. */
export function parseLocation(
  location: string | undefined,
): { file: string; line: number } | undefined {
  const m = location ? /^(.+):(\d+)$/.exec(location) : null;
  return m ? { file: posix(m[1]!), line: Number(m[2]) } : undefined;
}

/** The specs that run the code at `location`. */
export async function affectedByLocation(
  root: string,
  infos: SpecInfo[],
  location: { file: string; line: number },
): Promise<string[]> {
  const { file, line } = location;
  if (/^tests\//.test(file)) return infos.some((i) => i.spec === file) ? [file] : [];
  if (/^src\/pom\/pages\//.test(file))
    return infos.filter((i) => i.pages.includes(file)).map((i) => i.spec);
  if (/^src\/(fixtures|utils)\//.test(file) || /\/base\.[\w-]+\.ts$/.test(file))
    return infos.map((i) => i.spec);
  const member = memberAt((await readText(root, file)) ?? '', line);
  return infos
    .filter((info) =>
      info.scope.files.some(
        (f) =>
          f.path === file &&
          (!member ||
            !f.members ||
            f.members.some((m) => m.startsWith(`${member}(`) || m.startsWith(`${member} `))),
      ),
    )
    .map((info) => info.spec);
}

/** Specs that share a hardcoded account with `target`: the ones that can disturb its server state. */
export function interferenceSet(target: SpecInfo, infos: SpecInfo[]): string[] {
  return infos
    .filter((i) => i.spec !== target.spec && i.accounts.some((a) => target.accounts.includes(a)))
    .map((i) => i.spec);
}

// ---------------------------------------------------------------------------------------------
// Risk findings

/** `mary@yopmail.com` -> `mary@…`: enough to recognize the account, not to copy it around. */
export function maskAccount(account: string): string {
  return `${account.split('@')[0]}@…`;
}

const lineNumberOf = (text: string, needle: string) => {
  const index = text.indexOf(needle);
  return index < 0 ? undefined : text.slice(0, index).split('\n').length;
};

const STATE_BAKED: RegExp[] = [
  /\bCart\s*\d+\b/i,
  /\bShowing\s+\d+\s+results?\b/i,
  /\b[0-9a-f]{24}\b/i,
  /\border\s*(?:id|#|no\.?)\s*[:#]?\s*\w*\d{4,}/i,
  /\b\d+\s+(?:items?|products?|results?)\s+(?:in|found|added)\b/i,
];
const SYNC_AFTER_LOGIN =
  /waitForDashboard|assertLoginSucceeded|waitForURL|toHaveURL|expect\(|\.waitFor\(|waitForResponse|waitForLoadState/;
const NAVIGATES = /\.(?:open|goto|navigate)\w*\(/i;
const STATE_CHANGE =
  /\.(?:login|submit|save|place|checkout|add|remove|delete|register|signUp)\w*\(/i;
const POSITIONAL = /\.nth\(|\.first\(\)|\.last\(\)|nth-child|nth-of-type/;

const parseTs = (text: string) =>
  ts.createSourceFile('x.ts', text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);

/** The awaited call of a statement (`await x.y(...)`), if the statement is one. */
function awaitedCall(statement: ts.Statement): ts.CallExpression | undefined {
  const expr = ts.isExpressionStatement(statement) ? statement.expression : undefined;
  return expr && ts.isAwaitExpression(expr) && ts.isCallExpression(expr.expression)
    ? expr.expression
    : undefined;
}

const calledName = (call: ts.CallExpression) =>
  ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : undefined;

/** Each class method's awaited calls, in order, as source text (comments are not statements). */
export function awaitedSteps(text: string): Map<string, string[]> {
  const source = parseTs(text);
  const out = new Map<string, string[]>();
  const visit = (node: ts.Node) => {
    if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name) && node.body) {
      out.set(
        node.name.text,
        node.body.statements.flatMap((s) => {
          const call = awaitedCall(s);
          return call ? [call.getText(source)] : [];
        }),
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/**
 * FT-004 in a spec: the line of an awaited `x.login(...)` whose next awaited step navigates — itself,
 * or as the first step of the page method it calls — with nothing waiting for the login in between.
 */
export function loginRaceLine(text: string, methods: Map<string, string[]>): number | undefined {
  const source = parseTs(text);
  let found: number | undefined;
  const visit = (node: ts.Node) => {
    if (found !== undefined) return;
    if (ts.isBlock(node)) {
      const statements = node.statements;
      statements.forEach((statement, i) => {
        if (found !== undefined) return;
        const login = awaitedCall(statement);
        if (!login || calledName(login) !== 'login') return;
        const next = statements.slice(i + 1).find((s) => awaitedCall(s));
        const call = next && awaitedCall(next);
        if (!call) return;
        const step = call.getText(source);
        if (SYNC_AFTER_LOGIN.test(step)) return;
        const name = calledName(call);
        const first = name ? methods.get(name)?.[0] : undefined;
        if (NAVIGATES.test(step) || (first && NAVIGATES.test(first)))
          found = source.getLineAndCharacterOfPosition(statement.getStart(source)).line + 1;
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** FT-004 in a page method: a state-changing step directly followed by a navigation in that method. */
export function workflowRaceIn(methods: Map<string, string[]>): string | undefined {
  for (const steps of methods.values()) {
    for (let i = 0; i + 1 < steps.length; i += 1) {
      if (STATE_CHANGE.test(steps[i]!) && NAVIGATES.test(steps[i + 1]!))
        return `${steps[i]} -> ${steps[i + 1]}`;
    }
  }
  return undefined;
}

/** FT-004 in a spec: `login()` followed directly by a step that navigates, with nothing waiting. */
export function missingSyncAfterLogin(info: SpecInfo): { line: number } | undefined {
  return info.loginRace === undefined ? undefined : { line: info.loginRace };
}

/** Line ranges of the members a scope file lists, e.g. `view() L213-222` -> [[213, 222]]. */
function memberRanges(members: string[] | undefined): [number, number][] | undefined {
  if (!members) return undefined;
  return members.flatMap((m) =>
    [...m.matchAll(/L(\d+)(?:-(\d+))?/g)].map(
      (r) => [Number(r[1]), Number(r[2] ?? r[1])] as [number, number],
    ),
  );
}

interface StoredManifest {
  specPath?: string | null;
  stages?: {
    agent: string;
    findings?: {
      rule?: string;
      resolution: string;
      file?: string;
      line?: number;
      description: string;
    }[];
  }[];
}

/** Open AA-003/005/008 and PA-007 findings the review already recorded for this spec. */
async function storedReviewFindings(root: string, spec: string): Promise<RiskFinding[]> {
  const dir = path.join(root, '.automation', 'reviews');
  let names: string[];
  try {
    names = (await fs.readdir(dir)).filter((n) => n.endsWith('.review.json'));
  } catch {
    return [];
  }
  const out: RiskFinding[] = [];
  for (const name of names) {
    let manifest: StoredManifest;
    try {
      manifest = JSON.parse(await fs.readFile(path.join(dir, name), 'utf-8')) as StoredManifest;
    } catch {
      continue;
    }
    if (manifest.specPath !== spec) continue;
    for (const stage of manifest.stages ?? []) {
      for (const f of stage.findings ?? []) {
        if (f.resolution !== 'open' || !f.rule || !/^(AA-00[358]|PA-007)$/.test(f.rule)) continue;
        out.push({
          rule: f.rule,
          file: f.file ?? spec,
          ...(f.line ? { line: f.line } : {}),
          description: `${stage.agent} already reported: ${f.description}`,
        });
      }
    }
  }
  return out;
}

export interface RiskAssessment {
  findings: RiskFinding[];
  context: RiskContext;
}

export async function riskFindings(
  root: string,
  target: SpecInfo,
  infos: SpecInfo[],
  failing?: { file: string; line: number },
): Promise<RiskAssessment> {
  const findings: RiskFinding[] = [];

  // FT-001: an account literal other specs also log in with.
  for (const account of target.accounts) {
    const others = infos
      .filter((i) => i.spec !== target.spec && i.accounts.includes(account))
      .map((i) => i.spec);
    if (others.length === 0) continue;
    findings.push({
      rule: 'FT-001',
      file: target.spec,
      line: lineNumberOf(target.text.toLowerCase(), account),
      description: `hardcodes account ${maskAccount(account)}, which ${others.length} other spec(s) also log in with; under fullyParallel they change the same server-side state (cart, orders, session) at the same time`,
      related: others,
    });
  }

  // FT-002: fixed "unique" data in a create/register flow.
  if (
    target.creates &&
    !EXPECTS_EXISTING_ACCOUNT.test(target.text) &&
    target.accounts.length > 0 &&
    !/Date\.now|random|randomUUID|uuid|faker|unique/i.test(target.text)
  ) {
    findings.push({
      rule: 'FT-002',
      file: target.spec,
      line: lineNumberOf(target.text.toLowerCase(), target.accounts[0]!),
      description: `creates an entity with fixed data (${maskAccount(target.accounts[0]!)}): it can only succeed once; later runs hit "already exists"`,
    });
  }

  // FT-003: expected values that depend on server state, in the code the test runs.
  for (const file of target.scope.files) {
    const text = (await readText(root, file.path)) ?? '';
    const lines = text.split('\n');
    const ranges = memberRanges(file.members);
    const inScope = (n: number) => !ranges || ranges.some(([a, b]) => n >= a && n <= b);
    lines.forEach((content, i) => {
      if (!inScope(i + 1)) return;
      for (const literal of content.matchAll(/(['"`])((?:(?!\1).){1,120})\1/g)) {
        const value = literal[2]!;
        if (!STATE_BAKED.some((p) => p.test(value))) continue;
        findings.push({
          rule: 'FT-003',
          file: file.path,
          line: i + 1,
          description: `expects a value that depends on server state ("${value.slice(0, 60)}"): it only holds when no other run changed that state`,
        });
      }
    });
  }

  // FT-004: a state-changing step directly followed by a navigation, with nothing waiting between.
  const afterLogin = missingSyncAfterLogin(target);
  if (afterLogin) {
    findings.push({
      rule: 'FT-004',
      file: target.spec,
      line: afterLogin.line,
      description:
        'login() only submits the form; the next step navigates straight away without waiting for the login to complete, so it can race the session being stored',
    });
  }
  const inWorkflow = target.workflowRace;
  if (inWorkflow) {
    findings.push({
      rule: 'FT-004',
      file: inWorkflow.page,
      description: `the workflow navigates right after a state-changing step (${inWorkflow.steps}) without waiting for that step to finish`,
    });
  }

  // FT-005: the failing line acts on a positional locator.
  if (failing && /^src\/pom\/components\//.test(failing.file)) {
    const text = (await readText(root, failing.file)) ?? '';
    // `this.x.click()` and `expect(this.x)` alike: the first `this.<prop>` on the line that the
    // constructor assigns is the locator the step acts on (`this.page` is never assigned there).
    let property: string | undefined;
    let initializer: string | undefined;
    for (const m of (text.split('\n')[failing.line - 1] ?? '').matchAll(/this\.(\w+)/g)) {
      initializer = new RegExp(`this\\.${m[1]}\\s*=([\\s\\S]*?);`).exec(text)?.[1];
      if (initializer) {
        property = m[1];
        break;
      }
    }
    if (property && initializer && POSITIONAL.test(initializer)) {
      findings.push({
        rule: 'FT-005',
        file: failing.file,
        line: lineNumberOf(text, `this.${property} =`),
        description: `the failing step uses ${property}, a positional locator (${initializer.trim().replace(/\s+/g, ' ').slice(0, 90)}): it picks whichever element is at that index when the step runs`,
      });
    }
  }

  findings.push(...(await storedReviewFindings(root, target.spec)));

  return {
    findings,
    context: {
      sharedAccount: findings.some((f) => f.rule === 'FT-001'),
      mutating: target.mutating,
      stateBaked: findings.some((f) => f.rule === 'FT-003'),
      missingSync: findings.some((f) => f.rule === 'FT-004'),
    },
  };
}

/** Specs with the same login race (FT-004 in the spec): the reach of a shared synchronization fix. */
export function specsWithLoginRace(infos: SpecInfo[]): string[] {
  return infos.filter((i) => missingSyncAfterLogin(i)).map((i) => i.spec);
}
