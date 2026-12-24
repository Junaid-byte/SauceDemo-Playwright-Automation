import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { automationRoot } from '../core/paths';
import { locatorHealerWork } from './agent-work';
import { AGENT_HEAL_STATUSES, healerMode, healerReportsDir } from './config';
import type { HealReport } from './types';

// The recording pipeline's deterministic heal check: run one case's spec once, in Chromium, with the
// runtime healer on, and summarize what the healing report says. No AI is involved. Used by
// `npm run heal` and by the automatic review's playback (src/agents/run-local-review.ts), whose
// locator-healer stage then reads the report.

export type HealCheckStatus =
  'clean' | 'healed' | 'unresolved' | 'not-locator' | 'test-failed' | 'skipped' | 'error';

export interface HealCheckSummary {
  status: HealCheckStatus;
  reason?: string;
  reportPath: string | null;
  healed: number;
  unresolved: number;
  durationMs: number;
  /** The broken locators left for the locator-healer agent (see agent-work.ts), when any. */
  signature?: string;
  specs?: string[];
  /** The spec process's exit code, and whether it passed (0). */
  exitCode?: number | null;
  passed?: boolean;
}

export interface HealCheckParams {
  specPath: string;
  caseSlug?: string;
  project?: string;
  log?: (line: string) => void;
  /** Child process time limit. */
  timeoutMs?: number;
  /** Extra environment for the spec run, e.g. QA_LOCATOR_HEALER=report for a confirmation run. */
  env?: Record<string, string>;
}

const UNRESOLVED = AGENT_HEAL_STATUSES;

export function summarizeReport(
  report: HealReport | undefined,
  exitCode: number | null,
): Pick<HealCheckSummary, 'status' | 'healed' | 'unresolved' | 'reason'> {
  const events = report?.events ?? [];
  const healed = events.filter(
    (e) => e.status === 'HEALED' || e.status === 'HEALED_IN_MEMORY',
  ).length;
  const unresolved = events.filter((e) => UNRESOLVED.has(e.status)).length;
  const notLocator = events.filter((e) => e.status === 'NOT_LOCATOR').length;
  if (unresolved > 0) {
    return {
      status: 'unresolved',
      healed,
      unresolved,
      reason: `${unresolved} locator issue(s) need review`,
    };
  }
  if (healed > 0) return { status: 'healed', healed, unresolved };
  if (notLocator > 0) {
    return {
      status: 'not-locator',
      healed,
      unresolved,
      reason: events.find((e) => e.status === 'NOT_LOCATOR')?.failure.reason,
    };
  }
  if (exitCode === 0) return { status: 'clean', healed, unresolved };
  return {
    status: 'test-failed',
    healed,
    unresolved,
    reason: 'the spec failed for a reason that is not a locator (see the test output)',
  };
}

export async function runHealCheck(params: HealCheckParams): Promise<HealCheckSummary> {
  const log = params.log ?? console.log;
  const started = Date.now();
  const done = (partial: Omit<HealCheckSummary, 'durationMs'>): HealCheckSummary => ({
    ...partial,
    durationMs: Date.now() - started,
  });
  if (healerMode() === 'off') {
    return done({
      status: 'skipped',
      reason: 'QA_LOCATOR_HEALER=off',
      reportPath: null,
      healed: 0,
      unresolved: 0,
    });
  }

  const root = automationRoot();
  const reportId = `${params.caseSlug ?? 'adhoc'}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const reporters = [
    './src/reporters/clickable-paths.reporter.ts',
    './src/reporters/locator-healer.reporter.ts',
    'line',
  ].join(',');
  const args = [
    path.join(root, 'node_modules', '@playwright', 'test', 'cli.js'),
    'test',
    params.specPath,
    `--project=${params.project ?? 'chromium'}`,
    `--reporter=${reporters}`,
  ];
  log(
    `Heal check: npx playwright test ${params.specPath} --project=${params.project ?? 'chromium'}`,
  );

  let exitCode: number | null;
  try {
    exitCode = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(process.execPath, args, {
        cwd: root,
        env: {
          ...process.env,
          QA_LOCATOR_HEALER_REPORT_ID: reportId,
          ...(params.caseSlug ? { QA_LOCATOR_HEALER_CASE: params.caseSlug } : {}),
          ...params.env,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const forward = (chunk: Buffer) => {
        for (const line of chunk.toString('utf-8').split(/\r?\n/))
          if (line.trim()) log(`  ${line}`);
      };
      child.stdout.on('data', forward);
      child.stderr.on('data', forward);
      const timer = setTimeout(() => {
        child.kill();
        reject(
          new Error(
            `the spec did not finish within ${Math.round((params.timeoutMs ?? 600_000) / 60000)} minutes`,
          ),
        );
      }, params.timeoutMs ?? 600_000);
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
  } catch (error) {
    return done({
      status: 'error',
      reason: error instanceof Error ? error.message : String(error),
      reportPath: null,
      healed: 0,
      unresolved: 0,
    });
  }

  const reportFile = path.join(healerReportsDir(), `${reportId}.json`);
  let report: HealReport | undefined;
  try {
    report = JSON.parse(await fs.readFile(reportFile, 'utf-8')) as HealReport;
  } catch {
    report = undefined; // No locator events at all: the reporter writes nothing.
  }
  const summary = summarizeReport(report, exitCode);
  const work = report ? locatorHealerWork(report.events, root) : undefined;
  return done({
    ...summary,
    exitCode,
    passed: exitCode === 0,
    ...(work ? { signature: work.signature, specs: work.specs } : {}),
    reportPath: report
      ? path
          .relative(root, reportFile.replace(/\.json$/, '.md'))
          .split(path.sep)
          .join('/')
      : null,
  });
}

export function describeHealCheck(
  summary: Pick<HealCheckSummary, 'status' | 'reason' | 'healed' | 'unresolved' | 'reportPath'>,
): string {
  const head = `[playback] ${summary.status}`;
  const counts =
    summary.healed || summary.unresolved
      ? ` - ${summary.healed} healed, ${summary.unresolved} need review`
      : '';
  const reason = summary.reason ? ` - ${summary.reason}` : '';
  const report = summary.reportPath ? ` -> ${summary.reportPath}` : '';
  return `${head}${counts}${reason}${report} · deterministic, no model call`;
}
