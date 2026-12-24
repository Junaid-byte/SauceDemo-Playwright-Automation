import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page, Request, Response, TestInfo } from '@playwright/test';
import { automationRoot } from '../core/paths';
import { loadSites, siteEnv, siteOfPomFile, type ResolvedSite } from '../core/sites';
import type { LiteralArg, LocatorStep } from '../core/types';
import { candidatesFor, verifyCandidates } from './candidates';
import {
  actionMayHaveDispatched,
  classifyFailure,
  isStrictModeViolation,
  stripAnsi,
  type PageHealth,
} from './classify';
import {
  HEAL_EVENTS_ATTACHMENT,
  HEAL_SUMMARY_ATTACHMENT,
  fingerprintsPath,
  healerEnabled,
  healerStateDir,
  pendingFingerprintsDir,
  persistenceAllowed,
} from './config';
import { clearStoredElements, probeElements } from './dom-probe';
import { buildIntent, parseLocatorDescription } from './intent';
import { callSiteFrom, hashText, resolveDeclaration, type CallSite } from './pom-source';
import { rankCandidates, summarize } from './rank';
import { buildLocator } from './render';
import { renderEventMarkdown } from './report';
import type {
  ElementInfo,
  FailureClassification,
  Fingerprint,
  HealEvent,
  HealStatus,
  LocatorDeclaration,
  Replacement,
  ReplacementStep,
} from './types';

// The runtime half of the self-healing locator engine. It wraps the action methods of Playwright's
// Locator prototype once per worker; the wrapper does nothing unless a test session is active (the
// `locatorHealer` auto fixture in src/fixtures/base.fixture.ts starts one per test) and the action
// was issued from a POM file. A successful action costs one stack capture, plus — the first time a
// locator is used in a worker — one non-waiting read that fingerprints its element.
//
// The original action runs at most once, with its whole time budget. Whether the element exists is
// found out first, by waiting for it, never by running the action with a short timeout: an action cut
// off half-way has already clicked or typed, and running it again would do so twice.
//
// When the element does not appear, or the action fails:
//   1. non-timeout, non-strict errors are rethrown untouched;
//   2. the failure is classified (classify.ts) — network/backend/auth/loading/crash/disabled/overlay,
//      or a page of another website than the POM file's, are NOT_LOCATOR and never lead to a
//      different selector;
//   3. for a real locator failure the page is probed (dom-probe.ts), the intended element is ranked
//      (rank.ts) and a replacement is verified against that exact element (candidates.ts);
//   4. the action is retried once with the replacement, only when the original action provably
//      never ran (Playwright had not resolved an element), and its effect is confirmed;
//   5. the outcome is recorded as an event; the reporter (src/reporters/locator-healer.reporter.ts)
//      decides, after the run and in one process, whether the POM file is rewritten.
// Whenever the engine cannot heal, the original error is rethrown, so the test fails exactly as it
// would have without it.

type ActionFn = (this: Locator, ...args: unknown[]) => Promise<unknown>;

export const WRAPPED_ACTIONS = [
  'click',
  'dblclick',
  'fill',
  'press',
  'pressSequentially',
  'check',
  'uncheck',
  'selectOption',
  'hover',
  'tap',
  'focus',
  'setInputFiles',
] as const;

// Which argument carries the options object. clear/setChecked/type are left alone on purpose: they
// delegate to fill/check/uncheck internally, which are wrapped.
const OPTIONS_INDEX: Record<string, number> = {
  click: 0,
  dblclick: 0,
  hover: 0,
  tap: 0,
  focus: 0,
  check: 0,
  uncheck: 0,
  fill: 1,
  press: 1,
  pressSequentially: 1,
  selectOption: 1,
  setInputFiles: 1,
};

const INSTALLED = Symbol.for('qa.locatorHealer.installed');
const DEFAULT_PROBE_MS = 10_000;
const CONSEQUENTIAL =
  /\b(?:pay|payment|place ?order|submit|delete|remove|confirm|purchase|buy|checkout|transfer|send|order)\b/i;

export interface HealerOverrides {
  enabled?: boolean;
  /** false: never let the reporter write (tests). */
  persist?: boolean;
  pomRoots?: string[];
  rootDir?: string;
  stateDir?: string;
  probeMs?: number;
  /** Instead of src/pom/sites.json. */
  sites?: ResolvedSite[];
}

interface HealthState {
  documentStatus?: number;
  documentFailure?: string;
  crashed: boolean;
}

