import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestError,
  TestResult,
} from '@playwright/test/reporter';
import { AGENT_HEAL_STATUSES, onCi } from '../healer/config';
import type { HealEvent } from '../healer/types';
import { categorize, shortMessage, signatureOf } from '../flaky/error-signature';
import { bucketOf } from '../flaky/classify';
import { appendRecords, flakyDir, readHistory } from '../flaky/history';
import type { AttemptRecord, AttemptStatus, HealSummary, Phase, RunRecord } from '../flaky/types';
import { eventsFromAttachments } from './locator-healer.reporter';

// The passive half of flaky-test detection. On every ordinary `npx playwright test` it records each
// attempt of each browser test — status, retry, repeat index, worker, duration, a normalized error
// signature and category, what the runtime healer did — as one line of
// .automation/flaky/history.jsonl. `npm run flaky` classifies that history; nothing here decides
// anything, re-runs anything or calls anything external.
//
// Cost: nothing per test (results are read once, in onEnd), one file append per run. The code hash
// of each spec is computed in onBegin, while the tests run, so it describes the code that actually
// ran — the locator-healer reporter listed after this one may rewrite POM files in its own onEnd.
//
// After an ordinary local run it prints one hint when a test failed now but passed before on the same
// code (history, same code hash): that failure looks flaky rather than a real break, so the next step
// is `npm run flaky -- --spec <spec>`. Nothing is re-run and no agent is started.
//
// Off with QA_FLAKY_TRACKING=off; silent and write-free for runs of only the unit/healer projects.
// `npm run flaky` runs set QA_FLAKY_PHASE / QA_FLAKY_RUN_ID / QA_FLAKY_RESULT_FILE so this reporter
// also hands the runner that phase's attempts (and full heal events) directly.

const NON_BROWSER_PROJECTS = new Set(['unit', 'healer']);
const PHASES: ReadonlySet<string> = new Set<Phase>([
  'passive',
  'isolated',
  'extension',
  'parallel',
  'verify-target',
  'verify-regression',
  'verify-repeat',
  'verify-parallel',
]);

export function trackingDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^(0|off|false|no|disabled?)$/i.test((env.QA_FLAKY_TRACKING ?? '').trim());
}

const posix = (p: string) => p.split(path.sep).join('/');

function projectOf(test: TestCase): string {
  for (let suite: Suite | undefined = test.parent; suite; suite = suite.parent) {
    const name = suite.project()?.name;
    if (name !== undefined) return name;
  }
  return '';
}

/** Describe titles and the test title, outermost first. */
export function titlesOf(test: TestCase): string[] {
  const titles = [test.title];
  for (let suite: Suite | undefined = test.parent; suite; suite = suite.parent) {
    if (suite.type === 'describe') titles.unshift(suite.title);
  }
  return titles;
}

/** `[project] › file › describe › title`: the key of a test, and a valid --test-list line. */
export function testKey(project: string, file: string, titles: string[]): string {
  return [`[${project}]`, file, ...titles].join(' › ');
}

function errorLocation(error: TestError | undefined, rootDir: string): string | undefined {
  if (error?.location) {
    return `${posix(path.relative(rootDir, error.location.file))}:${error.location.line}`;
  }
  // No location: the first stack frame inside the project, outside node_modules.
  for (const line of (error?.stack ?? '').split('\n')) {
    const m = /\(?((?:[A-Za-z]:)?[^():]+\.ts):(\d+):\d+\)?\s*$/.exec(line.trim());
    if (!m || m[1]!.includes('node_modules')) continue;
    const rel = posix(path.relative(rootDir, m[1]!));
    if (!rel.startsWith('..')) return `${rel}:${m[2]}`;
  }
  return undefined;
}

export function healSummary(events: HealEvent[]): HealSummary | undefined {
  if (events.length === 0) return undefined;
  return {
    healed: events.filter((e) => e.status === 'HEALED' || e.status === 'HEALED_IN_MEMORY').length,
    unresolved: events.filter((e) => AGENT_HEAL_STATUSES.has(e.status)).length,
    notLocator: events.filter((e) => e.status === 'NOT_LOCATOR').length,
    reasons: [
      ...new Set(events.filter((e) => e.status === 'NOT_LOCATOR').map((e) => e.failure.reason)),
    ],
    members: [
      ...new Set(
        events
          .map((e) =>
            e.declaration ? `${e.declaration.className}.${e.declaration.property}` : undefined,
          )
          .filter((m): m is string => Boolean(m)),
      ),
    ],
  };
}

