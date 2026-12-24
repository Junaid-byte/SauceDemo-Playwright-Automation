import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { typecheckProject } from '../agents/apply-fixes';
import {
  activePlaywrightRun,
  fileLockHolder,
  markPlaywrightRunEnded,
  markPlaywrightRunStarted,
} from '../agents/file-lock';
import { scopePaths } from '../core/review-scope';
import { liveWorker } from '../core/review-worker';
import { reviewGuard } from '../healer/persist';
import type { HealEvent } from '../healer/types';
import {
  classify,
  confidence,
  describeCause,
  verifyRepeats,
  type Classification,
} from './classify';
import {
  flakyDir,
  groupByTest,
  makeFlakyRunId,
  overlappingRuns,
  readHistory,
  runsDir,
  trimHistory,
} from './history';
import {
  appendFix,
  latestDetectionFor,
  nextStepFor,
  writeHealerReport,
  writeReport,
  type FailureExample,
  type FinalStatus,
  type FlakyEntry,
  type FlakyReport,
  type RegressionResult,
} from './report';
import {
  affectedByLocation,
  changedFiles,
  codeHashOf,
  globalHash,
  impactedSpecs,
  interferenceSet,
  parseLocation,
  riskFindings,
  snapshot,
  specInfo,
  specInfos,
  specsWithLoginRace,
  type SpecInfo,
} from './scan';
import type { AttemptRecord, Phase, RunRecord } from './types';

// Active flaky detection and fix verification — started by `npm run flaky`, and once per recording by
// flow and convert (after-recording.ts); never by a test run or the review agents. Each phase is one
// Playwright child process:
//
//   node node_modules/@playwright/test/cli.js test --test-list <file> --project=<p> --retries=0
//        --repeat-each=<n> --workers=<w> --trace=retain-on-failure --output=<phase dir>
//        --reporter=<flaky-tracker>,line
//
// with the runtime healer in report mode (it diagnoses, never writes the POM) and without the
// locator-healer reporter, so the locator-healer agent's latest.json is left alone. Every repeat
// index runs in a fresh worker, so a healed locator cannot be cached from one repeat into the next.
//
// While a session runs it holds the Playwright-run lock (.automation/locks/playwright-run.<pid>.lock,
// refreshed every 5 minutes because locks go stale after 30), so review agents wait instead of
// editing POM files under it, and a second session refuses to start. It also refuses to start while
// another test run, the review worker or an active review touches the files it would run: parallel
// activity against the same accounts would be measured as flakiness.
//
// Local only: the only child processes are the Playwright CLI and (for --verify) tsc.

const DEFAULT_REPEAT = 10;
const MAX_REPEAT = 30;
/** Tests that change server state with a shared account: each repeat leaves real data behind. */
const MUTATING_CAP = 5;
const EXTENSION_TOTAL = 20;
const DEFAULT_PARALLEL_WORKERS = 3;
const HEARTBEAT_MS = 5 * 60 * 1000;
const PHASE_TIMEOUT_MS = 30 * 60 * 1000;

const TRACKER = fileURLToPath(new URL('../reporters/flaky-tracker.reporter.ts', import.meta.url));

export class FlakyBlockedError extends Error {}

type Log = (line: string) => void;

interface CommonOptions {
  root: string;
  project?: string;
  workers?: number;
  allowMutating?: boolean;
  log?: Log;
  timeoutMs?: number;
  /** Called before each phase starts (the session lock is held by then). For tests and progress. */
  onPhase?: (phase: Phase) => Promise<void> | void;
}

// ---------------------------------------------------------------------------------------------
// Guards

