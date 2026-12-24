import { isStrictModeViolation } from '../healer/classify';
import { isEnvironmentCategory } from './error-signature';
import type {
  AttemptRecord,
  ErrorCategory,
  FlakyClass,
  Owner,
  Phase,
  RiskContext,
  RootCause,
} from './types';
import { NO_RISK } from './types';

// The decision table that turns one test's attempts into one classification. Pure and table-driven,
// so every rule is unit-tested (tests/unit/flaky/classify.spec.ts).
//
// Evidence: only attempts whose code hash matches the code as it is now — a run of yesterday's
// version of the test says nothing about today's. Each attempt lands in one bucket:
//   ENV   the environment failed (infrastructure, HTTP 5xx, error page): excluded from rates
//   PASS  passed on its own
//   HPASS passed only because the runtime healer substituted a locator
//   FAIL  any other failure
// Skipped and interrupted attempts are ignored.
//
// The rules run top to bottom; the first that matches decides. A single failure is never "flaky":
// it is INSUFFICIENT_EVIDENCE, and the runner adds runs before deciding.

export const MIN_STABLE_RUNS = 10;
const MIN_ISOLATED_FOR_PARALLEL = 5;

const ISOLATED_PHASES: ReadonlySet<Phase> = new Set([
  'isolated',
  'extension',
  'verify-target',
  'verify-regression',
  'verify-repeat',
]);
const PARALLEL_PHASES: ReadonlySet<Phase> = new Set(['parallel', 'verify-parallel']);

type Bucket = 'ENV' | 'PASS' | 'HPASS' | 'FAIL';

export function bucketOf(attempt: AttemptRecord): Bucket | undefined {
  if (attempt.status === 'skipped' || attempt.status === 'interrupted') return undefined;
  if (attempt.status === 'passed') return (attempt.heal?.healed ?? 0) > 0 ? 'HPASS' : 'PASS';
  return isEnvironmentCategory(attempt.category) ? 'ENV' : 'FAIL';
}

export interface Counts {
  executions: number;
  passed: number;
  healedPasses: number;
  failed: number;
  environment: number;
}

export interface Classification {
  cls: FlakyClass;
  rootCause: RootCause;
  owner: Owner;
  /** One plain sentence: why this classification. */
  reason: string;
  counts: Counts;
  /** Share of counted attempts that failed (environment failures excluded). */
  failureRate: number;
  topCategory?: ErrorCategory;
  topSignature?: string;
  isolatedRuns: number;
  parallelRuns: number;
  /** The runner should add isolated runs before deciding (exactly one failure so far). */
  needsMoreRuns: boolean;
  /** STATE_DEPENDENT: how many runs passed before the switch to failing. */
  passesBeforeSwitch?: number;
}

export interface ClassifyContext {
  /** The test's current code hash; attempts with another hash are not evidence. */
  currentCodeHash?: string;
  risk?: RiskContext;
  minStableRuns?: number;
}

function countOf(attempts: AttemptRecord[]): Counts {
  const counts: Counts = { executions: 0, passed: 0, healedPasses: 0, failed: 0, environment: 0 };
  for (const attempt of attempts) {
    const bucket = bucketOf(attempt);
    if (!bucket) continue;
    counts.executions += 1;
    if (bucket === 'PASS') counts.passed += 1;
    else if (bucket === 'HPASS') counts.healedPasses += 1;
    else if (bucket === 'FAIL') counts.failed += 1;
    else counts.environment += 1;
  }
  return counts;
}

function mostCommon<T>(values: T[]): { value: T; share: number } | undefined {
  if (values.length === 0) return undefined;
  const tally = new Map<T, number>();
  for (const v of values) tally.set(v, (tally.get(v) ?? 0) + 1);
  let best: T = values[0]!;
  for (const [v, n] of tally) if (n > (tally.get(best) ?? 0)) best = v;
  return { value: best, share: (tally.get(best) ?? 0) / values.length };
}

const ok = (a: AttemptRecord) => {
  const b = bucketOf(a);
  return b === 'PASS' || b === 'HPASS';
};
const failed = (a: AttemptRecord) => bucketOf(a) === 'FAIL';

