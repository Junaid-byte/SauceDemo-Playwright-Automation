import { createHash } from 'node:crypto';
import path from 'node:path';
import type { GeneratedFile } from '../core/converter';
import { exists, readJson, readTextFile, writeJson } from '../core/file-utils';
import { parseRecording } from '../core/parser';
import { automationRoot, specPath } from '../core/paths';
import { reviewLockWaitMs, reviewMode } from '../core/review-config';
import { readReviewManifest } from '../core/review-queue';
import { runnerAlive } from '../core/review-state';
import { formatDuration, redactSecrets } from '../core/text-utils';
import { waitForPlaywrightRuns } from '../agents/file-lock';
import { flakyDir, reportsDir } from './history';
import { printReport, type FlakyReport } from './report';
import { FlakyBlockedError, detect } from './runner';

// The automatic flaky check, OFF unless QA_FLAKY_AUTO=on: flaky checks are started by hand with
// `npm run flaky`. When it is turned on, this is what starts the detection of `npm run flaky -- --case "<case>"` once a
// test case has been recorded and generated. flow and convert, the two commands that write a spec,
// call it in two steps around the review:
//
//   queueFlakyCheck     right after the files are on disk: is there a check to run for this recording?
//   dispatchFlakyCheck  after dispatchReview, so it measures the files as the review agents left them
//                       and never runs at the same time as them.
//
// Neither is reached when the recording or the generation fails or is cancelled, because both throw.
// The bare `npm run flaky` would say nothing here: it classifies history, and a new test has none.
//
// It is the same local detection, with no second implementation: Playwright only, no AI, no code
// changes. Fixing what it finds is a manual step.
//
// One check per recording: .automation/flaky/recordings/<case>.json remembers which recording was
// queued and whether its check finished. Converting the same recording again starts nothing; one that
// was blocked, failed or interrupted is still owed, and runs with the next convert. Nothing here can
// fail the command: the test case is saved before it starts, and every error ends as a message.

/** Shorter than the runner's own limit: nobody asked for this run, so it must not hold a terminal. */
const PHASE_TIMEOUT_MS = 10 * 60 * 1000;

const ON = /^(1|on|true|yes|enabled?)$/i;

type Log = (line: string) => void;

interface RecordingCheck {
  version: 1;
  caseSlug: string;
  caseTitle: string;
  /** Repo-relative, forward slashes. */
  spec: string;
  /** File name of the recording, and a hash of its name and content. */
  recording: string;
  fingerprint: string;
  status: 'pending' | 'checked';
  queuedAt: string;
  checkedAt?: string;
  /** Report file name under .automation/flaky/reports/, and the classifications in it. */
  report?: string;
  result?: string;
}

export interface FlakyCheckOutcome {
  caseSlug: string;
  queued: boolean;
  /** Why nothing was queued. */
  reason?: string;
}

export interface FlakyCheckOptions {
  root?: string;
  log?: Log;
  /** How long to wait for a Playwright run in progress. Default: the review agents' limit. */
  waitMs?: number;
  /** Injected by tests; production runs the detection of `npm run flaky`. */
  detect?: typeof detect;
}

/** Opt-in: unset, or anything but an explicit "on", means no flaky check starts by itself. */
export function autoFlakyDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !ON.test((env.QA_FLAKY_AUTO ?? '').trim());
}

function checkFile(root: string, caseSlug: string): string {
  return path.join(flakyDir(root), 'recordings', `${caseSlug}.json`);
}

async function readCheck(root: string, caseSlug: string): Promise<RecordingCheck | undefined> {
  try {
    return await readJson<RecordingCheck>(checkFile(root, caseSlug));
  } catch {
    return undefined; // None yet, or unreadable: treated as never checked.
  }
}

const messageOf = (error: unknown) =>
  redactSecrets(error instanceof Error ? error.message : String(error));

const manualCommand = (caseTitle: string) => `npm run flaky -- --case ${JSON.stringify(caseTitle)}`;

/** Did the person do anything in the browser? Closing it straight away records only the opening. */
function hasSteps(recording: string, recordingPath: string): boolean {
  return parseRecording(recording, recordingPath).testBlocks.some((block) =>
    block.actions.some((action) => action.kind !== 'goto' && action.kind !== 'navigate'),
  );
}