/** Everything that must not run alongside a flaky session (or a flaky-healer edit) on `files`. */
export async function blockers(root: string, files: string[]): Promise<string[]> {
  const out: string[] = [];
  const run = await activePlaywrightRun(root).catch(() => undefined);
  if (run !== undefined) out.push(`a Playwright test run is in progress (pid ${run})`);
  const worker = await liveWorker(path.join(root, '.automation', 'reviews')).catch(() => undefined);
  if (worker !== undefined && worker !== process.pid) {
    out.push(`the background review worker is running (pid ${worker})`);
  }
  for (const file of [...new Set(files)].sort()) {
    const holder = await fileLockHolder(root, file).catch(() => undefined);
    if (holder !== undefined && holder !== process.pid) {
      out.push(`${file} is locked by a review agent (pid ${holder})`);
      continue;
    }
    const review = await reviewGuard(root, file).catch(() => undefined);
    if (review)
      out.push(`${file}: ${review.replace(/; the repair is reported but not written$/, '')}`);
  }
  return out;
}

/** Read-only: may these files be edited now? The flaky-healer agent runs this before every edit. */
export async function preflight(
  root: string,
  files: string[],
): Promise<{ ok: boolean; blockers: string[] }> {
  const found = await blockers(
    root,
    files.map((f) => f.split(path.sep).join('/')),
  );
  return { ok: found.length === 0, blockers: found };
}

async function withRunLock<T>(root: string, fn: () => Promise<T>): Promise<T> {
  await markPlaywrightRunStarted(root);
  // Two sessions started in the same instant: the second one to look backs off.
  const other = await activePlaywrightRun(root).catch(() => undefined);
  if (other !== undefined) {
    await markPlaywrightRunEnded(root).catch(() => undefined);
    throw new FlakyBlockedError(`a Playwright test run is in progress (pid ${other})`);
  }
  const heartbeat = setInterval(() => {
    void markPlaywrightRunStarted(root).catch(() => undefined);
  }, HEARTBEAT_MS);
  heartbeat.unref();
  try {
    return await fn();
  } finally {
    clearInterval(heartbeat);
    await markPlaywrightRunEnded(root).catch(() => undefined);
  }
}

// ---------------------------------------------------------------------------------------------
// One phase = one Playwright child process

interface PhaseResult {
  phase: Phase;
  runId: string;
  attempts: AttemptRecord[];
  events: HealEvent[];
  run?: RunRecord;
  exitCode: number | null;
  start: number;
  end: number;
}

/** The child must not inherit the variables of a Playwright worker this runner may itself run in. */
function childEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(TEST_|PW_TEST_|PWTEST_|PLAYWRIGHT_TEST_)/.test(key)) continue;
    env[key] = value;
  }
  return { ...env, ...extra };
}

