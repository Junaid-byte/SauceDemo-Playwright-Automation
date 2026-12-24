import fs from 'node:fs/promises';
import path from 'node:path';
import type { GeneratedFile } from './converter';
import type { DedupEscalation } from './dedup-analysis';
import { DeduplicationError, runDedup, type RunDedupParams, type RunDedupResult } from './dedup';
import { ensureDir, exists, readJson } from './file-utils';
import { reviewManifestPath, reviewsDir, specPath, toRepoRelativePosix } from './paths';
import { autoReviewDisabled as reviewDisabledByEnv } from './review-config';
import { computeReviewScope, type ReviewScope } from './review-scope';
import { healerEnabled } from '../healer/config';
import type { HealCheckStatus } from '../healer/pipeline';
import type { DedupReport } from './types';

// The hand-off between the pipeline, which generates and detects, and the five review agents, which
// judge and fix. Every generation (convert/flow) and every dedup run writes a per-case manifest under
// .automation/reviews/ saying which agents are owed. Writing it runs nothing: review-runner.ts runs
// the agents — all of them local TypeScript in src/agents/, never a model — and records their results
// here, which `npm run review --status` reads.

// The static agents run after generation, in this order; locator-healer runs during playback.
export const STATIC_AGENTS = [
  'import-guardian',
  'pom-architect',
  'dedup-guardian',
  'assertion-architect',
] as const;

export type StaticAgent = (typeof STATIC_AGENTS)[number];
export type ReviewAgent = StaticAgent | 'locator-healer';

export const ALL_AGENTS: readonly ReviewAgent[] = [...STATIC_AGENTS, 'locator-healer'];

// queued        — owed, not started
// running       — the agent is executing
// completed     — the agent ran to the end; its decision is in `outcome`
// failed        — the agent could not run, or crashed; `reason` says why
// skipped       — deliberately not run (NOT RUN); `reason` says why
// not-triggered — locator-healer only: playback ran and no locator failed
export type ReviewStageStatus =
  'queued' | 'running' | 'completed' | 'failed' | 'skipped' | 'not-triggered';

export interface ReviewFinding {
  /** blocking: must be resolved. warning: should be. info: noted. (Older reviews: blocking|info.) */
  severity: 'blocking' | 'warning' | 'info';
  /** fixed: the agent changed the code. open: left for a person or pom-architect. */
  resolution: 'fixed' | 'open';
  /** The local rule that produced it, e.g. IG-003. Absent on findings of the former AI agents. */
  rule?: string;
  file?: string;
  line?: number;
  description: string;
}

/**
 * Tokens, cost and tool calls of one run of the former Claude-based agents, exactly as Claude Code
 * reported them. Kept only so historical review records stay readable; nothing writes it any more.
 */
export interface AgentUsage {
  model?: string;
  turns?: number;
  durationMs?: number;
  apiDurationMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  costUsd?: number;
  toolCalls?: Record<string, number>;
  filesRead?: Record<string, number>;
}

export interface ReviewStage {
  agent: ReviewAgent;
  status: ReviewStageStatus;
  reason?: string;
  /** Kept for manifests written by the former Claude Code hook. */
  nudges: number;
  startedAt?: string;
  finishedAt?: string;
  /**
   * Local agents: PASS | WARNING | BLOCKED; locator-healer: HEALED | NEEDS_MANUAL_REVIEW.
   * Historical AI runs: dedup-guardian PASS | BLOCKED, assertion-architect COMPLETE | INCOMPLETE.
   */
  outcome?: string;
  /** Short text of the result, so the summary survives without re-running anything. */
  summary?: string;
  findings?: ReviewFinding[];
  /**
   * local: one of the src/agents/ implementations, no model. deterministic: settled by the dedup
   * triage before the agents were local. claude: a Claude Code agent (historical records only).
   */
  engine?: 'local' | 'deterministic' | 'claude';
  /** Historical AI runs only. */
  model?: string;
  /** Runs started for this generation, including resumes after a crash. */
  attempts?: number;
  durationMs?: number;
  /** Historical AI runs only: tokens and cost as Claude Code reported them. Never rewritten. */
  usage?: AgentUsage;
  /** Hash of the case's code when the stage started, and when it finished (after its fixes). */
  inputHash?: string;
  outputHash?: string;
  /** Set when the result was carried over from an earlier review of byte-identical files. */
  cachedFrom?: string;
  /** Historical: what the dedup triage handed the former AI agent. */
  escalations?: DedupEscalation[];
  /** Repo-relative files this stage changed. */
  filesModified?: string[];
}

