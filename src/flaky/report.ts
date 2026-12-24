import fs from 'node:fs/promises';
import path from 'node:path';
import { countByStatus, renderReportMarkdown } from '../healer/report';
import type { HealEvent, HealReport, ReportedEvent } from '../healer/types';
import { describeCause } from './classify';
import { fixesFile, reportsDir } from './history';
import type { Snapshot } from './scan';
import type { FlakyClass, Owner, RiskFinding, RootCause } from './types';

// The flaky layer's report: one entry per test, in plain language, with the fields a person needs —
// executions, results, classification, root cause, files modified, fix applied, other affected tests,
// regression results and final status — and nothing about tokens or internals. Written as JSON (the
// flaky-healer agent's input: each OPEN entry owned by flaky-healer is a work order) and Markdown.

export type FinalStatus =
  | 'STABLE'
  | 'OPEN'
  | 'NOT_FLAKY'
  | 'HANDED_OFF'
  | 'INCONCLUSIVE'
  | 'FIXED_VERIFIED'
  | 'STILL_FLAKY'
  | 'REGRESSION';

export type RegressionResult = 'passed' | 'REGRESSION' | 'PRE_EXISTING' | 'UNATTRIBUTED';

export interface FailureExample {
  signature: string;
  count: number;
  location?: string;
  message?: string;
  /** error-context.md / trace / screenshot of one failing attempt. */
  artifacts?: string[];
}

export interface FlakyEntry {
  test: string;
  spec: string;
  project: string;
  executions: number;
  passed: number;
  failed: number;
  environmentFailures: number;
  classification: FlakyClass;
  rootCause: RootCause;
  rootCauseDetail: string;
  owner: Owner;
  reason: string;
  /** Observed failure rate, used by --verify to size its repeats. */
  failureRate: number;
  passesBeforeSwitch?: number;
  codeHash?: string;
  evidence: RiskFinding[];
  failures: FailureExample[];
  otherAffected: string[];
  filesModified: string[];
  fixApplied?: string;
  regression?: { spec: string; result: RegressionResult }[];
  verification?: { runs: number; passed: number; failed: number; confidence: number };
  finalStatus: FinalStatus;
  nextStep: string;
}

export interface FlakyReport {
  version: 1;
  runId: string;
  generatedAt: string;
  mode: 'history' | 'detect' | 'verify';
  project?: string;
  entries: FlakyEntry[];
  notes: string[];
  /** File and scope hashes at detection time: --verify diffs against them. */
  snapshot?: Snapshot;
}

const pct = (n: number) => `${Math.round(n * 100)}%`;
const list = (items: string[], max = 6) =>
  items.length === 0
    ? '—'
    : items.length <= max
      ? items.join(', ')
      : `${items.slice(0, max).join(', ')}, … (+${items.length - max})`;

export function renderEntry(entry: FlakyEntry): string {
  const lines = [
    `Test:            ${entry.test}`,
    `Executions:      ${entry.executions} (${entry.passed} passed, ${entry.failed} failed${entry.environmentFailures ? `, ${entry.environmentFailures} environment` : ''})`,
    `Classification:  ${entry.classification} — ${entry.reason}`,
    `Root cause:      ${entry.rootCause} — ${entry.rootCauseDetail}`,
    `Owner:           ${entry.owner}`,
  ];
  if (entry.evidence.length) {
    lines.push(
      entry.classification === 'STABLE'
        ? 'Risks:           (not failing now; worth knowing if it ever does)'
        : 'Evidence:',
    );
  }
  for (const finding of entry.evidence) {
    lines.push(
      `  ${finding.rule}: ${finding.file}${finding.line ? `:${finding.line}` : ''} — ${finding.description}`,
    );
  }
  for (const failure of entry.failures.slice(0, 3)) {
    lines.push(
      `  failure ×${failure.count}: ${failure.location ?? '?'} — ${(failure.message ?? failure.signature).split('\n')[0]}`,
    );
    if (failure.artifacts?.length) lines.push(`    evidence: ${failure.artifacts.join(', ')}`);
  }
  lines.push(
    `Files modified:  ${list(entry.filesModified)}`,
    `Fix applied:     ${entry.fixApplied ?? '—'}`,
    `Other affected:  ${list(entry.otherAffected)}`,
  );
  if (entry.verification) {
    lines.push(
      `Verification:    ${entry.verification.passed}/${entry.verification.runs} clean runs (confidence ${pct(entry.verification.confidence)})`,
    );
  }
  lines.push(
    `Regression:      ${
      entry.regression
        ? entry.regression.length === 0
          ? 'no other test runs the changed code'
          : list(
              entry.regression.map((r) => `${r.spec} ${r.result}`),
              10,
            )
        : 'not run yet'
    }`,
    `Final status:    ${entry.finalStatus}`,
    `Next step:       ${entry.nextStep}`,
  );
  return lines.join('\n');
}

