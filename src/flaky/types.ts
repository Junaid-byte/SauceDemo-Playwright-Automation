// Shared shapes of the flaky-test layer (src/flaky/). Everything here is local data: the passive
// tracker (src/reporters/flaky-tracker.reporter.ts) writes attempt and run records to
// .automation/flaky/history.jsonl, the runner (runner.ts) adds controlled repeats, and the
// classifier (classify.ts) turns the records into one classification per test. No AI is involved.

/** Where a failure came from, decided from the error text and the healer's page diagnosis. */
export type ErrorCategory =
  | 'INFRA'
  | 'APP_ERROR'
  | 'SESSION'
  | 'NAVIGATION'
  | 'LOCATOR'
  | 'ACTIONABILITY'
  | 'ASSERTION_VALUE'
  | 'ASSERTION_TIMEOUT'
  | 'TEST_TIMEOUT'
  | 'UNKNOWN';

/**
 * Which kind of run produced an attempt. `passive` is any ordinary `npx playwright test`; the others
 * are phases of `npm run flaky` (isolated = one worker, repeated; parallel = with the specs that share
 * the test's account; verify-* = after a fix).
 */
export type Phase =
  | 'passive'
  | 'isolated'
  | 'extension'
  | 'parallel'
  | 'verify-target'
  | 'verify-regression'
  | 'verify-repeat'
  | 'verify-parallel';

export type AttemptStatus = 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';

/** One execution of one test (a retry or a repeat is its own attempt). */
export interface AttemptRecord {
  kind: 'attempt';
  runId: string;
  phase: Phase;
  /** `[project] › file › describe › title`: also a valid line of a Playwright --test-list file. */
  key: string;
  project: string;
  /** Repo-relative, forward slashes. */
  file: string;
  /** Describe titles and the test title, joined with ' › '. */
  title: string;
  retry: number;
  repeatEachIndex: number;
  status: AttemptStatus;
  /** Playwright's verdict for the whole test in that run (`flaky` = failed, then passed on retry). */
  outcome: 'expected' | 'unexpected' | 'flaky' | 'skipped';
  startTime: string;
  durationMs: number;
  workerIndex: number;
  parallelIndex: number;
  /** Hash of the code this test ran (see scan.ts codeHash); absent when it could not be computed. */
  codeHash?: string;
  category?: ErrorCategory;
  signature?: string;
  /** First lines of the error, secrets masked. */
  message?: string;
  /** `file:line` of the failure, repo-relative. */
  location?: string;
  /** What the runtime locator healer did during this attempt. */
  heal?: HealSummary;
  /** Trace, screenshot and error-context.md paths, repo-relative. */
  artifacts?: string[];
}

export interface HealSummary {
  /** Actions that only succeeded because the healer substituted a locator. */
  healed: number;
  /** Locator problems the healer could not settle. */
  unresolved: number;
  /** Failures the healer diagnosed as not being locator problems. */
  notLocator: number;
  /** The healer's diagnosis for those (HTTP status, sign-in redirect, overlay, ...). */
  reasons: string[];
  /** `Class.property` of each locator involved. */
  members: string[];
}

/** One Playwright run, as seen by the tracker. */
export interface RunRecord {
  kind: 'run';
  runId: string;
  phase: Phase;
  pid: number;
  startedAt: string;
  endedAt: string;
  workers: number;
  projects: string[];
  tests: number;
  status: string;
}

export type HistoryRecord = AttemptRecord | RunRecord;

export type FlakyClass =
  | 'STABLE'
  | 'INSUFFICIENT_EVIDENCE'
  | 'SUSPECTED_FLAKY'
  | 'FLAKY_INTERMITTENT'
  | 'FLAKY_PARALLEL'
  | 'STATE_DEPENDENT'
  | 'LOCATOR_DRIFT'
  | 'CONSISTENT_FAILURE'
  | 'ENVIRONMENT'
  | 'NO_DATA';

export type RootCause =
  | 'SYNC'
  | 'ISOLATION'
  | 'TEST_DATA'
  | 'LOCATOR'
  | 'CODE_CHANGE'
  | 'APP_CHANGE_SUSPECTED'
  | 'ENVIRONMENT'
  | 'UNKNOWN'
  | 'NONE';

/**
 * Who acts on a classification; exactly one owner per test. `manual-fix` is a flaky cause to fix by
 * hand; `person` is a failure to investigate that may not be flaky at all.
 */
export type Owner = 'none' | 'person' | 'locator-healer' | 'manual-fix';

/** Static evidence about one test (see scan.ts). */
export interface RiskFinding {
  rule: 'FT-001' | 'FT-002' | 'FT-003' | 'FT-004' | 'FT-005' | string;
  file: string;
  line?: number;
  description: string;
  /** Other specs affected by the same cause (FT-001: the specs sharing the account). */
  related?: string[];
}

/** The parts of the static evidence the classifier needs. */
export interface RiskContext {
  /** The spec hardcodes an account that other specs also use (FT-001). */
  sharedAccount: boolean;
  /** The workflow changes server state (orders, cart, registration). */
  mutating: boolean;
  /** Expected values, ids or counts that depend on server state (FT-003). */
  stateBaked: boolean;
  /** No wait between a state-changing action and the next navigation (FT-004). */
  missingSync: boolean;
}

export const NO_RISK: RiskContext = {
  sharedAccount: false,
  mutating: false,
  stateBaked: false,
  missingSync: false,
};