/** Passed, passed, ..., then failed every time since: the test breaks the state it needs. */
function stateSwitch(sequence: AttemptRecord[]): number | undefined {
  const outcomes = sequence.filter((a) => ok(a) || failed(a)).map(ok);
  const switchAt = outcomes.indexOf(false);
  if (switchAt < 2) return undefined;
  const after = outcomes.slice(switchAt);
  if (after.length < 3 || after.some(Boolean)) return undefined;
  return switchAt;
}

function ownerOf(rootCause: RootCause): Owner {
  switch (rootCause) {
    case 'SYNC':
    case 'ISOLATION':
    case 'TEST_DATA':
      return 'flaky-healer';
    case 'LOCATOR':
      return 'locator-healer';
    case 'NONE':
      return 'none';
    default:
      return 'person';
  }
}

/** The likely root cause of intermittent failures, from what failed and the static evidence. */
export function hintFor(
  category: ErrorCategory | undefined,
  risk: RiskContext,
  options: { intermittent: boolean; message?: string },
): RootCause {
  switch (category) {
    case 'NAVIGATION':
    case 'ACTIONABILITY':
    case 'ASSERTION_TIMEOUT':
    case 'TEST_TIMEOUT':
      return 'SYNC';
    case 'SESSION':
      return 'ISOLATION';
    case 'ASSERTION_VALUE':
      return risk.sharedAccount || risk.stateBaked ? 'TEST_DATA' : 'SYNC';
    case 'LOCATOR': {
      const ambiguous = options.message ? isStrictModeViolation(options.message) : false;
      if (ambiguous) return risk.mutating && risk.sharedAccount ? 'TEST_DATA' : 'LOCATOR';
      // Missing sometimes, present other times: the element is slow, not gone.
      return options.intermittent ? 'SYNC' : 'LOCATOR';
    }
    case 'INFRA':
    case 'APP_ERROR':
      return 'ENVIRONMENT';
    default:
      return 'UNKNOWN';
  }
}

const CAUSE_TEXT: Record<RootCause, string> = {
  SYNC: 'a step does not wait for the state it needs (timing / synchronization)',
  ISOLATION: 'tests share state (account, cart, session) and disturb each other',
  TEST_DATA: 'test data or expected values depend on server state other runs change',
  LOCATOR: 'a locator no longer identifies its element reliably',
  CODE_CHANGE: 'it broke when the test code changed',
  APP_CHANGE_SUSPECTED: 'the application behaves differently from what the test expects',
  ENVIRONMENT: 'the environment (network, browser, application server) failed',
  UNKNOWN: 'no clear cause in the evidence',
  NONE: 'nothing to fix',
};

export function describeCause(cause: RootCause): string {
  return CAUSE_TEXT[cause];
}