export function renderMarkdown(report: FlakyReport): string {
  const tally = new Map<string, number>();
  for (const e of report.entries) tally.set(e.finalStatus, (tally.get(e.finalStatus) ?? 0) + 1);
  const summary = [...tally].map(([status, n]) => `${status}: ${n}`).join(', ') || 'no tests';
  return [
    `# Flaky test report — ${report.runId}`,
    '',
    `Generated ${report.generatedAt} · ${report.mode}${report.project ? ` · ${report.project}` : ''} · local only, no AI calls`,
    '',
    `Summary: ${summary}`,
    ...(report.notes.length ? ['', ...report.notes.map((n) => `- ${n}`)] : []),
    '',
    ...report.entries.map((entry) => ['```text', renderEntry(entry), '```', ''].join('\n')),
  ].join('\n');
}

/** Prints a report to the terminal: `npm run flaky`, and the automatic check after a recording. */
export function printReport(
  report: FlakyReport,
  reportPath: string,
  root: string,
  log: (line: string) => void = console.log,
): void {
  log('');
  for (const note of report.notes) log(`Note: ${note}`);
  for (const entry of report.entries) log(`\n${renderEntry(entry)}`);
  if (report.entries.length === 0) log('Nothing to report.');
  log(
    `\nReport: ${path.relative(root, reportPath).split(path.sep).join('/')} · local only, no AI calls`,
  );
  if (report.entries.some((e) => e.owner === 'flaky-healer' && e.finalStatus === 'OPEN')) {
    log(
      'To fix the OPEN entries owned by flaky-healer, ask Claude Code to run the flaky-healer agent on ' +
        '.automation/flaky/reports/latest.json (it uses your Claude Code session; nothing here starts it).',
    );
  }
}

/** Writes <runId>.{json,md} and latest.{json,md}; returns the Markdown path. */
export async function writeReport(dir: string, report: FlakyReport): Promise<string> {
  const out = reportsDir(dir);
  await fs.mkdir(out, { recursive: true });
  const json = `${JSON.stringify(report, null, 2)}\n`;
  const markdown = renderMarkdown(report);
  await fs.writeFile(path.join(out, `${report.runId}.json`), json, 'utf-8');
  await fs.writeFile(path.join(out, `${report.runId}.md`), markdown, 'utf-8');
  await fs.writeFile(path.join(out, 'latest.json'), json, 'utf-8');
  await fs.writeFile(path.join(out, 'latest.md'), markdown, 'utf-8');
  return path.join(out, `${report.runId}.md`);
}

/** The newest detection report that covers `spec` (what --verify compares against). */
export async function latestDetectionFor(
  dir: string,
  spec: string,
): Promise<FlakyReport | undefined> {
  let names: string[];
  try {
    names = (await fs.readdir(reportsDir(dir))).filter(
      (n) => n.endsWith('.json') && n !== 'latest.json',
    );
  } catch {
    return undefined;
  }
  for (const name of names.sort().reverse()) {
    try {
      const report = JSON.parse(
        await fs.readFile(path.join(reportsDir(dir), name), 'utf-8'),
      ) as FlakyReport;
      if (report.mode === 'detect' && report.entries.some((e) => e.spec === spec)) return report;
    } catch {
      // An unreadable report is skipped.
    }
  }
  return undefined;
}