async function runPhase(params: {
  root: string;
  dir: string;
  sessionId: string;
  phase: Phase;
  testList: string[];
  project: string;
  repeatEach: number;
  workers: number;
  maxFailures?: number;
  log: Log;
  timeoutMs?: number;
  onPhase?: CommonOptions['onPhase'];
}): Promise<PhaseResult> {
  const { root, dir, sessionId, phase, log } = params;
  const phaseDir = path.join(runsDir(dir), sessionId, phase);
  await fs.mkdir(phaseDir, { recursive: true });
  const listFile = path.join(phaseDir, 'tests.txt');
  const resultFile = path.join(phaseDir, 'result.json');
  await fs.writeFile(listFile, `${params.testList.join('\n')}\n`, 'utf-8');
  const runId = `${sessionId}-${phase}`;
  const args = [
    path.join(root, 'node_modules', '@playwright', 'test', 'cli.js'),
    'test',
    `--test-list=${listFile}`,
    `--project=${params.project}`,
    `--repeat-each=${params.repeatEach}`,
    '--retries=0',
    `--workers=${params.workers}`,
    '--trace=retain-on-failure',
    `--output=${path.join(phaseDir, 'output')}`,
    `--reporter=${TRACKER},line`,
    ...(params.maxFailures ? [`--max-failures=${params.maxFailures}`] : []),
  ];
  await params.onPhase?.(phase);
  log(
    `[${phase}] ${params.testList.length} entr${params.testList.length === 1 ? 'y' : 'ies'} × ${params.repeatEach}, ${params.workers} worker(s), ${params.project}`,
  );
  const start = Date.now();
  const exitCode = await new Promise<number | null>((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: childEnv({
        QA_LOCATOR_HEALER: 'report',
        QA_FLAKY_TRACKING: 'on',
        QA_FLAKY_DIR: dir,
        QA_FLAKY_RUN_ID: runId,
        QA_FLAKY_PHASE: phase,
        QA_FLAKY_RESULT_FILE: resultFile,
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const forward = (chunk: Buffer) => {
      for (const line of chunk.toString('utf-8').split(/\r?\n/)) if (line.trim()) log(`  ${line}`);
    };
    child.stdout.on('data', forward);
    child.stderr.on('data', forward);
    const limit = params.timeoutMs ?? PHASE_TIMEOUT_MS;
    const timer = setTimeout(() => {
      child.kill();
      reject(
        new Error(`the ${phase} phase did not finish within ${Math.round(limit / 60000)} minutes`),
      );
    }, limit);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
  const end = Date.now();
  let parsed: { run?: RunRecord; attempts?: AttemptRecord[]; events?: HealEvent[] } = {};
  try {
    parsed = JSON.parse(await fs.readFile(resultFile, 'utf-8')) as typeof parsed;
  } catch {
    log(`[${phase}] no results were recorded (exit code ${exitCode}); see the output above`);
  }
  return {
    phase,
    runId,
    attempts: parsed.attempts ?? [],
    events: parsed.events ?? [],
    run: parsed.run,
    exitCode,
    start,
    end,
  };
}

// ---------------------------------------------------------------------------------------------
// Building report entries

function examplesOf(attempts: AttemptRecord[]): FailureExample[] {
  const bySignature = new Map<string, AttemptRecord[]>();
  for (const a of attempts.filter((x) => x.status === 'failed' || x.status === 'timedOut')) {
    const sig = a.signature ?? '?';
    bySignature.set(sig, [...(bySignature.get(sig) ?? []), a]);
  }
  return [...bySignature.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([signature, group]) => {
      const withArtifacts = [...group].reverse().find((a) => a.artifacts?.length);
      const artifacts = withArtifacts?.artifacts
        ? [...withArtifacts.artifacts].sort(
            (a, b) => Number(!a.endsWith('.md')) - Number(!b.endsWith('.md')),
          )
        : undefined;
      return {
        signature,
        count: group.length,
        ...(group[0]!.location ? { location: group[0]!.location } : {}),
        ...(group[0]!.message ? { message: group[0]!.message } : {}),
        ...(artifacts ? { artifacts } : {}),
      };
    });
}

function mostCommonLocation(attempts: AttemptRecord[]): string | undefined {
  const tally = new Map<string, number>();
  for (const a of attempts) {
    if ((a.status === 'failed' || a.status === 'timedOut') && a.location) {
      tally.set(a.location, (tally.get(a.location) ?? 0) + 1);
    }
  }
  return [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function statusFor(cls: Classification, contaminated: boolean): FinalStatus {
  switch (cls.cls) {
    case 'STABLE':
      return 'STABLE';
    case 'CONSISTENT_FAILURE':
      return cls.owner === 'locator-healer' || cls.owner === 'flaky-healer'
        ? 'HANDED_OFF'
        : 'NOT_FLAKY';
    case 'LOCATOR_DRIFT':
      return cls.owner === 'flaky-healer' ? 'OPEN' : 'HANDED_OFF';
    case 'FLAKY_INTERMITTENT':
    case 'FLAKY_PARALLEL':
    case 'STATE_DEPENDENT':
      return contaminated ? 'INCONCLUSIVE' : 'OPEN';
    default:
      return 'INCONCLUSIVE';
  }
}

async function buildEntry(params: {
  root: string;
  infos: SpecInfo[];
  target: SpecInfo;
  key: string;
  history: AttemptRecord[];
  codeHash?: string;
  contaminated: boolean;
  healerReport?: string;
}): Promise<{ entry: FlakyEntry; classification: Classification }> {
  const { root, infos, target, key, history, codeHash } = params;
  const evidence = codeHash ? history.filter((a) => a.codeHash === codeHash) : history;
  const location = mostCommonLocation(evidence);
  const failing = parseLocation(location);
  const risk = await riskFindings(root, target, infos, failing);
  const classification = classify(history, { currentCodeHash: codeHash, risk: risk.context });

  let otherAffected: string[] = [];
  const shared = risk.findings.find((f) => f.rule === 'FT-001');
  if (
    (classification.rootCause === 'ISOLATION' || classification.rootCause === 'TEST_DATA') &&
    shared?.related
  ) {
    otherAffected = shared.related;
  } else if (
    classification.rootCause === 'SYNC' &&
    risk.findings.some((f) => f.rule === 'FT-004')
  ) {
    otherAffected = specsWithLoginRace(infos);
  } else if (failing) {
    otherAffected = await affectedByLocation(root, infos, failing);
  }
  otherAffected = otherAffected.filter((s) => s !== target.spec);

  const finalStatus = statusFor(classification, params.contaminated);
  const project = /^\[([^\]]*)\]/.exec(key)?.[1] ?? '';
  const entry: FlakyEntry = {
    test: key,
    spec: target.spec,
    project,
    executions: classification.counts.executions,
    passed: classification.counts.passed + classification.counts.healedPasses,
    failed: classification.counts.failed,
    environmentFailures: classification.counts.environment,
    classification: classification.cls,
    rootCause: classification.rootCause,
    rootCauseDetail: describeCause(classification.rootCause),
    owner: classification.owner,
    reason: classification.reason,
    failureRate: classification.failureRate,
    ...(classification.passesBeforeSwitch !== undefined
      ? { passesBeforeSwitch: classification.passesBeforeSwitch }
      : {}),
    ...(codeHash ? { codeHash } : {}),
    evidence: risk.findings,
    failures: examplesOf(evidence),
    otherAffected,
    filesModified: [],
    finalStatus,
    nextStep: '',
  };
  entry.nextStep = nextStepFor(entry, params.healerReport);
  return { entry, classification };
}

function toTestLine(project: string, spec: string, test: string): string {
  if (test.startsWith('[')) return test;
  return [`[${project}]`, spec, ...test.split(/\s*›\s*/)].join(' › ');
}

function capWarning(target: SpecInfo, interference: string[]): string {
  const shared = interference.length
    ? ` with an account ${interference.length} other spec(s) share`
    : '';
  return (
    `${target.spec} changes server state (orders, cart, registration)${shared}` +
    ` — repeats are capped at ${MUTATING_CAP} so they leave little data behind for: ${interference.join(', ') || 'no other spec'}.` +
    ' Pass --allow-mutating to run more; until then a result that needs more runs is INCONCLUSIVE.'
  );
}

// ---------------------------------------------------------------------------------------------
// Detection

export interface DetectOptions extends CommonOptions {
  spec: string;
  /** Only these tests of the spec: titles (`Describe › title`) or full keys. Default: every test. */
  tests?: string[];
  repeat?: number;
  parallel?: boolean;
  /** Cap every test that changes server state, not only those sharing an account: nobody asked. */
  capMutating?: boolean;
}

export async function detect(
  options: DetectOptions,
): Promise<{ report: FlakyReport; reportPath: string }> {
  const root = options.root;
  const dir = flakyDir(root);
  const project = options.project ?? 'chromium';
  const log = options.log ?? console.log;
  const spec = options.spec.split(path.sep).join('/');
  try {
    await fs.access(path.join(root, spec));
  } catch {
    throw new Error(`No spec at ${spec}`);
  }

  const infos = await specInfos(root);
  const target = infos.find((i) => i.spec === spec) ?? (await specInfo(root, spec));
  if (!infos.includes(target)) infos.push(target);
  const interference = interferenceSet(target, infos);
  const initialRisk = await riskFindings(root, target, infos);
  const notes: string[] = [];
  let repeat = Math.min(Math.max(Math.round(options.repeat ?? DEFAULT_REPEAT), 1), MAX_REPEAT);
  const capped =
    target.mutating &&
    (initialRisk.context.sharedAccount || !!options.capMutating) &&
    !options.allowMutating;
  if (capped && repeat > MUTATING_CAP) {
    repeat = MUTATING_CAP;
    notes.push(capWarning(target, interference));
    log(`Note: ${capWarning(target, interference)}`);
  }

  const files = [...scopePaths(target.scope), ...(options.parallel ? interference : [])];
  const blocked = await blockers(root, files);
  if (blocked.length)
    throw new FlakyBlockedError(
      `Not starting — ${blocked.join('; ')}. Try again when it has finished.`,
    );

  const sessionId = makeFlakyRunId();
  return withRunLock(root, async () => {
    await trimHistory(dir).catch(() => 0);
    const snap = await snapshot(root, infos);
    const codeHash = snap.scopes[spec];
    const testLines = options.tests?.length
      ? options.tests.map((t) => toTestLine(project, spec, t))
      : [`[${project}] › ${spec}`];
    const workers = options.workers ?? DEFAULT_PARALLEL_WORKERS;
    const common = {
      root,
      dir,
      sessionId,
      project,
      log,
      timeoutMs: options.timeoutMs,
      onPhase: options.onPhase,
    };

    const phases: PhaseResult[] = [];
    phases.push(
      await runPhase({
        ...common,
        phase: 'isolated',
        testList: testLines,
        repeatEach: repeat,
        workers: 1,
      }),
    );

    const classifyAll = async () => {
      const history = await readHistory(dir);
      const groups = groupByTest(
        history.attempts.filter((a) => a.file === spec && a.project === project),
      );
      return [...groups.entries()].map(([key, attempts]) => ({
        key,
        cls: classify(attempts, { currentCodeHash: codeHash, risk: initialRisk.context }),
      }));
    };

    // One failure is never enough: add isolated runs (not for capped tests — that is more data left behind).
    if (
      !capped &&
      repeat < EXTENSION_TOTAL &&
      (await classifyAll()).some((c) => c.cls.needsMoreRuns)
    ) {
      log(
        `One failure so far: adding ${EXTENSION_TOTAL - repeat} isolated run(s) before deciding.`,
      );
      phases.push(
        await runPhase({
          ...common,
          phase: 'extension',
          testList: testLines,
          repeatEach: EXTENSION_TOTAL - repeat,
          workers: 1,
        }),
      );
    }

    if (options.parallel) {
      if (interference.length === 0) {
        notes.push(
          "Parallel phase: no other spec shares this test's account, so it ran against itself only.",
        );
      }
      phases.push(
        await runPhase({
          ...common,
          phase: 'parallel',
          testList: [...testLines, ...interference.map((s) => `[${project}] › ${s}`)],
          repeatEach: capped ? 1 : 2,
          workers: Math.max(2, workers),
        }),
      );
    }

    const history = await readHistory(dir);
    let contaminated = false;
    for (const phase of phases) {
      const overlaps = overlappingRuns(history.runs, {
        start: phase.start,
        end: phase.end,
        ownRunId: sessionId,
      });
      if (overlaps.length) {
        contaminated = true;
        notes.push(
          `The ${phase.phase} phase overlapped another test run (${overlaps.map((r) => r.runId).join(', ')}): its results may include interference from that run.`,
        );
      }
    }

    const events = phases.flatMap((p) => p.events);
    const groups = groupByTest(
      history.attempts.filter((a) => a.file === spec && a.project === project),
    );
    // Only the target's tests are reported: the neighbours of the parallel phase ran to create
    // interference, and their own runs stay in history for their own classification.
    const ranKeys = new Set(
      phases.flatMap((p) =>
        p.attempts.filter((a) => a.file === spec && a.project === project).map((a) => a.key),
      ),
    );
    if (ranKeys.size === 0) {
      notes.push('No test ran: check the spec path, the --test title and the --project name.');
    }
    const entries: FlakyEntry[] = [];
    let healerReport: string | undefined;
    for (const key of [...ranKeys].sort()) {
      const built = await buildEntry({
        root,
        infos,
        target,
        key,
        history: groups.get(key) ?? [],
        codeHash,
        contaminated,
      });
      if (built.classification.cls === 'LOCATOR_DRIFT' && !healerReport) {
        healerReport = await writeHealerReport(root, sessionId, events);
        built.entry.nextStep = nextStepFor(built.entry, healerReport);
      }
      entries.push(built.entry);
    }

    const report: FlakyReport = {
      version: 1,
      runId: sessionId,
      generatedAt: new Date().toISOString(),
      mode: 'detect',
      project,
      entries,
      notes,
      snapshot: snap,
    };
    const reportPath = await writeReport(dir, report);
    return { report, reportPath };
  });
}

// ---------------------------------------------------------------------------------------------
// Verification after a fix

export interface VerifyOptions extends CommonOptions {
  spec: string;
  /** What was fixed, in a sentence: recorded as "Fix applied". */
  note?: string;
}

const SEVERITY: Record<RegressionResult, number> = {
  passed: 0,
  PRE_EXISTING: 1,
  UNATTRIBUTED: 2,
  REGRESSION: 3,
};

export async function verify(
  options: VerifyOptions,
): Promise<{ report: FlakyReport; reportPath: string }> {
  const root = options.root;
  const dir = flakyDir(root);
  const log = options.log ?? console.log;
  const spec = options.spec.split(path.sep).join('/');
  const detection = await latestDetectionFor(dir, spec);
  if (!detection) {
    throw new Error(
      `No detection report covers ${spec}: run \`npm run flaky -- --spec ${spec}\` first.`,
    );
  }
  const project = options.project ?? detection.project ?? 'chromium';
  const baseEntries = detection.entries.filter((e) => e.spec === spec && e.project === project);
  if (baseEntries.length === 0)
    throw new Error(`The detection report for ${spec} has no ${project} entries.`);

  const infos = await specInfos(root);
  const target = infos.find((i) => i.spec === spec) ?? (await specInfo(root, spec));
  if (!infos.includes(target)) infos.push(target);
  const interference = interferenceSet(target, infos);
  const wasParallel = baseEntries.some((e) => e.classification === 'FLAKY_PARALLEL');
  const files = [...scopePaths(target.scope), ...(wasParallel ? interference : [])];
  const blocked = await blockers(root, files);
  if (blocked.length)
    throw new FlakyBlockedError(
      `Not starting — ${blocked.join('; ')}. Try again when it has finished.`,
    );

  const sessionId = makeFlakyRunId();
  return withRunLock(root, async () => {
    const typeErrors = await typecheckProject(root);
    if (typeErrors.length) {
      throw new Error(
        `The project has type errors; fix them before verifying:\n  ${typeErrors.slice(0, 10).join('\n  ')}`,
      );
    }

    const after = await snapshot(root, infos);
    const changed = detection.snapshot ? changedFiles(detection.snapshot, after) : [];
    const regressionSpecs = detection.snapshot
      ? impactedSpecs(detection.snapshot, after).filter((s) => s !== spec)
      : [];
    const notes: string[] = [];
    if (!detection.snapshot)
      notes.push(
        'The detection report has no snapshot: files modified and the regression set are unknown.',
      );
    else if (changed.length === 0)
      notes.push('No file changed since detection: this verifies the test as it was.');

    const before = await readHistory(dir);
    const lastOutcome = new Map<string, AttemptRecord>();
    for (const a of before.attempts) {
      const previous = lastOutcome.get(a.key);
      if (!previous || Date.parse(a.startTime) >= Date.parse(previous.startTime))
        lastOutcome.set(a.key, a);
    }

    const testLine = `[${project}] › ${spec}`;
    const common = {
      root,
      dir,
      sessionId,
      project,
      log,
      timeoutMs: options.timeoutMs,
      onPhase: options.onPhase,
    };
    const phases: PhaseResult[] = [];
    phases.push(
      await runPhase({
        ...common,
        phase: 'verify-target',
        testList: [testLine],
        repeatEach: 1,
        workers: 1,
      }),
    );
    // The regression set runs before the repeats, so state the repeats leave behind cannot pollute it.
    if (regressionSpecs.length) {
      phases.push(
        await runPhase({
          ...common,
          phase: 'verify-regression',
          testList: regressionSpecs.map((s) => `[${project}] › ${s}`),
          repeatEach: 1,
          workers: 1,
        }),
      );
    }

    const required = Math.max(
      ...baseEntries.map((e) =>
        verifyRepeats(e.failureRate, { passesBeforeSwitch: e.passesBeforeSwitch }),
      ),
    );
    const capped = target.mutating && interference.length > 0 && !options.allowMutating;
    const repeats = capped ? Math.min(required, MUTATING_CAP) : required;
    if (capped && repeats < required) notes.push(capWarning(target, interference));
    phases.push(
      await runPhase({
        ...common,
        phase: 'verify-repeat',
        testList: [testLine],
        repeatEach: repeats,
        workers: 1,
        maxFailures: 1,
      }),
    );
    if (wasParallel) {
      phases.push(
        await runPhase({
          ...common,
          phase: 'verify-parallel',
          testList: [testLine, ...interference.map((s) => `[${project}] › ${s}`)],
          repeatEach: 3,
          workers: Math.max(2, options.workers ?? DEFAULT_PARALLEL_WORKERS),
        }),
      );
    }

    // Regression results, per spec: a test that was already failing before the fix is not blamed on it.
    const regressionAttempts = phases.find((p) => p.phase === 'verify-regression')?.attempts ?? [];
    const perSpec = new Map<string, RegressionResult>();
    for (const s of regressionSpecs) perSpec.set(s, 'passed');
    for (const a of regressionAttempts) {
      let result: RegressionResult = 'passed';
      if (a.status === 'failed' || a.status === 'timedOut') {
        const previous = lastOutcome.get(a.key);
        if (!previous) result = 'UNATTRIBUTED';
        else if (previous.status === 'failed' || previous.status === 'timedOut')
          result = 'PRE_EXISTING';
        else result = 'REGRESSION';
      }
      const current = perSpec.get(a.file) ?? 'passed';
      if (SEVERITY[result] > SEVERITY[current]) perSpec.set(a.file, result);
    }
    const regression = [...perSpec.entries()].map(([s, result]) => ({ spec: s, result }));

    const targetPhases = new Set<Phase>(['verify-target', 'verify-repeat', 'verify-parallel']);
    const entries: FlakyEntry[] = [];
    for (const base of baseEntries) {
      const attempts = phases
        .filter((p) => targetPhases.has(p.phase))
        .flatMap((p) => p.attempts)
        .filter((a) => a.key === base.test);
      const ranAt = (phase: Phase) =>
        attempts.filter((a) => a.phase === phase && a.status !== 'skipped');
      const failedRuns = attempts.filter((a) => a.status === 'failed' || a.status === 'timedOut');
      const environment = failedRuns.filter(
        (a) => a.category === 'INFRA' || a.category === 'APP_ERROR',
      ).length;
      const passedRuns = attempts.filter((a) => a.status === 'passed').length;
      const repeatsRun = ranAt('verify-repeat').length;
      let finalStatus: FinalStatus;
      if (failedRuns.length - environment > 0) finalStatus = 'STILL_FLAKY';
      else if (regression.some((r) => r.result === 'REGRESSION')) finalStatus = 'REGRESSION';
      else if (environment > 0 || attempts.length === 0 || repeatsRun < required)
        finalStatus = 'INCONCLUSIVE';
      else finalStatus = 'FIXED_VERIFIED';
      const entry: FlakyEntry = {
        ...base,
        executions: attempts.length,
        passed: passedRuns,
        failed: failedRuns.length - environment,
        environmentFailures: environment,
        reason: `verification after the fix (originally ${base.classification}: ${base.reason})`,
        failures: examplesOf(attempts),
        filesModified: changed,
        fixApplied: options.note ?? base.fixApplied,
        regression,
        verification: {
          runs: attempts.length,
          passed: passedRuns,
          failed: failedRuns.length,
          confidence: confidence(
            Math.max(base.failureRate, 1 / Math.max(base.executions, 1)),
            passedRuns,
          ),
        },
        finalStatus,
        nextStep: '',
      };
      entry.nextStep =
        finalStatus === 'INCONCLUSIVE'
          ? repeatsRun < required
            ? `needs ${required} clean repeats; run \`npm run flaky -- --verify --spec ${spec} --allow-mutating\` when leaving test data behind is acceptable`
            : `re-run \`npm run flaky -- --verify --spec ${spec}\` when the environment is healthy`
          : nextStepFor(entry);
      entries.push(entry);
      await appendFix(dir, entry, sessionId);
    }

    const report: FlakyReport = {
      version: 1,
      runId: sessionId,
      generatedAt: new Date().toISOString(),
      mode: 'verify',
      project,
      entries,
      notes,
    };
    const reportPath = await writeReport(dir, report);
    return { report, reportPath };
  });
}

// ---------------------------------------------------------------------------------------------
// History only (no test runs, no child processes)

export async function analyzeHistory(options: {
  root: string;
  project?: string;
  spec?: string;
}): Promise<{ report: FlakyReport; reportPath: string }> {
  const root = options.root;
  const dir = flakyDir(root);
  const history = await readHistory(dir);
  const attempts = history.attempts.filter(
    (a) =>
      (!options.project || a.project === options.project) &&
      (!options.spec || a.file === options.spec),
  );
  const groups = groupByTest(attempts);
  const infos = await specInfos(root);
  const global = await globalHash(root);
  const hashes = new Map<string, string>();
  for (const info of infos) hashes.set(info.spec, await codeHashOf(root, info, global));

  const entries: FlakyEntry[] = [];
  let quiet = 0;
  for (const [key, group] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const file = group[0]!.file;
    const target = infos.find((i) => i.spec === file);
    if (!target) continue; // the spec no longer exists
    const built = await buildEntry({
      root,
      infos,
      target,
      key,
      history: group,
      codeHash: hashes.get(file),
      contaminated: false,
    });
    const c = built.classification.counts;
    if (c.failed === 0 && c.environment === 0 && c.healedPasses === 0) {
      quiet += 1;
      continue;
    }
    entries.push(built.entry);
  }
  const notes = [
    groups.size === 0
      ? 'No history yet: run the browser tests (`npx playwright test`) or `npm run flaky -- --spec <spec>`.'
      : `${groups.size} test(s) in history; ${quiet} with no failures in runs of their current code are not listed.`,
  ];
  const report: FlakyReport = {
    version: 1,
    runId: `history-${new Date().toISOString().replace(/[:.]/g, '-')}`,
    generatedAt: new Date().toISOString(),
    mode: 'history',
    ...(options.project ? { project: options.project } : {}),
    entries,
    notes,
  };
  const reportPath = await writeReport(dir, report);
  return { report, reportPath };
}
