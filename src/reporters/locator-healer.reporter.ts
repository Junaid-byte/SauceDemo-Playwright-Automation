import fs from 'node:fs/promises';
import path from 'node:path';
import type { FullConfig, Reporter, Suite, TestCase, TestResult } from '@playwright/test/reporter';
import { markPlaywrightRunEnded, markPlaywrightRunStarted } from '../agents/file-lock';
import { autoReviewDisabled, locatorHealerAgentAuto } from '../core/review-config';
import {
  HEAL_EVENTS_ATTACHMENT,
  backupsDir,
  describePersistence,
  fingerprintsPath,
  healerMode,
  healerReportsDir,
  healerStateDir,
  historyPath,
  onCi,
  pendingFingerprintsDir,
  persistenceAllowed,
} from '../healer/config';
import { persistRepairs } from '../healer/persist';
import { consoleSummary, countByStatus, renderReportMarkdown } from '../healer/report';
import type { HealEvent, HealReport, ReportedEvent } from '../healer/types';

// The runner-process half of the self-healing locator engine (src/healer/runtime.ts is the worker
// half). Workers attach their heal events to each test; this collects them and, once every test has
// finished — so no worker is still running and nothing is written mid-run — decides which verified
// repairs are written to the POM (src/healer/persist.ts), merges new element fingerprints, and writes
// the healing report to .automation/locator-healer/reports/. Silent when nothing was healed or
// reported, and a no-op with QA_LOCATOR_HEALER=off.
//
// Then the local locator-healer agent (src/agents/locator-healer.ts) turns the report into its stage
// result — HEALED, NEEDS_MANUAL_REVIEW or FAILED — records it in .automation/reviews/
// locator-healer.review.json and prints the agents summary. In-process, no model, no network. Not on
// CI, not in report mode, and not for the review's own playback (QA_LOCATOR_HEALER_REPORT_ID): that
// one is assessed by the review that started it.
//
// A run of the browser projects also holds a Playwright-run lock (.automation/locks/) from onBegin to
// onEnd, so the review agents never edit POM files while a spec is executing them.

/** Projects that execute no product page objects, so a run of only these takes no run lock. */
const NON_BROWSER_PROJECTS = new Set(['unit', 'healer']);

/** Why a test run must not run the locator-healer stage by itself, or undefined when it may. */
export function locatorHealerAgentBlocked(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (env.QA_LOCATOR_HEALER_REPORT_ID?.trim()) return 'an `npm run heal` run';
  if (healerMode(env) !== 'on') return `QA_LOCATOR_HEALER=${healerMode(env)}`;
  if (onCi(env)) return 'CI';
  if (!locatorHealerAgentAuto(env)) return 'QA_LOCATOR_HEALER_AGENT=off';
  if (autoReviewDisabled(env)) return 'QA_AUTO_REVIEW=off';
  return undefined;
}

export function eventsFromAttachments(result: Pick<TestResult, 'attachments'>): HealEvent[] {
  const events: HealEvent[] = [];
  for (const attachment of result.attachments) {
    if (attachment.name !== HEAL_EVENTS_ATTACHMENT || !attachment.body) continue;
    try {
      const parsed = JSON.parse(attachment.body.toString('utf-8')) as HealEvent[];
      if (Array.isArray(parsed)) events.push(...parsed.filter((e) => e?.version === 1));
    } catch {
      // A malformed attachment is skipped rather than failing the run's report.
    }
  }
  return events;
}

/** A run id that sorts by time; `npm run heal` passes its own so it can find the report. */
export function makeRunId(now = new Date()): string {
  return process.env.QA_LOCATOR_HEALER_REPORT_ID?.trim() || now.toISOString().replace(/[:.]/g, '-');
}

async function prettierFormat(
  statement: string,
  indent: string,
  filePath: string,
): Promise<string> {
  try {
    const prettier = await import('prettier');
    const config = (await prettier.resolveConfig(filePath)) ?? {};
    const printWidth =
      (typeof config.printWidth === 'number' ? config.printWidth : 100) - indent.length;
    const out = await prettier.format(statement, { ...config, filepath: filePath, printWidth });
    return out
      .trimEnd()
      .split('\n')
      .map((line, i) => (i === 0 ? line : `${indent}${line}`))
      .join('\n');
  } catch {
    return statement;
  }
}

async function mergeFingerprints(stateDir: string): Promise<void> {
  const pendingDir = pendingFingerprintsDir(stateDir);
  let names: string[];
  try {
    names = (await fs.readdir(pendingDir)).filter((n) => n.endsWith('.json'));
  } catch {
    return;
  }
  if (names.length === 0) return;
  const storePath = fingerprintsPath(stateDir);
  let store: Record<string, unknown> = {};
  try {
    store = JSON.parse(await fs.readFile(storePath, 'utf-8')) as Record<string, unknown>;
  } catch {
    // First merge.
  }
  for (const name of names) {
    const file = path.join(pendingDir, name);
    try {
      Object.assign(store, JSON.parse(await fs.readFile(file, 'utf-8')) as Record<string, unknown>);
      await fs.rm(file, { force: true });
    } catch {
      // A file still being written by a live worker is merged next run.
    }
  }
  await fs.mkdir(path.dirname(storePath), { recursive: true });
  await fs.writeFile(storePath, `${JSON.stringify(store, null, 2)}\n`, 'utf-8');
}

