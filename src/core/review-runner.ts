import { runLocalReview, type LocalReviewOptions } from '../agents/run-local-review';
import { autoReviewDisabled, ignoredAiSettings, reviewMode } from './review-config';
import { ranOnClaude, type AgentUsage, type ReviewStage } from './review-queue';
import { startBackgroundReview } from './review-worker';
import { formatDuration } from './text-utils';

// The automatic review. Every pipeline command (flow, convert, dedup) calls dispatchReview once its
// files are on disk; the five agents then run as local TypeScript (src/agents/), never as a model:
//
//   dedup -> import-guardian, pom-architect, dedup-guardian, assertion-architect (analysis in
//   parallel, fixes one agent at a time under file locks) -> playback with the runtime locator
//   healer -> locator-healer -> summary.
//
// QA_REVIEW_MODE=background hands the playback to the detached worker (review-worker.ts); the static
// agents still run, and print, before the command returns.

export type AutomaticReviewOptions = Omit<LocalReviewOptions, 'playback'>;

export interface DispatchOptions extends AutomaticReviewOptions {
  /** Injected by tests; everything else starts the real detached worker. */
  startWorker?: typeof startBackgroundReview;
}

function noteIgnoredSettings(log: (line: string) => void): void {
  const ignored = ignoredAiSettings();
  if (ignored.length > 0) {
    log(
      `\nIgnored (the agents run locally and never call a model): ${ignored.join(', ')}. ` +
        'Remove them from .env.',
    );
  }
}

/** Reviews a freshly generated case: what flow, convert and dedup call. */
export async function dispatchReview(
  caseSlug: string,
  options: DispatchOptions = {},
): Promise<boolean> {
  const log = options.log ?? console.log;
  if (autoReviewDisabled()) {
    log('\nAutomatic agent review is off (QA_AUTO_REVIEW).');
    return true;
  }
  noteIgnoredSettings(log);
  return runLocalReview(caseSlug, {
    ...options,
    playback: reviewMode(),
    startWorker: options.startWorker ?? startBackgroundReview,
  });
}

/**
 * Runs what a case is owed and waits for it: the background worker's entry point, and
 * `npm run review -- --case X --wait`.
 */
export async function runAutomaticReview(
  caseSlug: string,
  options: AutomaticReviewOptions = {},
): Promise<boolean> {
  if (autoReviewDisabled()) {
    (options.log ?? console.log)('\nAutomatic agent review is off (QA_AUTO_REVIEW).');
    return true;
  }
  return runLocalReview(caseSlug, { ...options, playback: 'foreground' });
}

/** `npm run review -- --case X`: re-runs only what failed or never finished. */
export async function retryReview(
  caseSlug: string,
  options: DispatchOptions & { wait?: boolean } = {},
): Promise<boolean> {
  noteIgnoredSettings(options.log ?? console.log);
  return runLocalReview(caseSlug, {
    ...options,
    retry: true,
    playback: options.wait ? 'foreground' : reviewMode(),
    startWorker: options.startWorker ?? startBackgroundReview,
  });
}

/**
 * Stages recorded before the agents ran locally were run by Claude; their model, tokens and cost
 * are shown exactly as recorded. Local stages never carry any of these.
 */
function historicalUsage(usage: AgentUsage | undefined, model: string | undefined): string {
  if (!usage) return ` · Claude (historical${model ? `, ${model}` : ''}; usage not recorded)`;
  const k = (n: number) => (n < 1000 ? `${n}` : `${Math.round(n / 1000)}k`);
  const counts = [usage.inputTokens, usage.cacheReadTokens, usage.cacheCreationTokens];
  const input = counts.reduce<number>((sum, n) => sum + (n ?? 0), 0);
  const tokensKnown = [...counts, usage.outputTokens].some((n) => n !== undefined);
  return [
    ' · Claude (historical)',
    usage.model ?? model,
    usage.turns !== undefined ? `${usage.turns} turns` : undefined,
    tokensKnown ? `${k(input)} in / ${k(usage.outputTokens ?? 0)} out tokens` : undefined,
    usage.costUsd !== undefined ? `$${usage.costUsd.toFixed(3)}` : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(' · ');
}

const STATUS_LABEL: Record<ReviewStage['status'], string> = {
  queued: 'Queued',
  running: 'Running',
  completed: 'Completed',
  failed: 'FAILED',
  skipped: 'Not run',
  'not-triggered': 'Not triggered',
};

export function describeStage(stage: ReviewStage, { compact = false } = {}): string {
  const name = `[${stage.agent}]`;
  const reason = stage.reason ? ` - ${stage.reason}` : '';
  if (stage.status !== 'completed') return `${name} ${STATUS_LABEL[stage.status]}${reason}`;
  const took = stage.durationMs !== undefined ? ` in ${formatDuration(stage.durationMs)}` : '';
  const how =
    stage.cachedFrom !== undefined
      ? ` (reused: files unchanged since ${stage.cachedFrom})`
      : ranOnClaude(stage)
        ? historicalUsage(stage.usage, stage.model)
        : stage.engine === 'deterministic'
          ? ' · deterministic triage, no model call'
          : ' · local, no model call';
  const head = `${name} Completed (${stage.outcome})${took}${how}`;
  if (!stage.findings) return `${head} - the report did not itemise its findings.`;
  const fixed = stage.findings.filter((f) => f.resolution === 'fixed').length;
  const blocking = stage.findings.filter(
    (f) => f.severity === 'blocking' && f.resolution === 'open',
  ).length;
  const counts = `${head} - ${stage.findings.length} finding(s): ${fixed} fixed, ${blocking} blocking.`;
  if (compact) return counts;
  return [
    counts,
    ...stage.findings.map(
      (f) =>
        `  - [${f.resolution}]${f.rule ? ` ${f.rule}` : ''} ${f.description}${f.file ? ` (${f.file}${f.line ? `:${f.line}` : ''})` : ''}`,
    ),
  ].join('\n');
}