export function classify(all: AttemptRecord[], ctx: ClassifyContext = {}): Classification {
  const risk = ctx.risk ?? NO_RISK;
  const minStable = ctx.minStableRuns ?? MIN_STABLE_RUNS;
  const ordered = [...all].sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  const evidence = ctx.currentCodeHash
    ? ordered.filter((a) => a.codeHash === ctx.currentCodeHash)
    : ordered;

  const counts = countOf(evidence);
  const counted = counts.passed + counts.healedPasses + counts.failed;
  const isolated = evidence.filter((a) => ISOLATED_PHASES.has(a.phase));
  const parallel = evidence.filter((a) => PARALLEL_PHASES.has(a.phase));
  const isoFail = isolated.filter(failed).length;
  const isoOk = isolated.filter(ok).length;
  const parFail = parallel.filter(failed).length;
  const failures = evidence.filter(failed);
  const top = mostCommon(failures.map((a) => a.category ?? 'UNKNOWN'));
  const topSig = mostCommon(failures.map((a) => a.signature ?? '?'));
  const topMessage = failures.find((a) => a.category === top?.value)?.message;

  const base = {
    counts,
    failureRate: counted ? counts.failed / counted : 0,
    topCategory: top?.value,
    topSignature: topSig?.value,
    isolatedRuns: isolated.filter((a) => bucketOf(a)).length,
    parallelRuns: parallel.filter((a) => bucketOf(a)).length,
    needsMoreRuns: false,
  };
  const result = (
    cls: FlakyClass,
    rootCause: RootCause,
    reason: string,
    extra: Partial<Classification> = {},
  ): Classification => ({
    ...base,
    cls,
    rootCause,
    owner: ownerOf(rootCause),
    reason,
    ...extra,
  });
  const syncNote = risk.missingSync ? ' (FT-004: a step navigates without waiting)' : '';

  // R0 — nothing countable.
  if (counted === 0) {
    return counts.environment > 0
      ? result(
          'ENVIRONMENT',
          'ENVIRONMENT',
          `all ${counts.environment} run(s) failed for environment reasons; re-run when the environment is healthy`,
        )
      : result('NO_DATA', 'NONE', 'no runs of the current code yet');
  }

  // R1 — mostly environment failures: inconclusive about the test itself.
  if (counts.environment / (counted + counts.environment) >= 0.5) {
    return result(
      'ENVIRONMENT',
      'ENVIRONMENT',
      `${counts.environment} of ${counts.executions} runs failed for environment reasons (network, browser, server); the test cannot be judged until it runs on a healthy environment`,
    );
  }

  // R2 — broke with a code change: everything since the change fails.
  if (counts.failed > 0 && counts.passed + counts.healedPasses === 0) {
    const lastPass = [...ordered].reverse().find(ok);
    if (lastPass) {
      const after = ordered.filter(
        (a) => Date.parse(a.startTime) > Date.parse(lastPass.startTime) && (ok(a) || failed(a)),
      );
      const firstFail = after.find(failed);
      if (
        firstFail &&
        after.length >= 2 &&
        after.every(failed) &&
        lastPass.codeHash &&
        firstFail.codeHash &&
        lastPass.codeHash !== firstFail.codeHash
      ) {
        return result(
          'CONSISTENT_FAILURE',
          'CODE_CHANGE',
          `passed before the test code changed and has failed every run since (${after.length}); not flaky — the change broke it`,
        );
      }
    }
  }

  // R3 — passes, but only because the healer substituted a locator.
  if (counts.failed === 0 && counts.healedPasses > 0) {
    if (risk.stateBaked) {
      return result(
        'LOCATOR_DRIFT',
        'TEST_DATA',
        'passes only through healer substitutions, on a locator whose name holds server-state data (FT-003): the data changes, not the page',
      );
    }
    const consistent = counts.passed === 0;
    return result(
      'LOCATOR_DRIFT',
      'LOCATOR',
      consistent
        ? `passed ${counts.healedPasses} time(s), every time only because the healer replaced a locator`
        : `passed ${counted} time(s); ${counts.healedPasses} of them only because the healer replaced a locator`,
    );
  }

  // R4 — never fails.
  if (counts.failed === 0) {
    return counts.passed >= minStable
      ? result('STABLE', 'NONE', `passed all ${counts.passed} runs of the current code`)
      : result(
          'INSUFFICIENT_EVIDENCE',
          'NONE',
          `passed ${counts.passed} run(s); STABLE needs ${minStable} clean runs`,
        );
  }

  // R5 — never passes.
  if (counts.passed + counts.healedPasses === 0) {
    if (counted < 3) {
      return result(
        'INSUFFICIENT_EVIDENCE',
        'UNKNOWN',
        `failed ${counted} run(s); at least 3 are needed to call it consistent`,
      );
    }
    const consistentSignature = (topSig?.share ?? 0) >= 0.8;
    let cause: RootCause;
    if (
      top?.value === 'LOCATOR' &&
      !(topMessage && isStrictModeViolation(topMessage) && risk.mutating && risk.sharedAccount)
    )
      cause = 'LOCATOR';
    else if (top?.value === 'SESSION') cause = 'ISOLATION';
    else if (risk.stateBaked || (risk.mutating && risk.sharedAccount)) cause = 'TEST_DATA';
    else cause = consistentSignature ? 'APP_CHANGE_SUSPECTED' : 'UNKNOWN';
    return result(
      'CONSISTENT_FAILURE',
      cause,
      consistentSignature
        ? `failed all ${counted} runs with the same error; not flaky — it fails every time`
        : `failed all ${counted} runs, at different steps; not flaky — it fails every time`,
    );
  }

  // R6 — mixed results. State degradation is about consecutive runs, so parallel-phase attempts
  // (which run next to other specs by design) are left out of the switch detection.
  const passesBefore = stateSwitch(evidence.filter((a) => !PARALLEL_PHASES.has(a.phase)));
  if (passesBefore !== undefined) {
    return result(
      'STATE_DEPENDENT',
      'TEST_DATA',
      `passed the first ${passesBefore} run(s), then failed every run after, with unchanged code: each run changes state the next one depends on`,
      { passesBeforeSwitch: passesBefore },
    );
  }
  const hint = (intermittent: boolean) =>
    hintFor(top?.value, risk, { intermittent, message: topMessage });

  if (isoFail >= 2 && isoOk >= 1) {
    return result(
      'FLAKY_INTERMITTENT',
      hint(true),
      `failed ${isoFail} of ${isoFail + isoOk} isolated runs (one worker, same code)${syncNote}`,
    );
  }
  if (parFail >= 2 && isoFail === 0 && isoOk >= MIN_ISOLATED_FOR_PARALLEL) {
    const cause = risk.sharedAccount || top?.value === 'SESSION' ? 'ISOLATION' : hint(true);
    return result(
      'FLAKY_PARALLEL',
      cause,
      `passed all ${isoOk} isolated runs but failed ${parFail} of ${base.parallelRuns} runs alongside the specs that share its state`,
    );
  }
  if (isoFail === 1 || parFail === 1) {
    return result(
      'INSUFFICIENT_EVIDENCE',
      hint(true),
      'one failure so far: never enough to call a test flaky; more runs are needed',
      { needsMoreRuns: isoFail === 1 },
    );
  }

  // Passive evidence only (ordinary test runs, CI retries).
  const retryFlaky = evidence.some((a) => a.outcome === 'flaky');
  if (counts.failed >= 2 || retryFlaky) {
    return result(
      'SUSPECTED_FLAKY',
      hint(true),
      retryFlaky
        ? 'failed and then passed on retry in an ordinary run; confirm with controlled repeats'
        : `mixed results in ordinary runs (${counts.failed} failed, ${counts.passed + counts.healedPasses} passed); confirm with controlled repeats`,
    );
  }
  return result(
    'INSUFFICIENT_EVIDENCE',
    hint(true),
    `one failure among ${counted} ordinary runs: not enough evidence; confirm with controlled repeats`,
  );
}

