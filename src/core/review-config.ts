import 'dotenv/config';

// Every knob of the automatic review, read from the environment (or .env) each time it is needed so
// a test or a long-lived worker sees the current value. The five review agents run locally
// (src/agents/), so there is no model, effort, budget or time-limit setting any more: the settings
// that used to choose those are listed in RETIRED_AI_SETTINGS and only produce a note when set.

export type ReviewMode = 'background' | 'foreground';

const OFF = /^(0|off|false|no)$/i;

/**
 * foreground (default): a pipeline command runs the static agents, then the playback with the
 * locator healer, and prints the combined summary before it returns. background: the playback is
 * handed to the detached worker (review-worker.ts); the static agents still run, and print, at once.
 */
export function reviewMode(env = process.env): ReviewMode {
  return /^(background|bg|async|detached)$/i.test(env.QA_REVIEW_MODE ?? '')
    ? 'background'
    : 'foreground';
}

/**
 * How many times the background worker resumes a stage whose process died mid-run (closed terminal,
 * reboot), including the first run. A stage that keeps taking its process down is marked failed.
 */
export function reviewMaxAttempts(env = process.env): number {
  const attempts = Math.floor(Number(env.QA_REVIEW_MAX_ATTEMPTS));
  return attempts >= 1 && attempts <= 5 ? attempts : 2;
}

/**
 * How long an agent waits for a file another process is editing, or for a Playwright run that is in
 * progress, before it records its fixes as deferred instead of writing them. Default 120 s.
 */
export function reviewLockWaitMs(env = process.env): number {
  const seconds = Number(env.QA_REVIEW_LOCK_WAIT_SECONDS);
  return (
    (seconds >= 0 && Number.isFinite(seconds) && env.QA_REVIEW_LOCK_WAIT_SECONDS !== ''
      ? seconds
      : 120) * 1000
  );
}

export function autoReviewDisabled(env = process.env): boolean {
  return OFF.test(env.QA_AUTO_REVIEW ?? '');
}

/**
 * auto (default): the local locator-healer stage runs whenever a playback produced heal events —
 * after a recording's heal check and after an ordinary test run. off: it is not run (NOT RUN).
 */
export function locatorHealerAgentAuto(env = process.env): boolean {
  return !OFF.test(env.QA_LOCATOR_HEALER_AGENT ?? '');
}

/** Settings of the former Claude-based review. They are ignored; setting one prints a note. */
export const RETIRED_AI_SETTINGS = [
  'QA_REVIEW_MODEL',
  'QA_DEDUP_GUARDIAN_MODEL',
  'QA_ASSERTION_ARCHITECT_MODEL',
  'QA_LOCATOR_HEALER_MODEL',
  'QA_REVIEW_EFFORT',
  'QA_REVIEW_MAX_BUDGET_USD',
  'QA_REVIEW_TIMEOUT_MINUTES',
  'QA_DEDUP_GUARDIAN_AI',
  'QA_CLAUDE_PATH',
] as const;

export function ignoredAiSettings(env = process.env): string[] {
  return RETIRED_AI_SETTINGS.filter((name) => (env[name] ?? '').trim() !== '');
}