/** Notes that a freshly generated case is owed a flaky check. Never throws. */
export async function queueFlakyCheck(params: {
  caseSlug: string;
  caseTitle: string;
  recordingPath: string;
  generatedFiles: GeneratedFile[];
  root?: string;
}): Promise<FlakyCheckOutcome> {
  const { caseSlug, caseTitle, recordingPath, root = automationRoot() } = params;
  const no = (reason: string): FlakyCheckOutcome => ({ caseSlug, queued: false, reason });
  if (autoFlakyDisabled()) return no('the automatic check is off (QA_FLAKY_AUTO)');
  try {
    const specName = path.basename(specPath(caseSlug));
    const spec = params.generatedFiles.find((f) => path.basename(f.filePath) === specName);
    if (!spec || !(await exists(spec.filePath))) return no('no test file was generated');
    const source = await readTextFile(recordingPath);
    if (!hasSteps(source, recordingPath)) {
      return no('the recording has no steps (the browser was closed before anything was recorded)');
    }

    const recording = path.basename(recordingPath);
    const fingerprint = createHash('sha256').update(`${recording}\u0000${source}`).digest('hex');
    const previous = await readCheck(root, caseSlug);
    if (previous?.fingerprint === fingerprint && previous.status === 'checked') {
      return no(
        `this recording was already checked (${previous.result ?? 'see the report'}); ` +
          `to check it again: ${manualCommand(caseTitle)}`,
      );
    }
    await writeJson<RecordingCheck>(checkFile(root, caseSlug), {
      version: 1,
      caseSlug,
      caseTitle,
      spec: path.relative(root, spec.filePath).split(path.sep).join('/'),
      recording,
      fingerprint,
      status: 'pending',
      queuedAt: new Date().toISOString(),
    });
    return { caseSlug, queued: true };
  } catch (error) {
    return no(`it could not be prepared: ${messageOf(error)}`);
  }
}

/**
 * Runs the check `queueFlakyCheck` queued and waits for it; or, when the background worker has taken
 * this case's playback (QA_REVIEW_MODE=background), leaves it to the worker. Never throws.
 */
export async function dispatchFlakyCheck(
  check: FlakyCheckOutcome,
  options: FlakyCheckOptions = {},
): Promise<void> {
  if (autoFlakyDisabled()) return;
  const log = options.log ?? console.log;
  if (!check.queued) {
    log(`\n[flaky-check] Not run: ${check.reason}.`);
    return;
  }
  if (reviewMode() === 'background') {
    const root = options.root ?? automationRoot();
    const dir = path.join(root, '.automation', 'reviews');
    const review = await readReviewManifest(check.caseSlug, dir).catch(() => undefined);
    if (review?.runner && review.runner.pid !== process.pid && runnerAlive(review)) {
      log(
        `\n[flaky-check] Queued: the background worker (pid ${review.runner.pid}) runs it after the ` +
          'playback. Result: npm run flaky -- --report',
      );
      return;
    }
  }
  await runQueuedFlakyCheck(check.caseSlug, options);
}

/** Runs a case's queued check, if it has one. Never throws. */
export async function runQueuedFlakyCheck(
  caseSlug: string,
  options: FlakyCheckOptions = {},
): Promise<void> {
  // Also here, for the background worker: a check left pending earlier must not start by itself.
  if (autoFlakyDisabled()) return;
  const { root = automationRoot(), log = console.log } = options;
  const check = await readCheck(root, caseSlug);
  if (check?.status !== 'pending') return;
  const retry = `Run it yourself any time: ${manualCommand(check.caseTitle)}`;
  const startedAt = Date.now();
  log(
    `\n[flaky-check] Started automatically for "${check.caseTitle}": repeating ${check.spec} in ` +
      'Chromium (local, no AI). The test case is already saved, so Ctrl+C is safe.',
  );
  try {
    const earlier = await openWorkOrders(root, check.spec);
    await waitForPlaywrightRuns(root, options.waitMs ?? reviewLockWaitMs());
    const { report, reportPath } = await (options.detect ?? detect)({
      root,
      spec: check.spec,
      capMutating: true,
      timeoutMs: PHASE_TIMEOUT_MS,
      log,
    });
    if (report.entries.length === 0) throw new Error('no test ran; see the output above');

    printReport(report, reportPath, root, log);
    if (earlier) log(earlier);
    const result = [...new Set(report.entries.map((e) => e.classification))].join(', ');
    // Recorded again while this ran: the newer recording's own check is still owed.
    if ((await readCheck(root, caseSlug))?.fingerprint === check.fingerprint) {
      await writeJson<RecordingCheck>(checkFile(root, caseSlug), {
        ...check,
        status: 'checked',
        checkedAt: new Date().toISOString(),
        report: path.basename(reportPath),
        result,
      });
    }
    log(`[flaky-check] Completed in ${formatDuration(Date.now() - startedAt)}: ${result}`);
  } catch (error) {
    log(
      error instanceof FlakyBlockedError
        ? `[flaky-check] Not run: ${messageOf(error)}`
        : `[flaky-check] ERROR: ${messageOf(error)}`,
    );
    log(`The recorded test case is saved and was not changed. ${retry}`);
  }
}

/**
 * Every detection replaces reports/latest.json, the list of causes to fix. When that still holds
 * OPEN work for other specs, says where it stays, so an automatic run never hides it.
 */
async function openWorkOrders(root: string, spec: string): Promise<string | undefined> {
  try {
    const latest = await readJson<FlakyReport>(
      path.join(reportsDir(flakyDir(root)), 'latest.json'),
    );
    const open = latest.entries.filter(
      (e) => e.owner === 'manual-fix' && e.finalStatus === 'OPEN' && e.spec !== spec,
    );
    if (open.length === 0) return undefined;
    const specs = [...new Set(open.map((e) => e.spec))].join(', ');
    return `Still OPEN from an earlier report, .automation/flaky/reports/${latest.runId}.json: ${specs}`;
  } catch {
    return undefined;
  }
}
