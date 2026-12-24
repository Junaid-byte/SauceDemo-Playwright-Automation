import { createHash } from 'node:crypto';
import path from 'node:path';
import ts from 'typescript';
import { exists, listFiles, readJson, readTextFile, writeJson } from './file-utils';
import { chainSignature, existingLocatorChainsByName } from './locator-ast';
import { methodShapesByName } from './member-identity';
import { automationRoot, reviewsDir } from './paths';
import type { ReviewFinding, ReviewManifest } from './review-queue';
import type { DedupReport, LocatorStep } from './types';

// dedup-guardian's detection, done without a model. src/agents/dedup-guardian.ts builds on it: the
// findings below become the agent's findings, and the duplicate groups it can resolve safely are
// fixed there. (Historical note: this triage used to decide whether a Claude agent was needed; what
// it called "escalations" are now simply open findings.)
//
// Three recorded reviews (Dec 2026) showed where the agent's time went: it restated the dedup report,
// confirmed the generated files follow the architecture, and once removed an unused numeric-suffix
// copy of a method. Everything but that removal is mechanical, so it is done here, from the same AST
// helpers the converter and `npm run dedup` use. The agent is still run, but only for the findings it
// can act on ("escalations"); everything else is settled with the same rule the agent applies:
// BLOCKED while unresolved blocking duplication remains, otherwise PASS.
//
// What escalates, and why:
//   - any blocking finding in the dedup report (two components in this model declaring one element,
//     two methods with the same recorded steps, a page class shared with another case);
//   - an element or method that a component *created by this run* redeclares from an existing one —
//     a reuse miss the agent can fix by delegating;
//   - two members of one class touched by this run that are the same locator or the same method
//     body, or a numeric-suffix sibling (`search2` beside `search`);
//   - raw `page.getBy…()`/`page.locator()` calls in this run's spec or page object, which should go
//     through a component method;
//   - a converter warning that it reused a member by name without being able to confirm it.
// What does not: the same element also declared by an *older* component this run did not create.
// Moving it means rewiring other cases' page objects, which the agent has always (correctly) left to
// pom-architect; it is reported as an open finding instead.
//
// A finding the agent has already reviewed is not escalated again while its code is unchanged (the
// keys are content hashes, kept in .automation/reviews/dedup-acknowledged.json). Left in place under a
// PASS, the agent judged it acceptable and it stops blocking; under BLOCKED it keeps blocking.

export interface DedupEscalation {
  /** Content hash of what was found; changes when the code involved changes. */
  key: string;
  reason: string;
  file?: string;
}

/** Two or more members of one class that are the same locator, or have the same method body. */
export interface DuplicateGroup {
  kind: 'same-locator' | 'same-method';
  file: string;
  className: string;
  names: string[];
  /** The key of the finding this group produced. */
  key: string;
}

export interface DedupTriage {
  /** Each finding carries its rule (DG-001..DG-007) and the key of the item it reports. */
  findings: (ReviewFinding & { key: string })[];
  groups: DuplicateGroup[];
  /** Items that need judgement beyond the safe fixes (formerly handed to the AI agent). */
  escalations: DedupEscalation[];
  /** Items a former AI review already judged, with the code unchanged since. */
  acknowledged: DedupEscalation[];
  verdict: 'PASS' | 'BLOCKED';
}

interface Candidate extends DedupEscalation {
  severity: ReviewFinding['severity'];
  escalate: boolean;
  rule: string;
  group?: DuplicateGroup;
}

const hash = (...parts: string[]) =>
  createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 16);