interface Session {
  page: Page;
  testInfo: TestInfo;
  actionTimeout: number;
  startedAt: number;
  health: HealthState;
  events: HealEvent[];
  detach: () => void;
}

let overrides: HealerOverrides = {};
let session: Session | undefined;

const healedInWorker = new Map<string, { original: string; replacement: Replacement }>();
const declarationCache = new Map<string, LocatorDeclaration | null>();
const capturedThisWorker = new Set<string>();
const captureAttempts = new Map<string, number>();
let fingerprints: Map<string, Fingerprint> | undefined;
const newFingerprints = new Map<string, Fingerprint>();

/** Test hook: point the engine at other POM roots / state, or tune timings. */
export function configureLocatorHealer(next: HealerOverrides): void {
  overrides = { ...overrides, ...next };
  if (next.stateDir) fingerprints = undefined;
}

export function resetLocatorHealer(): void {
  overrides = {};
  healedInWorker.clear();
  declarationCache.clear();
  capturedThisWorker.clear();
  captureAttempts.clear();
  newFingerprints.clear();
  fingerprints = undefined;
}

function enabled(): boolean {
  return overrides.enabled ?? healerEnabled();
}

function rootDir(): string {
  return overrides.rootDir ?? automationRoot();
}

function pomRoots(): string[] {
  return overrides.pomRoots ?? [path.join(rootDir(), 'src', 'pom')];
}

function stateDir(): string {
  return overrides.stateDir ?? healerStateDir();
}

// ---------------------------------------------------------------------------------------------
// Installation and per-test session

export function installLocatorHealer(page: Page): void {
  const proto = Object.getPrototypeOf(page.locator('html')) as Record<string | symbol, unknown>;
  if (proto[INSTALLED]) return;
  for (const action of WRAPPED_ACTIONS) {
    const original = proto[action] as ActionFn | undefined;
    if (typeof original !== 'function') continue;
    proto[action] = function healingAction(this: Locator, ...args: unknown[]) {
      const caller = callSitesBelow(healingAction);
      return dispatch(this, action, args, {
        atCaller: (fn) => withCaller(caller, fn),
        run: (target, runArgs) =>
          withCaller(caller, () => invokeOriginal(target, action, original, runArgs)),
      });
    };
  }
  proto[INSTALLED] = true;
}

export async function startHealerSession(
  page: Page,
  testInfo: TestInfo,
  options: { actionTimeout?: number } = {},
): Promise<() => Promise<void>> {
  installLocatorHealer(page);
  const health: HealthState = { crashed: false };
  const onResponse = (response: Response) => {
    try {
      if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) {
        health.documentStatus = response.status();
        health.documentFailure = undefined;
      }
    } catch {
      // Responses without a frame (service workers) are not document loads.
    }
  };
  const onRequestFailed = (request: Request) => {
    try {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        health.documentFailure = request.failure()?.errorText ?? 'request failed';
      }
    } catch {
      // As above.
    }
  };
  const onCrash = () => {
    health.crashed = true;
  };
  page.on('response', onResponse);
  page.on('requestfailed', onRequestFailed);
  page.on('crash', onCrash);

  const current: Session = {
    page,
    testInfo,
    actionTimeout: options.actionTimeout ?? 0,
    startedAt: Date.now(),
    health,
    events: [],
    detach: () => {
      page.off('response', onResponse);
      page.off('requestfailed', onRequestFailed);
      page.off('crash', onCrash);
    },
  };
  session = current;

  return async () => {
    try {
      if (enabled() && testInfo.status !== testInfo.expectedStatus) await diagnoseAssertions(current);
    } catch {
      // Diagnosis is a report-only extra; it must never change the test's result.
    }
    current.detach();
    if (session === current) session = undefined;
    flushFingerprints();
    if (current.events.length > 0) {
      await testInfo.attach(HEAL_EVENTS_ATTACHMENT, {
        body: JSON.stringify(current.events),
        contentType: 'application/json',
      });
      await testInfo.attach(HEAL_SUMMARY_ATTACHMENT, {
        body: current.events.map((e) => renderEventMarkdown(e)).join('\n\n'),
        contentType: 'text/markdown',
      });
    }
  };
}

// ---------------------------------------------------------------------------------------------
// The wrapper

/**
 * Calls Playwright's own action as a method of the same name on the locator, not through `.apply`:
 * Playwright names the API call (`locator.click` in errors, step titles and traces) from the calling
 * stack frame, so `.apply` would surface as `locator.apply`. The own property shadows the wrapper only
 * for the synchronous start of the call, which is when Playwright reads that frame.
 */
