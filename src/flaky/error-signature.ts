import { redactSecrets } from '../core/text-utils';
import { isStrictModeViolation, stripAnsi } from '../healer/classify';
import type { AttemptStatus, ErrorCategory } from './types';

// Turns one failed attempt into a category and a stable signature, so that "the same failure" can be
// recognized across runs whose messages differ only in timings, ids or paths. Pure: the inputs are
// the error text Playwright reported and, when the runtime healer diagnosed the failure, its reason
// (src/healer/classify.ts already tells a backend error from a sign-in redirect from an overlay).
//
// The categories decide what counts as evidence of flakiness:
//   INFRA, APP_ERROR — the environment, not the test: excluded from failure rates (classify.ts).
//   SESSION          — a sign-in redirect / 401 / 403: with shared accounts usually one test logging
//                      another out, so it counts as a real failure (root cause ISOLATION).
//   NAVIGATION       — includes net::ERR_ABORTED and "interrupted by another navigation", which is a
//                      navigation started before the previous one finished (root cause SYNC).

const MAX_MESSAGE = 4096;

/** Masks credentials and typed values before anything is written to history. */
export function maskSecrets(text: string): string {
  return redactSecrets(text).replace(
    /\b(fill|type|pressSequentially)\((["'`])[\s\S]*?\2/g,
    (_match, verb: string) => `${verb}("***")`,
  );
}

/** ANSI codes, absolute paths, long hex ids, numbers and durations replaced by placeholders. */
export function normalize(message: string): string {
  return stripAnsi(message)
    .replace(/[A-Za-z]:[\\/][^\s'"`)]+/g, '<path>')
    .replace(/(?<![\w.])\/(?:[\w.-]+\/)+[\w.-]+/g, '<path>')
    .replace(/\b[0-9a-f]{12,}\b/gi, '<id>')
    .replace(/\d+(?:\.\d+)?/g, 'N')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function firstLine(text: string): string {
  return (
    text
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ''
  );
}

export interface CategorizeInput {
  message: string;
  status: AttemptStatus;
  /** The runtime healer's diagnosis of the failing action, when it made one. */
  healReasons?: string[];
}

const INFRA =
  /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ENOSPC|net::ERR_(?:CONNECTION_\w+|NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|TIMED_OUT|NETWORK_\w+|ADDRESS_UNREACHABLE|SSL_\w+|CERT_\w+|PROXY_\w+)|Target crashed|Page crashed|browser has disconnected|Browser (?:has been )?closed|Worker process exited|Executable doesn't exist/i;
const APP_ERROR =
  /\b5\d\d\b[^\n]*(?:error|gateway|unavailable)|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Time-?out|application error/i;
const SESSION =
  /\b(?:401|403)\b|Unauthori[sz]ed|\bForbidden\b|sign-?in page|authentication problem|redirected to (?:the )?(?:log-?in|sign-?in)/i;
const NAVIGATION =
  /net::ERR_ABORTED|interrupted by another navigation|page\.goto:|page\.waitForURL:|waitForNavigation|waitForLoadState|frame was detached|Navigation failed|toHaveURL|had not finished loading/i;
const ACTIONABILITY =
  /intercepts pointer events|element is not enabled|element is disabled|element is not visible|element is not stable|not editable|outside of the viewport|covers it|kept moving/i;
const ASSERTION =
  /\bexpect\(|\.(?:toHave|toBe|toContain|toEqual|toMatch)\w*\(|Expected\b[\s\S]*Received/;
const CLOSED = /Target page, context or browser has been closed|has been closed/i;

export function categorize(input: CategorizeInput): ErrorCategory {
  const message = stripAnsi(input.message.slice(0, MAX_MESSAGE));
  for (const reason of input.healReasons ?? []) {
    const fromHealer = categorizeHealReason(reason);
    if (fromHealer) return fromHealer;
  }
  if (input.status === 'timedOut' || /Test timeout of \d+ms exceeded/.test(message)) {
    return 'TEST_TIMEOUT';
  }
  if (INFRA.test(message)) return 'INFRA';
  if (APP_ERROR.test(message)) return 'APP_ERROR';
  if (SESSION.test(message)) return 'SESSION';
  if (NAVIGATION.test(message)) return 'NAVIGATION';
  if (isStrictModeViolation(message)) return 'LOCATOR';
  if (ASSERTION.test(message)) {
    const received = /Received(?: string| value)?:\s*(.*)/.exec(message)?.[1]?.trim() ?? '';
    if (!received) return /Timed out/i.test(message) ? 'ASSERTION_TIMEOUT' : 'ASSERTION_VALUE';
    if (/element\(s\) not found|^hidden$|not visible/i.test(received)) return 'ASSERTION_TIMEOUT';
    return 'ASSERTION_VALUE';
  }
  if (ACTIONABILITY.test(message)) return 'ACTIONABILITY';
  if (/Timeout \d+ms exceeded/.test(message)) {
    // The element was found but the action never completed: actionability. Never found: locator.
    return /locator resolved to|attempting \w+ action/i.test(message) ? 'ACTIONABILITY' : 'LOCATOR';
  }
  if (CLOSED.test(message)) return 'INFRA';
  return 'UNKNOWN';
}

/** The healer's NOT_LOCATOR reason texts (src/healer/classify.ts) mapped to a category. */
function categorizeHealReason(reason: string): ErrorCategory | undefined {
  if (/HTTP 5\d\d|error page/i.test(reason)) return 'APP_ERROR';
  if (/HTTP 40[13]|authentication problem|sign-in page/i.test(reason)) return 'SESSION';
  if (/HTTP 4\d\d/i.test(reason)) return 'APP_ERROR';
  if (/network failure loading the page/i.test(reason)) {
    return /ERR_ABORTED/i.test(reason) ? 'NAVIGATION' : 'INFRA';
  }
  if (/had not finished loading|readyState/i.test(reason)) return 'NAVIGATION';
  if (/overlay|disabled|not visible|not editable|kept moving/i.test(reason)) return 'ACTIONABILITY';
  if (/crashed|was closed/i.test(reason)) return 'INFRA';
  return undefined;
}

/** `CATEGORY|file:line|first normalized line`: equal for the same failure across runs. */
export function signatureOf(
  category: ErrorCategory,
  location: string | undefined,
  message: string,
): string {
  return `${category}|${location ?? '?'}|${firstLine(normalize(message)).slice(0, 160)}`;
}

/** The first few lines of an error, masked, for history and reports. */
export function shortMessage(message: string, maxChars = 600): string {
  const lines = stripAnsi(message.slice(0, MAX_MESSAGE))
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
    .slice(0, 8)
    .join('\n');
  return maskSecrets(lines).slice(0, maxChars);
}

/** Environment failures say nothing about the test; they are excluded from failure rates. */
export function isEnvironmentCategory(category: ErrorCategory | undefined): boolean {
  return category === 'INFRA' || category === 'APP_ERROR';
}