/**
 * Clean repeats needed after a fix to show, with 95% confidence, that a failure rate of `rate` is
 * gone: n = ceil(ln 0.05 / ln(1 - rate)), between 10 and 30. STATE_DEPENDENT tests must also run past
 * the point where they used to start failing.
 */
export function verifyRepeats(rate: number, options: { passesBeforeSwitch?: number } = {}): number {
  const statistical = rate > 0 && rate < 1 ? Math.ceil(Math.log(0.05) / Math.log(1 - rate)) : 10;
  const pastSwitch = options.passesBeforeSwitch !== undefined ? options.passesBeforeSwitch + 3 : 0;
  return Math.min(30, Math.max(10, statistical, pastSwitch));
}

/** Chance that n clean runs would have shown at least one failure at the old failure rate. */
export function confidence(rate: number, runs: number): number {
  if (rate <= 0 || runs <= 0) return 0;
  return 1 - Math.pow(1 - Math.min(rate, 1), runs);
}

/** Classes worth acting on (someone owns a fix). */
export function isFlaky(cls: FlakyClass): boolean {
  return (
    cls === 'FLAKY_INTERMITTENT' ||
    cls === 'FLAKY_PARALLEL' ||
    cls === 'STATE_DEPENDENT' ||
    cls === 'SUSPECTED_FLAKY'
  );
}