export default class LocatorHealerReporter implements Reporter {
  private readonly rootDir: string;
  private readonly events: HealEvent[] = [];

  private runLock = false;

  constructor(options: { configDir?: string } = {}) {
    this.rootDir = options.configDir ?? process.cwd();
  }

  // A v2 reporter (see version()) is called with the root suite only; v1 passed (config, suite).
  async onBegin(configOrSuite: FullConfig | Suite, maybeSuite?: Suite): Promise<void> {
    const suite = maybeSuite ?? (configOrSuite as Suite);
    if (!suite || !Array.isArray(suite.suites)) return;
    const browserRun = suite.suites.some(
      (project) =>
        !NON_BROWSER_PROJECTS.has(project.project()?.name ?? '') && project.allTests().length > 0,
    );
    if (!browserRun) return;
    try {
      await markPlaywrightRunStarted(this.rootDir);
      this.runLock = true;
    } catch {
      // The lock only makes the review agents wait; a run never fails over it.
    }
  }

  version(): 'v2' {
    return 'v2';
  }

  onTestEnd(_test: TestCase, result: TestResult): void {
    this.events.push(...eventsFromAttachments(result));
  }

  async onEnd(): Promise<void> {
    try {
      await this.finish();
    } finally {
      if (this.runLock) await markPlaywrightRunEnded(this.rootDir).catch(() => undefined);
    }
  }

  private async finish(): Promise<void> {
    if (healerMode() === 'off') return;
    const stateDir = healerStateDir();
    try {
      await mergeFingerprints(stateDir);
    } catch {
      // Fingerprints only sharpen later heals; losing one merge is harmless.
    }
    if (this.events.length === 0) return;

    const runId = makeRunId();
    let reported: ReportedEvent[];
    try {
      reported = await persistRepairs(this.events, {
        rootDir: this.rootDir,
        pomRoots: [path.join(this.rootDir, 'src', 'pom')],
        backupsDir: backupsDir(stateDir),
        runId,
        allowed: persistenceAllowed(),
        format: prettierFormat,
      });
    } catch (error) {
      reported = this.events.map((event) => ({
        ...event,
        pomUpdate: {
          status: 'SKIPPED' as const,
          detail: `the POM update step failed: ${String(error)}`,
        },
      }));
    }

    const report: HealReport = {
      version: 1,
      runId,
      generatedAt: new Date().toISOString(),
      mode: healerMode(),
      persistence: describePersistence(),
      events: reported,
      counts: countByStatus(reported),
    };
    const reportsDir = healerReportsDir(stateDir);
    await fs.mkdir(reportsDir, { recursive: true });
    const json = `${JSON.stringify(report, null, 2)}\n`;
    const markdown = renderReportMarkdown(report);
    await fs.writeFile(path.join(reportsDir, `${runId}.json`), json, 'utf-8');
    await fs.writeFile(path.join(reportsDir, `${runId}.md`), markdown, 'utf-8');
    await fs.writeFile(path.join(reportsDir, 'latest.json'), json, 'utf-8');
    await fs.writeFile(path.join(reportsDir, 'latest.md'), markdown, 'utf-8');
    const history = reported
      .map((e) =>
        JSON.stringify({
          at: e.at,
          runId,
          status: e.status,
          pomUpdate: e.pomUpdate.status,
          file: e.declaration?.file,
          member: e.declaration
            ? `${e.declaration.className}.${e.declaration.property}`
            : undefined,
          original: e.declaration?.expression ?? e.original,
          replacement: e.replacement?.expression,
          reason: e.failure.reason,
          test: e.test.title,
        }),
      )
      .join('\n');
    await fs.appendFile(historyPath(stateDir), `${history}\n`, 'utf-8');

    const rel = path
      .relative(this.rootDir, path.join(reportsDir, `${runId}.md`))
      .split(path.sep)
      .join('/');
    console.log(consoleSummary(report, rel));
    await this.runLocatorHealerStage(reported, rel);
  }

  private async runLocatorHealerStage(reported: ReportedEvent[], reportPath: string): Promise<void> {
    if (locatorHealerAgentBlocked()) return;
    try {
      // Loaded only when needed: an ordinary run with nothing to heal never pays for it.
      const { recordTestRunHealing } = await import('../agents/locator-healer');
      await recordTestRunHealing(reported, reportPath, { root: this.rootDir });
    } catch (error) {
      // Never fail a test run over the agent; the report is written and can be read by hand.
      console.log(`locator-healer could not record its result: ${String(error)}`);
    }
  }

  printsToStdio(): boolean {
    return false;
  }
}