export function attemptFrom(
  test: TestCase,
  result: TestResult,
  context: { rootDir: string; runId: string; phase: Phase; codeHash?: string },
): { attempt: AttemptRecord; events: HealEvent[] } {
  const project = projectOf(test);
  const file = posix(path.relative(context.rootDir, test.location.file));
  const titles = titlesOf(test);
  const events = eventsFromAttachments(result);
  const heal = healSummary(events);
  const status = result.status as AttemptStatus;
  const attempt: AttemptRecord = {
    kind: 'attempt',
    runId: context.runId,
    phase: context.phase,
    key: testKey(project, file, titles),
    project,
    file,
    title: titles.join(' › '),
    retry: result.retry,
    repeatEachIndex: test.repeatEachIndex,
    status,
    outcome: test.outcome(),
    startTime: new Date(result.startTime).toISOString(),
    durationMs: result.duration,
    workerIndex: result.workerIndex,
    parallelIndex: result.parallelIndex,
    ...(context.codeHash ? { codeHash: context.codeHash } : {}),
    ...(heal ? { heal } : {}),
  };
  if (status === 'failed' || status === 'timedOut') {
    const error = result.error ?? result.errors[0];
    const raw = error?.message ?? error?.value ?? '';
    const location = errorLocation(error, context.rootDir);
    const category = categorize({ message: raw, status, healReasons: heal?.reasons });
    attempt.category = category;
    attempt.signature = signatureOf(category, location, raw);
    attempt.message = shortMessage(raw);
    if (location) attempt.location = location;
    const artifacts = result.attachments
      .filter((a) => a.path)
      .map((a) => posix(path.relative(context.rootDir, a.path!)));
    if (artifacts.length) attempt.artifacts = artifacts;
  }
  return { attempt, events };
}

export interface FlakyHint {
  key: string;
  file: string;
  passed: number;
  failed: number;
}

/**
 * Tests that failed in this run (a real failure, not the environment) and have passed before on the
 * same code — or that Playwright itself marked flaky (failed, then passed on retry). A first failure
 * with no earlier pass is not a hint: it may be a real break. Evidence for `npm run flaky`, not a verdict.
 */
export function flakyHints(history: AttemptRecord[], run: AttemptRecord[]): FlakyHint[] {
  const hints: FlakyHint[] = [];
  for (const key of new Set(run.map((a) => a.key))) {
    const now = run.filter((a) => a.key === key);
    const failedNow = now.some((a) => bucketOf(a) === 'FAIL');
    const flakyNow = now.some((a) => a.outcome === 'flaky');
    if (!failedNow && !flakyNow) continue;
    const code = now.find((a) => a.codeHash)?.codeHash;
    const same = history.filter(
      (a) => a.key === key && (code === undefined || a.codeHash === code),
    );
    const buckets = same.map(bucketOf);
    const passed = buckets.filter((b) => b === 'PASS' || b === 'HPASS').length;
    const failed = buckets.filter((b) => b === 'FAIL').length;
    if (flakyNow || (failed > 0 && passed > 0)) {
      hints.push({ key, file: now[0]!.file, passed, failed });
    }
  }
  return hints;
}

export function renderHints(hints: FlakyHint[]): string {
  const lines = [
    `flaky-tracker: ${hints.length} test(s) failed this run but passed before on the same code — they look flaky, not broken:`,
    ...hints.slice(0, 5).map((h) => `  ${h.key}  (${h.passed} passed, ${h.failed} failed so far)`),
    ...(hints.length > 5 ? [`  … and ${hints.length - 5} more`] : []),
    `  Confirm: npm run flaky -- --spec ${hints[0]!.file}   (local, no AI; or \`npm run flaky\` for all)`,
  ];
  return lines.join('\n');
}