/** The CLI process that is running this review itself. */
export interface ReviewRunner {
  pid: number;
  startedAt: string;
}

export interface DedupRecheck {
  at: string;
  findingCount: number;
  blockingCount: number;
}

export interface ReviewManifest {
  version: 1;
  caseSlug: string;
  caseTitle: string;
  /** heal: written after an ordinary test run's playback produced heal events. */
  source: 'convert' | 'flow' | 'dedup' | 'heal';
  createdAt: string;
  updatedAt: string;
  status: 'active' | 'done' | 'halted';
  /** Set while a CLI process owns the review. */
  runner: ReviewRunner | null;
  /** Repo-relative, forward slashes. Null for a dedup-only review (no spec was generated). */
  specPath: string | null;
  modelPath: string;
  generatedFiles: { path: string; status: GeneratedFile['status'] }[];
  converterWarnings: string[];
  dedup: {
    status: 'not-run' | 'passed' | 'findings' | 'blocked';
    reportPath: string | null;
    findingCount: number;
    blockingCount: number;
    ranAt: string | null;
    /** Later dedup runs (dedup-guardian verifying its own fixes) — never re-queue. */
    rechecks: DedupRecheck[];
  };
  /** In run order. */
  stages: ReviewStage[];
  validationRequestedAt: string | null;
  /** The code this case actually runs (review-scope.ts); what the agents review. */
  scope?: ReviewScope;
  /**
   * The playback: the new spec run once in Chromium with the runtime locator healer on
   * (src/healer/pipeline.ts). The locator-healer stage reads its healing report.
   */
  heal?: {
    status: 'not-run' | HealCheckStatus;
    reason?: string;
    reportPath?: string | null;
    ranAt?: string | null;
    healed?: number;
    unresolved?: number;
    durationMs?: number;
    nudges?: number;
    /** Which broken locators the report holds (sorted `file#Class.property|original`). */
    signature?: string;
    /** The specs the report's broken locators came from (repo-relative). */
    specs?: string[];
    /** Whether the spec passed (exit code 0) in this playback. */
    passed?: boolean;
    /** A second playback, run because the locator healer wrote a repair into the POM. */
    confirmation?: { status: HealCheckStatus; passed: boolean; ranAt: string; durationMs: number };
  };
}

export interface QueueOutcome {
  queued: boolean;
  manifestPath: string;
  reason?: string;
}

const MAX_RECHECKS = 10;

export function autoReviewDisabled(): boolean {
  return reviewDisabledByEnv();
}

// Claimed from the moment the manifest exists, so that no other process takes the review up in the
// moment before this one starts on it.
export function currentRunner(): ReviewRunner {
  return { pid: process.pid, startedAt: new Date().toISOString() };
}

export async function readReviewManifest(
  caseSlug: string,
  dir = reviewsDir(),
): Promise<ReviewManifest | undefined> {
  const filePath = reviewManifestPath(caseSlug, dir);
  if (!(await exists(filePath))) return undefined;
  return readJson<ReviewManifest>(filePath);
}

// Written to a temporary file and renamed over the manifest, so the background worker, a pipeline
// command and the status command can never read half a file. On Windows a rename onto a file another
// process has open fails briefly with EPERM/EBUSY, so it is retried for a moment.
export async function saveReviewManifest(
  manifest: ReviewManifest,
  dir = reviewsDir(),
): Promise<string> {
  manifest.updatedAt = new Date().toISOString();
  const filePath = reviewManifestPath(manifest.caseSlug, dir);
  await ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8');
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs.rename(tmp, filePath);
      return filePath;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(code ?? '')) {
        await fs.rm(tmp, { force: true });
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
}

/** True when a manifest holds results of the former Claude-based agents (model, tokens, cost). */
/**
 * Whether a stage was run by a Claude agent, before the agents ran locally. Stages from before the
 * `engine` field existed carry none, and were Claude agents too (started by the old session hook,
 * which recorded no usage). The local agents always record `engine: 'local'`.
 */
export function ranOnClaude(
  stage: Pick<ReviewStage, 'engine' | 'usage' | 'status' | 'cachedFrom'>,
): boolean {
  if (stage.engine === 'claude' || stage.usage !== undefined) return true;
  return (
    stage.engine === undefined &&
    stage.cachedFrom === undefined &&
    ['completed', 'failed'].includes(stage.status)
  );
}

export function hasAiHistory(manifest: Pick<ReviewManifest, 'stages'>): boolean {
  return manifest.stages.some(ranOnClaude);
}