function invokeOriginal(target: Locator, action: string, original: ActionFn, args: unknown[]): Promise<unknown> {
  const holder = target as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
  Object.defineProperty(target, action, { value: original, configurable: true, writable: true });
  try {
    return holder[action]!(...args);
  } finally {
    delete holder[action];
  }
}

/** Playwright's own action, and any other Playwright call, reported at the line that issued the action. */
interface Invoker {
  run: (target: Locator, args: unknown[]) => Promise<unknown>;
  atCaller: <T>(fn: () => T) => T;
}

function callSitesBelow(fn: (...args: never[]) => unknown): NodeJS.CallSite[] {
  const previous = Error.prepareStackTrace;
  const holder: { stack?: unknown } = {};
  try {
    Error.prepareStackTrace = (_error, frames) => frames;
    Error.captureStackTrace(holder, fn);
    return Array.isArray(holder.stack) ? (holder.stack as NodeJS.CallSite[]) : [];
  } finally {
    Error.prepareStackTrace = previous;
  }
}

const THIS_FILE = callSitesBelow(callSitesBelow)[0]?.getFileName();

/**
 * Runs `fn` so that a stack captured while it starts continues from `caller` instead of through this
 * file. Playwright captures one then, and takes from it the location of the error, the code frame and
 * the report step: without this they all point at the healer rather than at the POM or test line.
 */
function withCaller<T>(caller: NodeJS.CallSite[], fn: () => T): T {
  const previous = Error.prepareStackTrace;
  const format =
    previous ??
    ((error: Error, frames: NodeJS.CallSite[]) => [String(error), ...frames.map((f) => `    at ${f}`)].join('\n'));
  Error.prepareStackTrace = (error, frames) => {
    const own = frames.findIndex((frame) => frame.getFileName() === THIS_FILE);
    return format(error, own === -1 ? frames : [...frames.slice(0, own), ...caller]);
  };
  try {
    return fn();
  } finally {
    Error.prepareStackTrace = previous;
  }
}

/** Changes an error's message, also where its stack repeats it: reporters print the stack. */
function reword(error: unknown, change: (message: string) => string): unknown {
  if (!(error instanceof Error)) return error;
  const { message, stack } = error;
  error.message = change(message);
  if (stack) error.stack = stack.replace(message, () => error.message);
  return error;
}

function dispatch(locator: Locator, action: string, args: unknown[], invoker: Invoker): Promise<unknown> {
  const current = session;
  if (!current || !enabled()) return invoker.run(locator, args);
  let page: Page;
  try {
    page = locator.page();
  } catch {
    return invoker.run(locator, args);
  }
  if (page !== current.page) return invoker.run(locator, args);
  const site = callSiteFrom(new Error().stack, pomRoots());
  if (!site) return invoker.run(locator, args);
  return runWithHealing(current, locator, action, args, site, invoker);
}

function describeLocator(locator: Locator): string {
  try {
    return locator.toString();
  } catch {
    return '<unknown locator>';
  }
}

function declarationFor(site: CallSite, description: string): LocatorDeclaration | undefined {
  const cacheKey = `${site.file}:${site.line}:${site.column}|${description}`;
  if (!declarationCache.has(cacheKey)) {
    declarationCache.set(cacheKey, resolveDeclaration(site, { rootDir: rootDir(), description }) ?? null);
  }
  return declarationCache.get(cacheKey) ?? undefined;
}

function keyOf(site: CallSite, description: string, declaration?: LocatorDeclaration): string {
  if (declaration) return `${declaration.file}#${declaration.className}.${declaration.property}`;
  const rel = path.relative(rootDir(), site.file).split(path.sep).join('/');
  return `${rel}:${site.line}|${description}`;
}

interface Budget {
  /** Total time the action may take, in ms; Infinity when unbounded. */
  total: number;
}

function budgetOf(current: Session, action: string, args: unknown[]): Budget {
  const options = args[OPTIONS_INDEX[action] ?? 0] as { timeout?: number } | undefined;
  const explicit = options && typeof options === 'object' ? options.timeout : undefined;
  if (explicit !== undefined) return { total: explicit > 0 ? explicit : Infinity };
  if (current.actionTimeout > 0) return { total: current.actionTimeout };
  const testTimeout = current.testInfo.timeout;
  if (testTimeout > 0) {
    return { total: Math.max(1000, testTimeout - (Date.now() - current.startedAt) - 1000) };
  }
  return { total: Infinity };
}

