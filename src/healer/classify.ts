import type { FailureClassification } from './types';

// Decides whether a failed action is a selector problem at all. The engine only ever changes a
// locator for LOCATOR_MISSING and LOCATOR_AMBIGUOUS; everything else is reported as NOT_LOCATOR and
// the original error is rethrown untouched, because a different selector cannot fix a backend error,
// an expired session, a disabled button or a covering overlay — it could only hide them.
//
// Pure: the inputs are gathered by runtime.ts, so this can be unit-tested without a browser.

export interface PageHealth {
  closed: boolean;
  crashed: boolean;
  url: string;
  /** HTTP status of the last main-frame document response, if one was seen. */
  documentStatus?: number;
  /** Failure text of the last main-frame document request that failed (net::ERR_*), if any. */
  documentFailure?: string;
  readyState?: string;
  /** A visible password field is on screen. */
  passwordFieldVisible?: boolean;
  /** Visible body text, trimmed, first ~400 characters. */
  bodyText?: string;
}

export interface FailureInput {
  errorName: string;
  message: string;
  /** How many elements the failing locator matches right now (non-waiting count). */
  matchCount: number;
  health: PageHealth;
  /** Repo-relative path of the POM file that issued the action. */
  pomFile?: string;
  /** Why the page is not on the website the POM file was written for, when it is not. */
  wrongSite?: string;
}

// Playwright wraps call-log lines in ANSI dim codes.
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '');
}

/**
 * True when the call log shows Playwright got as far as an element: from that point on the action may
 * have been dispatched, so retrying could repeat it.
 */
export function actionMayHaveDispatched(message: string): boolean {
  return /locator resolved to|attempting \w+ action|performing \w+ action|action done|scrolling into view|element is (?:visible|enabled|stable|editable)/i.test(
    stripAnsi(message),
  );
}

export function isStrictModeViolation(message: string): boolean {
  return /strict mode violation/i.test(message);
}

const SIGN_IN_URL =
  /(?:^|[/#?._-])(?:login|log-in|signin|sign-in|sign_in|auth|sso|oauth|session\/new)(?:$|[/#?._-])/i;
const SIGN_IN_POM = /login|log-in|signin|sign-in|auth|register|signup|sign-up/i;
const ERROR_PAGE =
  /\b(?:500|502|503|504)\b.*\b(?:error|gateway|unavailable)\b|internal server error|bad gateway|service unavailable|gateway time-?out|application error|something went wrong|this site can.t be reached|err_[a-z_]+/i;

export function classifyFailure(input: FailureInput): FailureClassification {
  const { health } = input;
  const message = stripAnsi(input.message);

  if (health.closed) return notLocator('the page or browser was closed');
  if (health.crashed) return notLocator('the page crashed');
  if (health.documentFailure) {
    return notLocator(`network failure loading the page: ${health.documentFailure}`);
  }
  if (health.documentStatus !== undefined && health.documentStatus >= 400) {
    return notLocator(`the application responded with HTTP ${health.documentStatus}`);
  }
  if (input.wrongSite) return notLocator(`wrong site: ${input.wrongSite}`);
  if (
    health.passwordFieldVisible &&
    SIGN_IN_URL.test(health.url) &&
    !(input.pomFile && SIGN_IN_POM.test(input.pomFile))
  ) {
    return notLocator(
      `authentication problem: the browser is on a sign-in page (${health.url}) instead of the screen this step expects`,
    );
  }
  if (health.readyState && health.readyState !== 'complete' && !isStrictModeViolation(message)) {
    return notLocator(`the page had not finished loading (document.readyState=${health.readyState})`);
  }
  if (
    health.bodyText !== undefined &&
    health.bodyText.length < 400 &&
    ERROR_PAGE.test(health.bodyText)
  ) {
    return notLocator(`the application is showing an error page: "${health.bodyText.slice(0, 120)}"`);
  }

  if (isStrictModeViolation(message)) {
    return {
      category: 'LOCATOR_AMBIGUOUS',
      reason: `strict mode violation: the locator matches ${input.matchCount || 'several'} elements`,
    };
  }
  if (input.errorName !== 'TimeoutError') {
    return notLocator(`not a locator failure (${input.errorName}: ${firstLine(message)})`);
  }
  if (input.matchCount === 0) {
    return {
      category: 'LOCATOR_MISSING',
      reason: 'no element matches the locator any more (element not found)',
    };
  }
  if (input.matchCount > 1) {
    return {
      category: 'LOCATOR_AMBIGUOUS',
      reason: `the locator matches ${input.matchCount} elements`,
    };
  }
  return notLocator(actionabilityReason(message));
}

/** Why an action on the one element the locator does match timed out. */
function actionabilityReason(message: string): string {
  if (/intercepts pointer events/i.test(message)) {
    return 'the element exists but another element (an overlay) covers it';
  }
  if (/not enabled|is disabled|element is not enabled/i.test(message)) {
    return 'the element exists but is disabled';
  }
  if (/not editable|readonly/i.test(message)) return 'the element exists but is not editable';
  if (/not visible|element is hidden|outside of the viewport/i.test(message)) {
    return 'the element exists but is not visible';
  }
  if (/not stable/i.test(message)) return 'the element exists but kept moving (animation)';
  return 'the element exists; the timeout is not caused by its selector';
}

function notLocator(reason: string): FailureClassification {
  return { category: 'NOT_LOCATOR', reason };
}

function firstLine(text: string): string {
  return text.split('\n')[0]!.slice(0, 160);
}