export async function triageDuplication(
  manifest: ReviewManifest,
  dir = reviewsDir(),
  root = automationRoot(),
): Promise<DedupTriage> {
  const resolve = (file: string) => path.resolve(root, file);
  // On a shared component this run only extended, compare just the methods this case calls: the
  // rest belong to other cases and were judged when those were reviewed.
  const driven = new Set(
    (manifest.scope?.workflow ?? []).map((call) => call.slice(0, call.indexOf('('))),
  );
  const candidates: Candidate[] = [];
  const runFiles = manifest.generatedFiles.filter((f) => f.status !== 'unchanged');
  const statusOf = new Map(manifest.generatedFiles.map((f) => [f.path, f.status]));

  // 1. The dedup report: the structural comparison `npm run dedup` already made.
  const report = await readReport(manifest, root);
  for (const finding of report?.findings ?? []) {
    const ownFile = finding.filePaths[0] ? posixRelative(finding.filePaths[0], root) : undefined;
    const createdHere = ownFile !== undefined && statusOf.get(ownFile) === 'created';
    const escalate = finding.severity === 'blocking' || createdHere;
    candidates.push({
      key: hash('report', finding.kind, finding.description),
      rule: 'DG-001',
      severity: finding.severity,
      file: ownFile,
      escalate,
      reason:
        finding.severity === 'blocking'
          ? `${finding.description} ${finding.suggestedResolution}`
          : createdHere
            ? `${finding.description} ${ownFile} was created by this run, so it should reuse the existing member instead of redeclaring it.`
            : `${finding.description} The other copies are in components this run did not create; consolidating them rewires other cases' page objects — pom-architect review required.`,
    });
  }

  // 2. The run's own classes, read back from disk (the agents may already have edited them).
  const otherMethods = await methodFingerprintsOutside(new Set(runFiles.map((f) => f.path)), root);
  for (const file of runFiles) {
    if (!/^src\/pom\/(components|pages)\/.+\.ts$/.test(file.path)) continue;
    const absolute = resolve(file.path);
    if (!(await exists(absolute))) continue;
    const source = await readTextFile(absolute);
    for (const className of classNamesIn(source)) {
      candidates.push(...withinClass(file.path, className, source));
      if (file.path.startsWith('src/pom/components/')) {
        candidates.push(
          ...acrossComponents(file.path, file.status, className, source, otherMethods, driven),
        );
      }
    }
  }

  // 3. Recorder steps typed straight into this run's spec or page object.
  for (const file of manifest.generatedFiles) {
    if (!/^(tests\/.+\.spec\.ts|src\/pom\/pages\/.+\.ts)$/.test(file.path)) continue;
    const absolute = resolve(file.path);
    if (!(await exists(absolute))) continue;
    const lines = (await readTextFile(absolute)).split(/\r?\n/);
    lines.forEach((line, i) => {
      if (!/\bpage\s*\.\s*(getBy\w+|locator)\s*\(/.test(line)) return;
      candidates.push({
        key: hash('raw-locator', file.path, line.trim()),
        rule: 'DG-006',
        severity: 'blocking',
        file: file.path,
        escalate: true,
        reason: `${file.path}:${i + 1} calls a locator directly (\`${line.trim()}\`) instead of going through a component method.`,
      });
    });
  }

  // 4. Converter warnings about a member it reused on its name alone.
  for (const warning of manifest.converterWarnings) {
    if (!/reused because its name matches/.test(warning)) continue;
    candidates.push({
      key: hash('name-only-reuse', warning),
      rule: 'DG-007',
      severity: 'blocking',
      escalate: true,
      reason: warning,
    });
  }

  const reviewed = await readAcknowledged(dir);
  const unique = [...new Map(candidates.map((c) => [c.key, c])).values()];
  const escalations: DedupEscalation[] = [];
  const acknowledged: DedupEscalation[] = [];
  for (const candidate of unique) {
    if (!candidate.escalate) continue;
    const entry = { key: candidate.key, reason: candidate.reason, file: candidate.file };
    (reviewed.has(candidate.key) ? acknowledged : escalations).push(entry);
  }

  // An item the agent reviewed and left in place, unchanged, under a PASS was judged acceptable by
  // it: it no longer blocks. Under BLOCKED the agent could not resolve it: it still blocks, but
  // asking the agent again about identical code would only repeat that answer.
  const findings: DedupTriage['findings'] = [];
  let blockingOpen = false;
  for (const c of unique) {
    const earlier = reviewed.get(c.key);
    const accepted = !!earlier && earlier.outcome !== 'BLOCKED';
    const severity = accepted && c.severity === 'blocking' ? 'info' : c.severity;
    if (severity === 'blocking') blockingOpen = true;
    findings.push({
      key: c.key,
      rule: c.rule,
      severity,
      resolution: 'open',
      ...(c.file ? { file: c.file } : {}),
      description: !earlier
        ? c.reason
        : accepted
          ? `${c.reason} (Reviewed by dedup-guardian for ${earlier.caseSlug} and left as is under ` +
            'a PASS: judged acceptable.)'
          : `${c.reason} (dedup-guardian could not resolve it for ${earlier.caseSlug}; still ` +
            'blocking.)',
    });
  }
  const groups = unique.flatMap((c) => (c.group ? [c.group] : []));
  return {
    findings,
    groups,
    escalations,
    acknowledged,
    verdict: blockingOpen ? 'BLOCKED' : 'PASS',
  };
}

function withinClass(file: string, className: string, source: string): Candidate[] {
  const found: Candidate[] = [];
  const chains = existingLocatorChainsByName(source, file, className);
  const methods = methodShapesByName(source, className);

  const bySignature = new Map<string, string[]>();
  for (const [name, chain] of chains) {
    const signature = chainSignature(chain);
    bySignature.set(signature, [...(bySignature.get(signature) ?? []), name]);
  }
  for (const [signature, names] of bySignature) {
    if (names.length < 2) continue;
    const key = hash('same-locator', className, signature, names.join(','));
    found.push({
      key,
      rule: 'DG-002',
      group: { kind: 'same-locator', file, className, names, key },
      severity: 'blocking',
      file,
      escalate: true,
      reason: `${className} declares the same locator ${names.length} times: ${names.join(', ')}. Keep one and point its users at it.`,
    });
  }

  const byBody = new Map<string, string[]>();
  for (const [name, shape] of methods) {
    if (!shape.callable || shape.fingerprint.endsWith('|')) continue;
    byBody.set(shape.fingerprint, [...(byBody.get(shape.fingerprint) ?? []), name]);
  }
  for (const [fingerprint, names] of byBody) {
    if (names.length < 2) continue;
    const key = hash('same-method', className, fingerprint, names.join(','));
    found.push({
      key,
      rule: 'DG-003',
      group: { kind: 'same-method', file, className, names, key },
      severity: 'blocking',
      file,
      escalate: true,
      reason: `${className} has methods with identical bodies: ${names.join(', ')}. Keep one and update its callers.`,
    });
  }

  const members = new Set([...chains.keys(), ...methods.keys()]);
  for (const name of members) {
    const match = /^(.*[A-Za-z])(\d+)$/.exec(name);
    if (!match || !members.has(match[1]!)) continue;
    const body = methods.get(name)?.fingerprint ?? JSON.stringify(chains.get(name) ?? null);
    found.push({
      key: hash('numeric-suffix', className, name, body),
      rule: 'DG-004',
      severity: 'blocking',
      file,
      escalate: true,
      reason: `${className}.${name} is a numeric-suffix sibling of ${className}.${match[1]}: either the same member (merge them) or a different one that needs a descriptive name.`,
    });
  }
  return found;
}

function acrossComponents(
  file: string,
  status: string,
  className: string,
  source: string,
  others: Map<string, string[]>,
  driven: Set<string>,
): Candidate[] {
  const found: Candidate[] = [];
  const chains = existingLocatorChainsByName(source, file, className);
  for (const [name, shape] of methodShapesByName(source, className)) {
    if (!shape.callable || shape.fingerprint.endsWith('|')) continue;
    if (status !== 'created' && !driven.has(`${className}.${name}`)) continue;
    const fingerprint = resolvedFingerprint(shape.fingerprint, chains);
    const owners = (others.get(fingerprint) ?? []).filter((o) => !o.startsWith(`${className}.`));
    if (owners.length === 0) continue;
    const createdHere = status === 'created';
    found.push({
      key: hash('cross-method', className, name, fingerprint, owners.join(',')),
      rule: 'DG-005',
      severity: 'info',
      file,
      escalate: createdHere,
      reason: createdHere
        ? `${className}.${name}() has the same body as ${owners.join(', ')}; ${file} was created by this run, so it should call the existing method instead.`
        : `${className}.${name}() has the same body as ${owners.join(', ')} in components this run did not create — pom-architect review required to consolidate.`,
    });
  }
  return found;
}

/** fingerprint -> "Class.method" for every component method outside the run's own files. */
async function methodFingerprintsOutside(
  runFiles: Set<string>,
  root: string,
): Promise<Map<string, string[]>> {
  const index = new Map<string, string[]>();
  // Only the folders this run's components are in: another site's login form having the same steps is
  // not duplication, since the two sites change independently.
  const folders = new Set(
    [...runFiles].filter((f) => f.startsWith('src/pom/components/')).map((f) => path.dirname(f)),
  );
  const candidates = await Promise.all(
    [...folders].map((folder) => listFiles(path.join(root, folder), '.ts')),
  );
  for (const filePath of candidates.flat()) {
    const relative = path.relative(root, filePath).split(path.sep).join('/');
    if (runFiles.has(relative) || filePath.endsWith('base.component.ts')) continue;
    const source = await readTextFile(filePath);
    for (const className of classNamesIn(source)) {
      const chains = existingLocatorChainsByName(source, filePath, className);
      for (const [name, shape] of methodShapesByName(source, className)) {
        if (!shape.callable || shape.fingerprint.endsWith('|')) continue;
        const fingerprint = resolvedFingerprint(shape.fingerprint, chains);
        index.set(fingerprint, [...(index.get(fingerprint) ?? []), `${className}.${name}`]);
      }
    }
  }
  return index;
}

// A method body refers to its locators by property name, and two components can give different
// elements the same name (`viewButton`). Comparing across classes therefore swaps each `this.<name>`
// that is a locator for the locator itself.
function resolvedFingerprint(fingerprint: string, chains: Map<string, LocatorStep[]>): string {
  return fingerprint.replace(/:this\.([A-Za-z_$][\w$]*)/g, (whole, name: string) => {
    const chain = chains.get(name);
    return chain ? `:this.<${chainSignature(chain)}>` : whole;
  });
}

function classNamesIn(source: string): string[] {
  const names: string[] = [];
  const sourceFile = ts.createSourceFile('x.ts', source, ts.ScriptTarget.ES2022, true);
  ts.forEachChild(sourceFile, (node) => {
    if (ts.isClassDeclaration(node) && node.name) names.push(node.name.text);
  });
  return names;
}

async function readReport(
  manifest: ReviewManifest,
  root: string,
): Promise<DedupReport | undefined> {
  if (!manifest.dedup.reportPath) return undefined;
  const reportFile = path.resolve(root, manifest.dedup.reportPath);
  return (await exists(reportFile)) ? readJson<DedupReport>(reportFile) : undefined;
}

// Models store absolute paths, which stop matching once the project folder moves; compare by the
// repo-relative tail instead.
function posixRelative(filePath: string, root: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const at = normalized.lastIndexOf('/src/pom/');
  if (at >= 0) return normalized.slice(at + 1);
  return path.relative(root, filePath).split(path.sep).join('/');
}

// ---------------------------------------------------------------------------------------------
// Escalations the agent has already reviewed

interface AcknowledgedFile {
  version: 1;
  keys: Record<string, { at: string; caseSlug: string; outcome?: string }>;
}

const ACK_LIMIT = 500;

function acknowledgedPath(dir: string): string {
  return path.join(dir, 'dedup-acknowledged.json');
}

async function readAcknowledged(
  dir: string,
): Promise<Map<string, AcknowledgedFile['keys'][string]>> {
  try {
    return new Map(Object.entries((await readJson<AcknowledgedFile>(acknowledgedPath(dir))).keys));
  } catch {
    return new Map();
  }
}

/** Called once dedup-guardian has completed: what it was handed is now reviewed. */
export async function acknowledgeEscalations(
  caseSlug: string,
  escalations: DedupEscalation[],
  outcome: string | undefined,
  dir = reviewsDir(),
): Promise<void> {
  if (escalations.length === 0) return;
  let file: AcknowledgedFile = { version: 1, keys: {} };
  try {
    file = await readJson<AcknowledgedFile>(acknowledgedPath(dir));
  } catch {
    // First acknowledgement.
  }
  const at = new Date().toISOString();
  for (const { key } of escalations) file.keys[key] = { at, caseSlug, outcome };
  const entries = Object.entries(file.keys).sort(([, a], [, b]) => a.at.localeCompare(b.at));
  file.keys = Object.fromEntries(entries.slice(-ACK_LIMIT));
  await writeJson(acknowledgedPath(dir), file);
}

/** The report text stored for a deterministically settled stage, in the agent's own format. */
export function triageReport(triage: DedupTriage): string {
  const listed = (items: ReviewFinding[]) =>
    items.length
      ? items.map((f, i) => `- DUP-${i + 1} [${f.severity}] ${f.description}`).join('\n')
      : '- None.';
  const blocking = triage.findings.filter((f) => f.severity === 'blocking');
  return [
    '## Deduplication Status',
    '',
    triage.verdict,
    '',
    'Checked locally (src/core/dedup-analysis.ts, src/agents/dedup-guardian.ts), no model call:',
    "the dedup report, repeated locators, method bodies and numeric-suffix members in this run's",
    "classes, method bodies against every other component, and raw locator calls in this run's spec",
    'and page object.',
    '',
    '## Duplicate Groups Detected',
    '',
    listed(triage.findings),
    '',
    '## Auto-Fixes Applied',
    '',
    '- None (the triage only detects).',
    '',
    '## Unresolved Blocking Duplicates',
    '',
    blocking.length ? listed(blocking) : 'No unresolved blocking duplication remains.',
    '',
    '## Final Pipeline Decision',
    '',
    triage.verdict === 'PASS'
      ? 'PASS — no blocking duplication remains'
      : 'BLOCKED — unresolved duplication remains',
  ].join('\n');
}