function withTimeout(action: string, args: unknown[], timeout: number): unknown[] {
  const index = OPTIONS_INDEX[action] ?? 0;
  const copy = [...args];
  while (copy.length < index) copy.push(undefined);
  const options = copy[index];
  copy[index] = { ...(options && typeof options === 'object' ? options : {}), timeout: Math.max(1, Math.round(timeout)) };
  return copy;
}

async function runWithHealing(
  current: Session,
  locator: Locator,
  action: string,
  args: unknown[],
  site: CallSite,
  invoker: Invoker,
): Promise<unknown> {
  const page = current.page;
  const description = describeLocator(locator);
  const declaration = declarationFor(site, description);
  const key = keyOf(site, description, declaration);
  const wrongSite = await wrongSiteReason(page.url(), site.file);

  if (declaration && !wrongSite) await captureFingerprint(locator, key, declaration);

  const { total } = budgetOf(current, action, args);
  const probeMs = Math.min(overrides.probeMs ?? DEFAULT_PROBE_MS, total);
  const startedAt = Date.now();
  const startedUrl = page.url();
  const remaining = () => total - (Date.now() - startedAt);
  const runOnce = async (target: Locator) => {
    if (!Number.isFinite(total)) return invoker.run(target, args);
    try {
      return await invoker.run(target, withTimeout(action, args, remaining()));
    } catch (error) {
      // Part of the time went into waiting for the element: report all of it, not what was left.
      throw reword(error, (m) => m.replace(/Timeout \d+ms exceeded/, `Timeout ${Math.round(total)}ms exceeded`));
    }
  };

  // Healed earlier in this worker: the verified replacement, unless this page has the original again.
  const known = wrongSite ? undefined : healedInWorker.get(key);
  if (known && known.original === description) {
    const replacement = buildLocator(page, known.replacement.steps);
    if (await replacementApplies(locator, replacement, probeMs)) return runOnce(replacement);
  }

  const failure = { current, locator, action, args, site, description, declaration, key, remaining, startedUrl, wrongSite, invoker, runOnce };
  if (probeMs < total) {
    const missing = await waitForElement(locator, probeMs, action, invoker);
    if (missing) return handleFailure({ ...failure, error: missing, started: false });
  }
  try {
    return await runOnce(locator);
  } catch (error) {
    return handleFailure({ ...failure, error, started: true });
  }
}