export function reviewHistoryDir(dir = reviewsDir()): string {
  return path.join(dir, 'history');
}

/**
 * Before a manifest that records AI runs is replaced by a new review, its file is copied, byte for
 * byte, to history/<slug>.<createdAt>.review.json. Historical usage and cost are never altered or
 * lost. Returns the archive path, or undefined when there was nothing to archive.
 */
export async function archiveAiHistory(
  caseSlug: string,
  dir = reviewsDir(),
): Promise<string | undefined> {
  const source = reviewManifestPath(caseSlug, dir);
  let raw: string;
  let manifest: ReviewManifest;
  try {
    raw = await fs.readFile(source, 'utf-8');
    manifest = JSON.parse(raw) as ReviewManifest;
  } catch {
    return undefined;
  }
  if (!Array.isArray(manifest.stages) || !hasAiHistory(manifest)) return undefined;
  const stamp = String(manifest.createdAt ?? 'unknown').replace(/[:.]/g, '-');
  const target = path.join(reviewHistoryDir(dir), `${caseSlug}.${stamp}.review.json`);
  if (await exists(target)) return target;
  await ensureDir(path.dirname(target));
  await fs.writeFile(target, raw, 'utf-8');
  return target;
}

export interface QueueGenerationParams {
  caseSlug: string;
  caseTitle: string;
  source: 'convert' | 'flow';
  modelPath: string;
  generatedFiles: GeneratedFile[];
  warnings: string[];
  dir?: string;
}

function stage(agent: ReviewAgent, status: ReviewStageStatus, reason?: string): ReviewStage {
  return { agent, status, nudges: 0, ...(reason ? { reason } : {}) };
}

/**
 * Queues the five agents for a freshly generated case. The static agents start once a dedup run has
 * filled in the report (recordDedupForReview); locator-healer runs during the playback.
 *
 * A re-convert that changed nothing keeps the existing manifest rather than resetting it — that is
 * what stops a finished review from being run again. A case never reviewed is queued even if
 * unchanged.
 */
export async function queueGenerationReview(params: QueueGenerationParams): Promise<QueueOutcome> {
  const dir = params.dir ?? reviewsDir();
  const manifestPath = reviewManifestPath(params.caseSlug, dir);
  if (autoReviewDisabled()) {
    return { queued: false, manifestPath, reason: 'QA_AUTO_REVIEW is off' };
  }

  const existing = await readReviewManifest(params.caseSlug, dir);
  const changed = params.generatedFiles.some((file) => file.status !== 'unchanged');
  if (existing && !changed) {
    return {
      queued: false,
      manifestPath,
      reason: 'no generated file changed, so the existing review was kept',
    };
  }

  const spec = specPath(params.caseSlug);
  const hasSpec =
    params.generatedFiles.some((file) => path.resolve(file.filePath) === path.resolve(spec)) ||
    (await exists(spec));
  const now = new Date().toISOString();
  const generatedFiles = params.generatedFiles.map((file) => ({
    path: toRepoRelativePosix(file.filePath),
    status: file.status,
  }));
  const scope = await computeReviewScope(
    hasSpec ? toRepoRelativePosix(spec) : null,
    generatedFiles,
  );
  const playback = hasSpec && healerEnabled();
  const manifest: ReviewManifest = {
    version: 1,
    caseSlug: params.caseSlug,
    caseTitle: params.caseTitle,
    source: params.source,
    createdAt: now,
    updatedAt: now,
    status: 'active',
    runner: currentRunner(),
    specPath: hasSpec ? toRepoRelativePosix(spec) : null,
    modelPath: toRepoRelativePosix(params.modelPath),
    generatedFiles,
    converterWarnings: params.warnings,
    dedup: {
      status: 'not-run',
      reportPath: null,
      findingCount: 0,
      blockingCount: 0,
      ranAt: null,
      rechecks: [],
    },
    stages: [
      stage('import-guardian', 'queued'),
      stage('pom-architect', 'queued'),
      stage('dedup-guardian', 'queued', 'starts once `npm run dedup` has run on this generation'),
      hasSpec
        ? stage('assertion-architect', 'queued')
        : stage('assertion-architect', 'skipped', 'no spec was generated for this case'),
      playback
        ? stage('locator-healer', 'queued', 'runs during the playback of the new spec')
        : stage(
            'locator-healer',
            'skipped',
            hasSpec ? 'QA_LOCATOR_HEALER=off: no playback with the healer' : 'no spec to play back',
          ),
    ],
    validationRequestedAt: null,
    scope,
    ...(playback ? { heal: { status: 'not-run' as const, nudges: 0 } } : {}),
  };
  if (existing) await archiveAiHistory(params.caseSlug, dir);
  await saveReviewManifest(manifest, dir);
  return { queued: true, manifestPath };
}