export async function appendFix(dir: string, entry: FlakyEntry, runId: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  const line = {
    at: new Date().toISOString(),
    runId,
    test: entry.test,
    status: entry.finalStatus,
    classification: entry.classification,
    rootCause: entry.rootCause,
    filesModified: entry.filesModified,
    fixApplied: entry.fixApplied,
    verification: entry.verification,
    regression: entry.regression,
  };
  await fs.appendFile(fixesFile(dir), `${JSON.stringify(line)}\n`, 'utf-8');
}

/**
 * For LOCATOR_DRIFT: the heal events of the detection runs as a healer-format report, under
 * .automation/locator-healer/reports/flaky-<id>.{json,md} — never latest.json, which stays the
 * locator-healer agent's own input. The agent can be pointed at this report by name.
 */
export async function writeHealerReport(
  root: string,
  runId: string,
  events: HealEvent[],
): Promise<string | undefined> {
  if (events.length === 0) return undefined;
  const reported: ReportedEvent[] = events.map((event) => ({
    ...event,
    pomUpdate: {
      status: 'SKIPPED',
      detail: 'flaky detection runs the healer in report mode and never writes the POM',
    },
  }));
  const id = runId.startsWith('flaky-') ? runId : `flaky-${runId}`;
  const report: HealReport = {
    version: 1,
    runId: id,
    generatedAt: new Date().toISOString(),
    mode: 'report',
    persistence: 'report only (flaky detection)',
    events: reported,
    counts: countByStatus(reported),
  };
  const out = path.join(root, '.automation', 'locator-healer', 'reports');
  await fs.mkdir(out, { recursive: true });
  await fs.writeFile(path.join(out, `${id}.json`), `${JSON.stringify(report, null, 2)}\n`, 'utf-8');
  await fs.writeFile(path.join(out, `${id}.md`), renderReportMarkdown(report), 'utf-8');
  return path.posix.join('.automation', 'locator-healer', 'reports', `${id}.md`);
}

/** What to do next, as a command or an agent to ask for. */
export function nextStepFor(
  entry: Pick<FlakyEntry, 'classification' | 'owner' | 'spec' | 'finalStatus'>,
  healerReport?: string,
): string {
  const spec = entry.spec;
  switch (entry.finalStatus) {
    case 'STABLE':
      return 'nothing to do';
    case 'FIXED_VERIFIED':
      return 'done';
    case 'REGRESSION':
      return (
        'the fix broke another test: revert or adjust it, then `npm run flaky -- --verify --spec ' +
        spec +
        '`'
      );
    case 'STILL_FLAKY':
      return 'the fix did not hold: ask Claude Code to run the flaky-healer agent again on .automation/flaky/reports/latest.json';
    default:
      break;
  }
  if (
    entry.classification === 'INSUFFICIENT_EVIDENCE' ||
    entry.classification === 'SUSPECTED_FLAKY' ||
    entry.classification === 'NO_DATA'
  ) {
    return `npm run flaky -- --spec ${spec}`;
  }
  if (entry.classification === 'ENVIRONMENT')
    return `re-run later: npm run flaky -- --spec ${spec}`;
  switch (entry.owner) {
    case 'locator-healer':
      return healerReport
        ? `npm run heal -- --spec ${spec} (or ask Claude Code to run the locator-healer agent on ${healerReport})`
        : `npm run heal -- --spec ${spec}`;
    case 'flaky-healer':
      return 'ask Claude Code to run the flaky-healer agent on .automation/flaky/reports/latest.json';
    case 'person':
      return 'a person: check the failure evidence (error-context.md) — not something to heal automatically';
    default:
      return 'nothing to do';
  }
}

export { describeCause };