/** How many elements match now; undefined when that cannot be told (a hung page, a bad selector). */
async function countWithin(locator: Locator, ms: number): Promise<number | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  try {
    return await Promise.race([locator.count().catch(() => undefined), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Waits until the locator matches something. Returns the error to fail with when nothing appeared in
 * time; anything else that goes wrong is left for the action itself to run into.
 */
async function waitForElement(
  locator: Locator,
  timeout: number,
  action: string,
  invoker: Invoker,
): Promise<Error | undefined> {
  if ((await invoker.atCaller(() => countWithin(locator, timeout))) !== 0) return undefined;
  try {
    await invoker.atCaller(() => locator.waitFor({ state: 'attached', timeout }));
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      return reword(error, (m) => m.replace('locator.waitFor', `locator.${action}`)) as Error;
    }
  }
  return undefined;
}

/** Whether this page is one where the original locator is broken and its replacement works. */
async function replacementApplies(original: Locator, replacement: Locator, timeout: number): Promise<boolean> {
  const check = async () => {
    if ((await countWithin(original, timeout)) === 1) return 'original';
    return (await countWithin(replacement, timeout)) === 1 ? 'replacement' : undefined;
  };
  let match = await check();
  if (!match) {
    // The page may still be loading: wait for whichever of the two it turns out to have.
    await original.or(replacement).first().waitFor({ state: 'attached', timeout }).catch(() => undefined);
    match = await check();
  }
  return match === 'replacement';
}

let configuredSites: Promise<ResolvedSite[]> | undefined;

/**
 * Why the page is not on the website the POM file belongs to; undefined when it is, or when there is
 * only one website. Every site has a login screen with an email field, so healing across sites would
 * "repair" one site's locator with the other's element.
 */
async function wrongSiteReason(url: string, pomFile: string): Promise<string | undefined> {
  const host = URL.canParse(url) ? new URL(url).host : '';
  if (!host) return undefined;
  const sites = overrides.sites ?? (await (configuredSites ??= loadSites().catch(() => [])));
  const pageSite = sites.find((site) =>
    [site.baseUrl, siteEnv(site.name, 'BASE_URL')].some(
      (base) => base && URL.canParse(base) && new URL(base).host === host,
    ),
  )?.name;
  const folders = pomRoots().map((root) => siteOfPomFile(path.relative(root, pomFile)));
  const pomSite = sites.find((site) => folders.includes(site.name))?.name;
  if (pageSite === pomSite) return undefined;
  return pomSite
    ? `the locator belongs to the "${pomSite}" site, but the page is on ${host}`
    : `the locator belongs to the default site, but the page (${host}) is on the "${pageSite}" site`;
}

interface FailureContext {
  current: Session;
  locator: Locator;
  action: string;
  args: unknown[];
  site: CallSite;
  description: string;
  declaration?: LocatorDeclaration;
  key: string;
  error: unknown;
  /** Time left for the action, in ms. */
  remaining: () => number;
  /** False when the element never appeared, so the action has not been run yet. */
  started: boolean;
  startedUrl: string;
  wrongSite?: string;
  invoker: Invoker;
  /** Runs the action on a locator with all the time that is left. */
  runOnce: (target: Locator) => Promise<unknown>;
}

async function handleFailure(ctx: FailureContext): Promise<unknown> {
  const { current, locator, action, args, error, remaining, runOnce } = ctx;
  if (!(error instanceof Error)) throw error;
  const strict = isStrictModeViolation(error.message);
  if (error.name !== 'TimeoutError' && !strict) throw error;

  const page = current.page;
  const matchCount = await safeCount(locator);
  const health = await pageHealth(current);
  const classification = classifyFailure({
    errorName: error.name,
    message: error.message,
    matchCount,
    health,
    pomFile: ctx.declaration?.file ?? relative(ctx.site.file),
    wrongSite: ctx.wrongSite,
  });
  // Only an action that has not run yet may still be run: anything else could do it twice.
  const canContinue = !ctx.started && remaining() > 0;

  if (classification.category === 'NOT_LOCATOR') {
    if (canContinue) {
      try {
        return await runOnce(locator);
      } catch (late) {
        record(ctx, 'NOT_LOCATOR', classification, {});
        throw late;
      }
    }
    record(ctx, 'NOT_LOCATOR', classification, {});
    throw error;
  }

  const attempt = await heal(page, locator, ctx.description, action, ctx.declaration, ctx.key, classification);
  if (!attempt.replacement) {
    if (canContinue) {
      // The element may simply be slow to appear: give the original locator its full time first.
      try {
        return await runOnce(locator);
      } catch (late) {
        record(ctx, attempt.status, classification, attempt);
        throw late;
      }
    }
    record(ctx, attempt.status, classification, attempt);
    throw error;
  }

  // Safe-retry rules. A missing or ambiguous locator fails before Playwright touches any element, so
  // the action never ran; the call log must agree, and a consequential action is never retried after
  // the page has moved on.
  const consequential =
    ['click', 'dblclick', 'tap', 'press'].includes(action) &&
    CONSEQUENTIAL.test(
      `${ctx.declaration?.property ?? ''} ${ctx.description} ${attempt.replacement.expression}`.replace(
        /([a-z])([A-Z])/g,
        '$1 $2',
      ),
    );
  if (actionMayHaveDispatched(error.message) || (consequential && page.url() !== ctx.startedUrl)) {
    record(ctx, 'RETRY_SKIPPED_UNSAFE', classification, {
      ...attempt,
      retry: 'skipped — the original action may already have run, so it was not repeated',
    });
    throw error;
  }

  const healedLocator = buildLocator(page, attempt.replacement.steps);
  let result: unknown;
  try {
    const left = remaining();
    result = await ctx.invoker.run(
      healedLocator,
      Number.isFinite(left) ? withTimeout(action, args, Math.max(left, 1000)) : args,
    );
  } catch (retryError) {
    record(ctx, 'RETRY_FAILED', classification, {
      ...attempt,
      retry: `failed — ${firstLine(retryError)}`,
    });
    throw error;
  }
  const effect = await confirmEffect(action, args, healedLocator, result);
  if (!effect.ok) {
    record(ctx, 'RETRY_FAILED', classification, { ...attempt, retry: `failed — ${effect.detail}` });
    throw error;
  }

  healedInWorker.set(ctx.key, { original: ctx.description, replacement: attempt.replacement });
  const persist =
    overrides.persist !== false && persistenceAllowed() && !!ctx.declaration?.persistable;
  record(ctx, persist ? 'HEALED' : 'HEALED_IN_MEMORY', classification, {
    ...attempt,
    retry: `passed — ${effect.detail}`,
    persist,
  });
  return result;
}

interface HealAttempt {
  status: HealStatus;
  replacement?: Replacement;
  verification?: string;
  retry?: string;
  candidates?: HealEvent['candidates'];
  notes?: string[];
  persist?: boolean;
}

async function heal(
  page: Page,
  locator: Locator,
  description: string,
  action: string,
  declaration: LocatorDeclaration | undefined,
  key: string,
  classification: FailureClassification,
): Promise<HealAttempt> {
  const fingerprint = fingerprintFor(key, declaration);
  const intent = buildIntent({ description, action, property: declaration?.property, fingerprint });
  const notes: string[] = [];
  if (fingerprint) notes.push(`fingerprint from ${fingerprint.capturedAt} used`);
  try {
    let elements: ElementInfo[];
    if (classification.category === 'LOCATOR_AMBIGUOUS') {
      // Only the elements the old locator still matches are candidates; which one was meant can only
      // come from evidence (fingerprint, property name), never from position.
      elements = await locator.evaluateAll(probeElements, { store: true, filter: false, max: 50 });
      if (!fingerprint) notes.push('no fingerprint of the original element was available');
    } else {
      elements = await page
        .locator('body *')
        .evaluateAll(probeElements, { store: true, filter: true, max: 4000 });
    }
    const rank = rankCandidates(intent, elements);
    const candidates = summarize(rank.ranked);
    if (rank.decision !== 'MATCH' || !rank.best) {
      return {
        status: rank.decision === 'AMBIGUOUS' ? 'AMBIGUOUS' : 'UNRESOLVED',
        verification: `not attempted — ${rank.reason}`,
        candidates,
        notes,
      };
    }
    const verified = await verifyCandidates(page, rank.best.element.index, candidatesFor(rank.best.element), intent);
    if (!verified) {
      return {
        status: 'UNRESOLVED',
        verification:
          `failed — ${rank.reason}, but no locator for it resolves to that element alone ` +
          'without a positional index',
        candidates,
        notes,
      };
    }
    if (verified.replacement.expression === `page.${description}`) {
      return {
        status: 'NOT_LOCATOR',
        verification: 'the original locator itself resolves to the intended element',
        candidates,
        notes,
      };
    }
    notes.push(`identified ${rank.reason}`);
    return { status: 'HEALED', replacement: verified.replacement, verification: verified.verification, candidates, notes };
  } catch (error) {
    return { status: 'UNRESOLVED', verification: `failed — ${firstLine(error)}`, notes };
  } finally {
    await page.evaluate(clearStoredElements).catch(() => undefined);
  }
}

async function confirmEffect(
  action: string,
  args: unknown[],
  locator: Locator,
  result: unknown,
): Promise<{ ok: boolean; detail: string }> {
  try {
    switch (action) {
      case 'fill': {
        const value = args[0];
        if (typeof value !== 'string') return { ok: true, detail: 'fill completed' };
        const tag = await locator.evaluate((el) => el.tagName.toLowerCase());
        if (tag !== 'input' && tag !== 'textarea') return { ok: true, detail: 'fill completed' };
        const actual = await locator.inputValue({ timeout: 2000 });
        return actual === value
          ? { ok: true, detail: 'the field now holds the intended value' }
          : { ok: false, detail: 'the field does not hold the filled value' };
      }
      case 'check':
        return (await locator.isChecked())
          ? { ok: true, detail: 'the control is now checked' }
          : { ok: false, detail: 'the control is not checked' };
      case 'uncheck':
        return !(await locator.isChecked())
          ? { ok: true, detail: 'the control is now unchecked' }
          : { ok: false, detail: 'the control is still checked' };
      case 'selectOption':
        return Array.isArray(result) && result.length > 0
          ? { ok: true, detail: `selected ${JSON.stringify(result)}` }
          : { ok: false, detail: 'no option was selected' };
      default:
        return { ok: true, detail: `${action} completed on the verified element` };
    }
  } catch (error) {
    // The action itself succeeded; a page that navigated away can't be inspected afterwards.
    return { ok: true, detail: `${action} completed (effect not inspectable: ${firstLine(error)})` };
  }
}

function record(
  ctx: FailureContext,
  status: HealStatus,
  failure: FailureClassification,
  attempt: Partial<HealAttempt>,
): void {
  const info = ctx.current.testInfo;
  ctx.current.events.push({
    version: 1,
    at: new Date().toISOString(),
    status,
    test: {
      title: info.titlePath.slice(1).join(' › ') || info.title,
      file: relative(info.file),
      project: info.project.name,
    },
    action: ctx.action,
    original: ctx.description,
    failure,
    declaration: ctx.declaration,
    replacement: attempt.replacement,
    verification: attempt.verification,
    retry: attempt.retry,
    persist: attempt.persist ?? false,
    candidates: attempt.candidates,
    notes: [
      ...(attempt.notes ?? []),
      ...(ctx.declaration && !ctx.declaration.persistable ? [`not written to the POM: ${ctx.declaration.reason}`] : []),
      ...(!ctx.declaration ? ['the locator is not a POM property declaration; it cannot be written back'] : []),
    ],
  });
}

// ---------------------------------------------------------------------------------------------
// Page state

async function safeCount(locator: Locator): Promise<number> {
  try {
    return await locator.count();
  } catch {
    return 0;
  }
}

async function pageHealth(current: Session): Promise<PageHealth> {
  const { page, health } = current;
  if (page.isClosed()) return { closed: true, crashed: health.crashed, url: '' };
  const base: PageHealth = {
    closed: false,
    crashed: health.crashed,
    url: page.url(),
    documentStatus: health.documentStatus,
    documentFailure: health.documentFailure,
  };
  try {
    const state = await page.evaluate(() => {
      const passwords = Array.from(document.querySelectorAll('input[type="password"]'));
      const visible = passwords.some((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
      const text = (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim();
      return { readyState: document.readyState, url: location.href, visible, text: text.slice(0, 401) };
    });
    return {
      ...base,
      url: state.url,
      readyState: state.readyState,
      passwordFieldVisible: state.visible,
      bodyText: state.text.length <= 400 ? state.text : undefined,
    };
  } catch {
    return base;
  }
}

// ---------------------------------------------------------------------------------------------
// Fingerprints: what each POM locator's element looked like when it last worked

function loadFingerprints(): Map<string, Fingerprint> {
  if (fingerprints) return fingerprints;
  fingerprints = new Map();
  const files = [fingerprintsPath(stateDir())];
  try {
    for (const name of fs.readdirSync(pendingFingerprintsDir(stateDir()))) {
      if (name.endsWith('.json')) files.push(path.join(pendingFingerprintsDir(stateDir()), name));
    }
  } catch {
    // No pending fingerprints yet.
  }
  for (const file of files) {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, Fingerprint>;
      for (const [key, value] of Object.entries(data)) fingerprints.set(key, value);
    } catch {
      // Missing or unreadable store: no history, which only makes healing more conservative.
    }
  }
  return fingerprints;
}

function fingerprintFor(key: string, declaration?: LocatorDeclaration): Fingerprint | undefined {
  if (!declaration) return undefined;
  const fp = loadFingerprints().get(key);
  return fp && fp.declarationHash === hashText(declaration.printed) ? fp : undefined;
}

async function captureFingerprint(locator: Locator, key: string, declaration: LocatorDeclaration): Promise<void> {
  if (capturedThisWorker.has(key)) return;
  const attempts = captureAttempts.get(key) ?? 0;
  if (attempts >= 2) return;
  captureAttempts.set(key, attempts + 1);
  try {
    // evaluateAll does not wait: an element that is not there yet is simply not fingerprinted now.
    const [info, extra] = await locator.evaluateAll(probeElements, { store: false, filter: false, max: 2 });
    if (!info || extra) return;
    const rest: Partial<ElementInfo> = { ...info };
    delete rest.index;
    delete rest.visible;
    delete rest.enabled;
    delete rest.editable;
    const fp: Fingerprint = {
      ...(rest as Omit<ElementInfo, 'index' | 'visible' | 'enabled' | 'editable'>),
      declarationHash: hashText(declaration.printed),
      capturedAt: new Date().toISOString(),
    };
    loadFingerprints().set(key, fp);
    newFingerprints.set(key, fp);
    capturedThisWorker.add(key);
  } catch {
    // Fingerprinting is best effort and never affects the action.
  }
}

function flushFingerprints(): void {
  if (newFingerprints.size === 0 || overrides.persist === false) return;
  try {
    const dir = pendingFingerprintsDir(stateDir());
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${process.pid}.json`);
    let existing: Record<string, Fingerprint> = {};
    try {
      existing = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, Fingerprint>;
    } catch {
      // First flush from this worker.
    }
    fs.writeFileSync(file, JSON.stringify({ ...existing, ...Object.fromEntries(newFingerprints) }));
    newFingerprints.clear();
  } catch {
    // Best effort.
  }
}

// ---------------------------------------------------------------------------------------------
// Report-only diagnosis of assertions whose locator matched nothing

function literalToRuntime(arg: LiteralArg): unknown {
  switch (arg.kind) {
    case 'string':
    case 'number':
    case 'boolean':
      return arg.value;
    case 'object':
      return Object.fromEntries(Object.entries(arg.value).map(([k, v]) => [k, literalToRuntime(v)]));
    case 'raw': {
      const regex = /^\/(.*)\/([a-z]*)$/s.exec(arg.text);
      if (regex) return new RegExp(regex[1]!, regex[2]);
      throw new Error(`cannot rebuild ${arg.text}`);
    }
  }
}

function locatorFromSteps(page: Page, steps: LocatorStep[]): Locator {
  let current: Page | Locator = page;
  for (const step of steps) {
    const method: ((...a: unknown[]) => Page | Locator) | undefined = (
      current as unknown as Record<string, (...a: unknown[]) => Page | Locator>
    )[step.strategy];
    if (typeof method !== 'function') throw new Error(`unsupported step ${step.strategy}`);
    current = method.apply(current, step.args.map(literalToRuntime));
  }
  return current as Locator;
}

async function diagnoseAssertions(current: Session): Promise<void> {
  const { page, testInfo } = current;
  if (page.isClosed()) return;
  for (const err of testInfo.errors) {
    const message = stripAnsi(err.message ?? '');
    const locatorLine = /^\s*Locator:\s*(.+)$/m.exec(message);
    if (!locatorLine || !/element\(s\) not found|resolved to 0 elements/i.test(message)) continue;
    const description = locatorLine[1]!.trim();
    if (current.events.some((e) => e.original === description)) continue;
    const site = callSiteFrom(err.stack, pomRoots());
    if (!site) continue;
    const declaration = declarationFor(site, description);
    const steps = parseLocatorDescription(description);
    if (!steps) continue;
    let locator: Locator;
    try {
      locator = locatorFromSteps(page, steps);
    } catch {
      continue;
    }
    if ((await safeCount(locator)) !== 0) continue; // It matches now: not a selector problem.
    const health = await pageHealth(current);
    const wrongSite = await wrongSiteReason(page.url(), site.file);
    const classification = classifyFailure({
      errorName: 'TimeoutError',
      message,
      matchCount: 0,
      health,
      pomFile: declaration?.file,
      wrongSite,
    });
    const ctx: FailureContext = {
      current,
      locator,
      action: 'assertion',
      args: [],
      site,
      description,
      declaration,
      key: keyOf(site, description, declaration),
      error: err,
      remaining: () => 0,
      started: true,
      startedUrl: page.url(),
      wrongSite,
      invoker: { run: async () => undefined, atCaller: (fn) => fn() },
      runOnce: async () => undefined,
    };
    if (classification.category === 'NOT_LOCATOR') {
      record(ctx, 'NOT_LOCATOR', classification, {});
      continue;
    }
    const attempt = await heal(page, locator, description, 'assertion', declaration, ctx.key, classification);
    record(ctx, attempt.replacement ? 'SUGGESTED' : attempt.status, classification, {
      ...attempt,
      retry: 'not attempted — assertions are never retried or changed automatically',
      persist: false,
      notes: [
        ...(attempt.notes ?? []),
        'the failing step is an assertion: the proposal is for review only (locator-healer agent or a person)',
      ],
    });
  }
}

// ---------------------------------------------------------------------------------------------

function relative(file: string): string {
  return path.relative(rootDir(), file).split(path.sep).join('/');
}

function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return stripAnsi(text).split('\n')[0]!.slice(0, 200);
}

/** For tests: the replacement steps the worker is currently using for a key. */
export function healedReplacementFor(key: string): ReplacementStep[] | undefined {
  return healedInWorker.get(key)?.replacement.steps;
}

/** For tests: the events the current test has recorded so far. */
export function currentHealEvents(): HealEvent[] {
  return session ? [...session.events] : [];
}