/**
 * Folds a dedup report into the case's review manifest.
 *
 * - Generation waiting on dedup: the static agents can start.
 * - Review already past that point: logged as a recheck only (dedup-guardian re-runs dedup after
 *   its own fixes, and that must not re-queue it).
 * - No manifest at all (standalone `npm run dedup` with findings): a dedup-only review is queued,
 *   holding only dedup-guardian, since nothing new was generated.
 */
export async function recordDedupForReview(
  report: DedupReport,
  reportPath: string,
  dir = reviewsDir(),
): Promise<QueueOutcome> {
  const manifestPath = reviewManifestPath(report.caseSlug, dir);
  if (autoReviewDisabled()) {
    return { queued: false, manifestPath, reason: 'QA_AUTO_REVIEW is off' };
  }

  const findingCount = report.findings.length;
  const blockingCount = report.findings.filter((f) => f.severity === 'blocking').length;
  const status: ReviewManifest['dedup']['status'] =
    blockingCount > 0 && !report.forced ? 'blocked' : findingCount > 0 ? 'findings' : 'passed';
  const now = new Date().toISOString();
  const existing = await readReviewManifest(report.caseSlug, dir);

  if (existing && existing.dedup.status !== 'not-run') {
    existing.dedup.rechecks = [
      ...existing.dedup.rechecks,
      { at: now, findingCount, blockingCount },
    ].slice(-MAX_RECHECKS);
    await saveReviewManifest(existing, dir);
    return { queued: false, manifestPath, reason: 'recorded as a re-check of an existing review' };
  }

  if (!existing && findingCount === 0) {
    return { queued: false, manifestPath, reason: 'no findings and no new generation to review' };
  }

  const standalone = 'standalone dedup run — no new generation (convert/flow queue this stage)';
  const manifest: ReviewManifest = existing ?? {
    version: 1,
    caseSlug: report.caseSlug,
    caseTitle: report.caseSlug,
    source: 'dedup',
    createdAt: now,
    updatedAt: now,
    status: 'active',
    runner: currentRunner(),
    specPath: null,
    modelPath: toRepoRelativePosix(report.modelPath),
    generatedFiles: [],
    converterWarnings: [],
    dedup: {
      status: 'not-run',
      reportPath: null,
      findingCount: 0,
      blockingCount: 0,
      ranAt: null,
      rechecks: [],
    },
    stages: [
      stage('import-guardian', 'skipped', standalone),
      stage('pom-architect', 'skipped', standalone),
      stage('dedup-guardian', 'queued'),
      stage('assertion-architect', 'skipped', standalone),
      stage('locator-healer', 'skipped', 'no playback in a standalone dedup run'),
    ],
    validationRequestedAt: null,
  };

  manifest.dedup = {
    status,
    reportPath: toRepoRelativePosix(reportPath),
    findingCount,
    blockingCount,
    ranAt: now,
    rechecks: [],
  };
  const guardian = manifest.stages.find((s) => s.agent === 'dedup-guardian');
  if (guardian && guardian.status === 'queued') delete guardian.reason;
  await saveReviewManifest(manifest, dir);
  return { queued: true, manifestPath };
}

/**
 * runDedup plus recordDedupForReview, including the blocking path: DeduplicationError is thrown
 * only after the report is on disk, so the manifest is updated from it before rethrowing. Shared by
 * the `dedup` and `flow` entry points so the two cannot drift apart.
 */
export async function runDedupWithReview(
  params: RunDedupParams,
  dir = reviewsDir(),
): Promise<RunDedupResult> {
  try {
    const result = await runDedup(params);
    await recordDedupForReview(result.report, result.reportPath, dir);
    return result;
  } catch (error) {
    if (error instanceof DeduplicationError) {
      await recordDedupForReview(
        await readJson<DedupReport>(error.reportPath),
        error.reportPath,
        dir,
      );
    }
    throw error;
  }
}

/** The review an ordinary test run's healing is recorded in: one per project, replaced each run. */
export const LOCATOR_HEALER_CASE = 'locator-healer';

export function caseSlugFromDedupReportPath(reportPath: string): string {
  return path.basename(reportPath).replace(/\.dedup-report\.json$/, '');
}