export default class FlakyTrackerReporter implements Reporter {
  private rootDir: string;
  private enabled = false;
  private startedAt = new Date();
  private workers = 1;
  private suite: Suite | undefined;
  private hashes: Promise<Record<string, string>> = Promise.resolve({});

  constructor(options: { configDir?: string } = {}) {
    this.rootDir = options.configDir ?? process.cwd();
  }

  onBegin(config: FullConfig, suite: Suite): void {
    if (trackingDisabled()) return;
    this.rootDir = config.rootDir || this.rootDir;
    this.workers = config.workers;
    this.suite = suite;
    const tests = this.browserTests();
    if (tests.length === 0) return;
    this.enabled = true;
    this.startedAt = new Date();
    const specs = [
      ...new Set(tests.map((t) => posix(path.relative(this.rootDir, t.location.file)))),
    ];
    // Loaded only for browser runs: a unit-only run never pays for the scope analysis.
    this.hashes = import('../flaky/scan')
      .then(({ codeHashes }) => codeHashes(this.rootDir, specs))
      .catch(() => ({}));
  }

  private browserTests(): TestCase[] {
    return (this.suite?.allTests() ?? []).filter((t) => !NON_BROWSER_PROJECTS.has(projectOf(t)));
  }

  async onEnd(result: FullResult): Promise<void> {
    if (!this.enabled) return;
    try {
      await this.record(result);
    } catch (error) {
      // History is a convenience; a test run never fails over it.
      console.log(`flaky-tracker could not record this run: ${String(error)}`);
    }
  }

  private async record(full: FullResult): Promise<void> {
    const hashes = await this.hashes;
    const phaseEnv = process.env.QA_FLAKY_PHASE?.trim() ?? '';
    const phase = (PHASES.has(phaseEnv) ? phaseEnv : 'passive') as Phase;
    const runId =
      process.env.QA_FLAKY_RUN_ID?.trim() ||
      `run-${this.startedAt.toISOString().replace(/[:.]/g, '-')}`;
    const attempts: AttemptRecord[] = [];
    const events: HealEvent[] = [];
    const tests = this.browserTests();
    for (const test of tests) {
      const file = posix(path.relative(this.rootDir, test.location.file));
      for (const result of test.results) {
        const out = attemptFrom(test, result, {
          rootDir: this.rootDir,
          runId,
          phase,
          codeHash: hashes[file],
        });
        attempts.push(out.attempt);
        events.push(...out.events);
      }
    }
    const run: RunRecord = {
      kind: 'run',
      runId,
      phase,
      pid: process.pid,
      startedAt: this.startedAt.toISOString(),
      endedAt: new Date().toISOString(),
      workers: this.workers,
      projects: [...new Set(tests.map(projectOf))],
      tests: tests.length,
      status: full.status,
    };
    const dir = flakyDir(this.rootDir);
    await appendRecords(dir, [run, ...attempts]);

    const resultFile = process.env.QA_FLAKY_RESULT_FILE?.trim();
    if (resultFile) {
      await fs.mkdir(path.dirname(resultFile), { recursive: true });
      await fs.writeFile(
        resultFile,
        `${JSON.stringify({ run, attempts, events }, null, 2)}\n`,
        'utf-8',
      );
    }

    // The hint is for a person at an ordinary local run; the flaky runner's own phases stay quiet.
    if (!onCi() && phase === 'passive' && !resultFile) {
      if (attempts.some((a) => bucketOf(a) === 'FAIL' || a.outcome === 'flaky')) {
        const hints = flakyHints((await readHistory(dir)).attempts, attempts);
        if (hints.length) console.log(renderHints(hints));
      }
    }

    if (onCi()) {
      const flaky = new Set(attempts.filter((a) => a.outcome === 'flaky').map((a) => a.key));
      if (flaky.size > 0) {
        console.log(
          `flaky-tracker: ${flaky.size} test(s) failed and then passed on retry — recorded in ` +
            `${posix(path.relative(this.rootDir, dir))}/history.jsonl; classify with \`npm run flaky\`.`,
        );
      }
    }
  }

  printsToStdio(): boolean {
    return false;
  }
}
