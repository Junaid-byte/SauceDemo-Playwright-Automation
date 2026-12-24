import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DeduplicationError } from '../core/dedup';
import { automationRoot, reviewManifestPath, reviewsDir, toRepoRelative } from '../core/paths';
import { locatorHealerAgentAuto, reviewLockWaitMs, reviewMaxAttempts } from '../core/review-config';
import {
  currentRunner,
  readReviewManifest,
  runDedupWithReview,
  saveReviewManifest,
  STATIC_AGENTS,
  type ReviewManifest,
  type ReviewStage,
  type StaticAgent,
} from '../core/review-queue';
import { computeReviewScope, hashScope, type ReviewScope } from '../core/review-scope';
import { runnerAlive, stageOf } from '../core/review-state';
import { formatDuration, redactSecrets } from '../core/text-utils';
import {
  describeHealCheck,
  runHealCheck,
  type HealCheckParams,
  type HealCheckSummary,
} from '../healer/pipeline';
import { FixSession, type ProjectTypecheck } from './apply-fixes';
import { assertionArchitect } from './assertion-architect';
import { createAgentContext } from './context';
import { dedupGuardian } from './dedup-guardian';
import { importGuardian } from './import-guardian';
import { assessHealing, readHealReport, stageFromAssessment } from './locator-healer';
import { pomArchitect } from './pom-architect';
import { renderAgentsSummary } from './summary';
import { outcomeOf, storedFinding, type LocalAgent, type LocalFinding } from './types';

// Runs a case's review with the five local agents and records every result in its manifest.
//
//   1. claim the review (one process per case; the manifest's createdAt is the generation version);
//   2. dedup, when this generation has not been through it yet;
//   3. the static agents — import-guardian, pom-architect, dedup-guardian, assertion-architect —
//      analyze in parallel (read-only), then apply their safe fixes one agent at a time, in that
//      order, under file locks, each re-analyzing first if an earlier agent changed a file;
//      import-guardian then re-checks the imports of any file the others changed;
//   4. the playback: the spec once in Chromium with the runtime locator healer, after the fixes, so it
//      exercises the files as the agents left them; locator-healer reads its healing report. A repair
//      the healer wrote into the POM triggers one confirmation run;
//   5. save, and print the combined summary.
//
// No step calls a model, the Claude CLI or the network. The only child processes are this Node
// running the TypeScript compiler (type-checking a fix) and the Playwright CLI (the playback).

export const LOCAL_AGENTS: Record<StaticAgent, LocalAgent> = {
  'import-guardian': importGuardian,
  'pom-architect': pomArchitect,
  'dedup-guardian': dedupGuardian,
  'assertion-architect': assertionArchitect,
};

const IMPORT_RECHECK = new Set(['IG-001', 'IG-002', 'IG-003', 'IG-005']);

export interface LocalReviewOptions {
  dir?: string;
  root?: string;
  log?: (line: string) => void;
  /** Also re-run stages that failed, and a playback that could not run. */
  retry?: boolean;
  /** foreground (default): play back now. background: hand the playback to the worker. */
  playback?: 'foreground' | 'background';
  /** Injected by tests; production runs the spec with the healer (src/healer/pipeline.ts). */
  heal?: (params: HealCheckParams) => Promise<HealCheckSummary>;
  /** Injected by tests; production runs an incremental `tsc --noEmit`. */
  typecheck?: ProjectTypecheck;
  /** Starts the background worker for a playback (review-worker.ts). */
  startWorker?: (
    caseSlug: string,
    options: { dir: string },
  ) => Promise<{ pid: number; started: boolean }>;
  lockWaitMs?: number;
  /** Injected by tests. */
  agents?: Partial<Record<StaticAgent, LocalAgent>>;
  /** Print the combined summary (default true). */
  summary?: boolean;
}

export async function runLocalReview(
  caseSlug: string,
  options: LocalReviewOptions = {},
): Promise<boolean> {
  const { dir = reviewsDir(), root = automationRoot(), log = console.log, retry = false } = options;
  const initial = await readReviewManifest(caseSlug, dir);
  if (!initial) {
    log(`No review exists for "${caseSlug}".`);
    return true;
  }
  const manifestPath = toRepoRelative(reviewManifestPath(caseSlug, dir));
  if (initial.runner && initial.runner.pid !== process.pid && runnerAlive(initial)) {
    log(
      `\nAlready being reviewed by another process (pid ${initial.runner.pid}) -> ${manifestPath}`,
    );
    log('Follow it with: npm run review -- --status');
    return true;
  }

  // A stage still marked running belongs to a process that died mid-run: that run counts as an
  // attempt, so a stage that keeps taking its process down ends up failed, not retried forever.
  for (const stage of initial.stages) {
    if (retry && stage.status === 'failed') stage.attempts = 0;
    if (!retry && stage.status === 'running' && (stage.attempts ?? 0) >= reviewMaxAttempts()) {
      stage.status = 'failed';
      stage.reason = `the review process stopped during the agent's run, ${stage.attempts} time(s)`;
    }
  }

  const owedStatic = STATIC_AGENTS.filter((agent) => {
    const stage = stageOf(initial, agent);
    return (
      !!stage &&
      (['queued', 'running'].includes(stage.status) || (retry && stage.status === 'failed'))
    );
  });
  const healerStage = stageOf(initial, 'locator-healer');
  const playbackOwed =
    initial.heal?.status === 'not-run' ||
    (retry && initial.heal?.status === 'error') ||
    (!!healerStage && ['queued', 'running'].includes(healerStage.status)) ||
    (retry && healerStage?.status === 'failed');

  if (owedStatic.length === 0 && !playbackOwed) {
    // Settle a review left active (a stage just given up on, or claimed by a worker with nothing
    // left to do), so it never looks in progress.
    if (initial.status === 'active') {
      const fresh = await readReviewManifest(caseSlug, dir);
      if (fresh?.createdAt === initial.createdAt) {
        initial.status = initial.stages.some((s) => s.status === 'failed') ? 'halted' : 'done';
        initial.runner = null;
        await saveReviewManifest(initial, dir);
      }
    }
    log(`\nNothing new to review; last result -> ${manifestPath}`);
    if (options.summary !== false) log(renderAgentsSummary(initial, { ranThisRun: new Set() }));
    return !initial.stages.some((s) => s.status === 'failed');
  }

  const run = new ReviewRun(initial, dir, root, log);
  run.manifest.status = 'active';
  run.manifest.runner = currentRunner();
  if (retry && run.manifest.heal?.status === 'error') run.manifest.heal.status = 'not-run';
  await run.save();
  log(`\nAutomatic review (local agents) -> ${manifestPath}`);

  let playbackLine: string | undefined;
  try {
    if (run.manifest.dedup.status === 'not-run' && run.manifest.modelPath) await run.runDedup();
    if (owedStatic.length > 0) await run.runStaticAgents(owedStatic, options);
    if (playbackOwed) {
      if ((options.playback ?? 'foreground') === 'background' && options.startWorker) {
        playbackLine = await run.handPlaybackToWorker();
      } else {
        playbackLine = await run.runPlayback(options.heal ?? runHealCheck);
      }
    }
  } catch (error) {
    log(`\nAutomatic review stopped: ${messageOf(error)}`);
    return false;
  }
  const ok = await run.finish(options.summary !== false, playbackLine);
  if (run.needsWorker && options.startWorker) {
    try {
      const worker = await options.startWorker(caseSlug, { dir });
      log(
        worker.started
          ? `The playback runs in the background (worker pid ${worker.pid}); this command is done.`
          : `A background worker (pid ${worker.pid}) is already running and plays this case back next.`,
      );
      log('Follow it with: npm run review -- --status');
    } catch (error) {
      log(`The background worker could not start (${messageOf(error)}); playing back now.`);
      return runLocalReview(caseSlug, { ...options, playback: 'foreground' });
    }
  }
  return ok;
}

class ReviewRun {
  readonly ranThisRun = new Set<string>();
  private queuedForWorker = false;

  constructor(
    public manifest: ReviewManifest,
    private readonly dir: string,
    private readonly root: string,
    private readonly log: (line: string) => void,
  ) {}

  // The case can be recorded again while its review runs; the newer generation's manifest is never
  // overwritten with results that belong to the older one.
  async save(): Promise<void> {
    const onDisk = await readReviewManifest(this.manifest.caseSlug, this.dir);
    if (onDisk && onDisk.createdAt !== this.manifest.createdAt) {
      throw new Error(
        `"${this.manifest.caseSlug}" was generated again during this review, so its results were ` +
          'discarded. The newer run reviews the new files.',
      );
    }
    await saveReviewManifest(this.manifest, this.dir);
  }

  private update(agent: string, changes: Partial<ReviewStage>): ReviewStage | undefined {
    const stage = stageOf(this.manifest, agent);
    if (!stage) return undefined;
    Object.assign(stage, changes);
    for (const key of Object.keys(changes) as (keyof ReviewStage)[]) {
      if (changes[key] === undefined) delete stage[key];
    }
    return stage;
  }

  async runDedup(): Promise<void> {
    try {
      const { report } = await runDedupWithReview(
        { modelPath: path.resolve(this.root, this.manifest.modelPath) },
        this.dir,
      );
      this.log(`Dedup: ${report.findings.length} finding(s).`);
    } catch (error) {
      if (!(error instanceof DeduplicationError)) {
        this.update('dedup-guardian', {
          status: 'failed',
          reason: `\`npm run dedup\` could not run: ${messageOf(error)}`,
        });
        await this.save();
        return;
      }
      this.log(`Dedup: ${error.findings.length} blocking finding(s).`);
    }
    // recordDedupForReview updated the manifest on disk.
    const fresh = await readReviewManifest(this.manifest.caseSlug, this.dir);
    if (fresh && fresh.createdAt === this.manifest.createdAt) this.manifest = fresh;
  }

  async runStaticAgents(owed: StaticAgent[], options: LocalReviewOptions): Promise<void> {
    const agents = { ...LOCAL_AGENTS, ...options.agents };
    const runnable = owed.filter(
      (agent) => stageOf(this.manifest, agent)?.status !== 'failed' || options.retry,
    );
    const started = new Map<StaticAgent, number>();
    for (const agent of runnable) {
      started.set(agent, Date.now());
      const stage = stageOf(this.manifest, agent)!;
      this.update(agent, {
        status: 'running',
        startedAt: new Date().toISOString(),
        attempts: (stage.attempts ?? 0) + 1,
        engine: 'local',
        reason: undefined,
        finishedAt: undefined,
        outcome: undefined,
        findings: undefined,
        summary: undefined,
        filesModified: undefined,
      });
      this.ranThisRun.add(agent);
    }
    await this.save();

    const scope = await computeReviewScope(
      this.manifest.specPath,
      this.manifest.generatedFiles,
      this.root,
    );
    this.manifest.scope = scope;
    const inputHash = await reviewHash(this.manifest, scope, this.root);
    const elapsed = new Map<StaticAgent, number>();
    const timed = async <T>(agent: StaticAgent, work: () => Promise<T>): Promise<T> => {
      const t0 = Date.now();
      try {
        return await work();
      } finally {
        elapsed.set(agent, (elapsed.get(agent) ?? 0) + Date.now() - t0);
      }
    };

    // Phase 1: every agent analyzes the same snapshot, in parallel. Read-only.
    let ctx = await createAgentContext({
      root: this.root,
      dir: this.dir,
      manifest: this.manifest,
      scope,
    });
    const snapshot = ctx;
    const analyses = await Promise.allSettled(
      runnable.map((agent) => timed(agent, () => agents[agent].analyze(snapshot))),
    );

    // Phase 2: fixes, one agent at a time, in pipeline order.
    const session = new FixSession({
      root: this.root,
      typecheck: options.typecheck,
      lockWaitMs: options.lockWaitMs ?? reviewLockWaitMs(),
    });
    const results = new Map<StaticAgent, { findings: LocalFinding[]; modified: Set<string> }>();
    const changedBy = new Map<string, StaticAgent>();
    for (const [i, agent] of runnable.entries()) {
      const analysis = analyses[i]!;
      if (analysis.status === 'rejected') {
        this.update(agent, {
          status: 'failed',
          reason: `the agent crashed: ${messageOf(analysis.reason)}`,
          finishedAt: new Date().toISOString(),
          durationMs: elapsed.get(agent),
        });
        continue;
      }
      let findings = analysis.value;
      const modified = new Set<string>();
      await timed(agent, async () => {
        if (changedBy.size > 0 && findings.some((f) => f.fix)) {
          // An earlier agent changed files: analyze again on what is on disk now.
          ctx = await createAgentContext({
            root: this.root,
            dir: this.dir,
            manifest: this.manifest,
          });
          findings = await agents[agent].analyze(ctx);
        }
        const batch = await session.apply(findings);
        settle(findings, batch);
        for (const file of batch.filesModified) {
          modified.add(file);
          changedBy.set(file, agent);
        }
      });
      results.set(agent, { findings, modified });
    }

    // import-guardian re-checks the imports of files the later agents changed.
    const guardian = results.get('import-guardian');
    const changedByOthers = [...changedBy]
      .filter(([, by]) => by !== 'import-guardian')
      .map(([f]) => f);
    if (guardian && changedByOthers.length > 0) {
      await timed('import-guardian', async () => {
        ctx = await createAgentContext({ root: this.root, dir: this.dir, manifest: this.manifest });
        const recheck = await agents['import-guardian'].analyze(ctx, {
          rules: IMPORT_RECHECK,
          files: new Set(changedByOthers),
        });
        const batch = await session.apply(recheck);
        settle(recheck, batch);
        for (const finding of recheck) {
          finding.description = `After the other agents' edits: ${finding.description}`;
        }
        guardian.findings.push(...recheck);
        for (const file of batch.filesModified) guardian.modified.add(file);
      });
    }

    // dedup-guardian's own fixes are re-verified by dedup itself (recorded as a recheck).
    if ((results.get('dedup-guardian')?.modified.size ?? 0) > 0 && this.manifest.modelPath) {
      try {
        await runDedupWithReview(
          { modelPath: path.resolve(this.root, this.manifest.modelPath) },
          this.dir,
        );
      } catch {
        // Blocking findings are recorded as a recheck before DeduplicationError is thrown.
      }
      const fresh = await readReviewManifest(this.manifest.caseSlug, this.dir);
      if (fresh && fresh.createdAt === this.manifest.createdAt) this.manifest.dedup = fresh.dedup;
    }

    const outputScope = await computeReviewScope(
      this.manifest.specPath,
      this.manifest.generatedFiles,
      this.root,
    );
    const outputHash = await reviewHash(this.manifest, outputScope, this.root);
    this.manifest.scope = outputScope;
    for (const [agent, { findings, modified }] of results) {
      const stored = findings.map((f) => ({
        ...storedFinding(f),
        description: redactSecrets(f.description),
      }));
      const outcome = outcomeOf(stored);
      const stage = this.update(agent, {
        status: 'completed',
        engine: 'local',
        outcome,
        findings: stored,
        finishedAt: new Date().toISOString(),
        durationMs: elapsed.get(agent),
        inputHash,
        outputHash,
        filesModified: modified.size > 0 ? [...modified] : undefined,
      });
      if (stage) stage.summary = stageSummary(stage);
    }
    for (const agent of runnable) {
      if (!started.has(agent)) continue;
      const stage = stageOf(this.manifest, agent)!;
      this.log(
        `[${agent}] ${stage.status === 'completed' ? `Completed (${stage.outcome})` : 'FAILED'} in ${formatDuration(stage.durationMs ?? 0)}`,
      );
    }
    await this.save();
  }

  async handPlaybackToWorker(): Promise<string> {
    if (
      stageOf(this.manifest, 'locator-healer')?.status === 'skipped' &&
      this.manifest.heal?.status !== 'not-run'
    ) {
      return 'not run — nothing to play back';
    }
    if (stageOf(this.manifest, 'locator-healer')?.status !== 'skipped')
      this.update('locator-healer', {
        status: 'queued',
        reason: 'the playback runs in the background worker (QA_REVIEW_MODE=background)',
      });
    this.queuedForWorker = true;
    await this.save();
    return 'queued for the background worker; follow it with: npm run review -- --status';
  }

  /** Called after finish() has released the manifest, so the worker can claim it. */
  get needsWorker(): boolean {
    return this.queuedForWorker;
  }

  async runPlayback(heal: NonNullable<LocalReviewOptions['heal']>): Promise<string> {
    const specPath = this.manifest.specPath;
    const assess = locatorHealerAgentAuto();
    if (!specPath) {
      this.update('locator-healer', { status: 'skipped', reason: 'no spec to play back' });
      await this.save();
      return 'not run — no spec was generated';
    }
    const startedAt = Date.now();
    if (assess) {
      this.update('locator-healer', {
        status: 'running',
        startedAt: new Date(startedAt).toISOString(),
        engine: 'local',
        reason: undefined,
      });
      this.ranThisRun.add('locator-healer');
    }
    if (this.manifest.heal?.status === 'not-run' || !this.manifest.heal) {
      await this.save();
      this.log(`\n[playback] Running ${specPath} once in Chromium with the locator healer...`);
      const summary = await this.safeHeal(heal, {
        specPath,
        caseSlug: this.manifest.caseSlug,
        log: (l) => this.log(l),
      });
      this.manifest.heal = {
        status: summary.status,
        reason: summary.reason,
        reportPath: summary.reportPath,
        ranAt: new Date().toISOString(),
        healed: summary.healed,
        unresolved: summary.unresolved,
        durationMs: summary.durationMs,
        signature: summary.signature,
        specs: summary.specs,
        passed: summary.passed,
      };
      this.log(describeHealCheck(summary));
    }
    const heal0 = this.manifest.heal!;

    if (heal0.status === 'skipped' || heal0.status === 'error') {
      this.update('locator-healer', {
        engine: 'local',
        status: heal0.status === 'error' ? 'failed' : 'skipped',
        reason:
          heal0.status === 'error'
            ? `the playback could not run: ${heal0.reason ?? 'unknown error'}`
            : (heal0.reason ?? 'the playback was skipped'),
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
      });
      await this.save();
      return heal0.status === 'error'
        ? `could not run — ${heal0.reason}`
        : `not run — ${heal0.reason}`;
    }

    let persisted = 0;
    if (assess) {
      const report = heal0.reportPath
        ? await readHealReport(heal0.reportPath, this.root)
        : undefined;
      const assessment = assessHealing(report?.events ?? [], this.root);
      persisted = assessment.persisted;
      const stage = this.update('locator-healer', stageFromAssessment(assessment, startedAt));
      if (stage) stage.summary = stageSummary(stage);
    } else {
      this.update('locator-healer', { status: 'skipped', reason: 'QA_LOCATOR_HEALER_AGENT=off' });
    }

    let line = playbackText(heal0, specPath);
    if (persisted > 0) {
      // The healer changed POM files: play back once more, without healing, for the final status.
      this.log(
        `\n[playback] ${persisted} locator repair(s) were written to the POM; confirming with a second run...`,
      );
      const confirmation = await this.safeHeal(heal, {
        specPath,
        caseSlug: this.manifest.caseSlug,
        log: (l) => this.log(l),
        env: { QA_LOCATOR_HEALER: 'report' },
      });
      heal0.confirmation = {
        status: confirmation.status,
        passed: !!confirmation.passed,
        ranAt: new Date().toISOString(),
        durationMs: confirmation.durationMs,
      };
      line += `; re-run after ${persisted} POM repair(s): ${confirmation.passed ? 'passed' : `failed (${confirmation.status})`}`;
    }
    await this.save();
    return line;
  }

  private async safeHeal(
    heal: NonNullable<LocalReviewOptions['heal']>,
    params: HealCheckParams,
  ): Promise<HealCheckSummary> {
    try {
      return await heal(params);
    } catch (error) {
      return {
        status: 'error',
        reason: messageOf(error),
        reportPath: null,
        healed: 0,
        unresolved: 0,
        durationMs: 0,
      };
    }
  }

  async finish(print: boolean, playback: string | undefined): Promise<boolean> {
    const failed = this.manifest.stages.filter((s) => s.status === 'failed');
    const stillOwed = this.manifest.stages.some(
      (s) => s.status === 'queued' || s.status === 'running',
    );
    this.manifest.status = failed.length > 0 ? 'halted' : stillOwed ? 'active' : 'done';
    this.manifest.runner = null;
    await this.save();
    if (print)
      this.log(renderAgentsSummary(this.manifest, { ranThisRun: this.ranThisRun, playback }));
    if (failed.length > 0) {
      this.log(
        `Retry only what did not finish: npm run review -- --case "${this.manifest.caseSlug}"`,
      );
    }
    return failed.length === 0;
  }
}

/** Marks applied fixes fixed, and notes on each unapplied one why. */
function settle(
  findings: LocalFinding[],
  batch: { applied: LocalFinding[]; skipped: { finding: LocalFinding; reason: string }[] },
): void {
  for (const finding of batch.applied) {
    if (finding.annotationOnly) finding.description += ' (marker added)';
    else finding.resolution = 'fixed';
  }
  for (const { finding, reason } of batch.skipped) {
    finding.description += ` [Fix ${reason}.]`;
  }
  void findings;
}

function stageSummary(stage: ReviewStage): string {
  const findings = stage.findings ?? [];
  const fixed = findings.filter((f) => f.resolution === 'fixed').length;
  const blocking = findings.filter(
    (f) => f.severity === 'blocking' && f.resolution === 'open',
  ).length;
  return `${stage.agent}: ${stage.outcome ?? stage.status} — ${findings.length} finding(s), ${fixed} fixed, ${blocking} blocking (local, no model call).`;
}

function playbackText(heal: NonNullable<ReviewManifest['heal']>, specPath: string): string {
  const took = heal.durationMs !== undefined ? `, ${formatDuration(heal.durationMs)}` : '';
  switch (heal.status) {
    case 'clean':
      return `passed (${specPath}, chromium${took})`;
    case 'healed':
      return `${heal.passed === false ? 'failed' : 'passed'} after healing ${heal.healed} locator(s) (${specPath}${took})`;
    case 'unresolved':
      return `failed — ${heal.unresolved} locator(s) need manual review (${specPath}${took})`;
    case 'not-locator':
      return `failed — not a locator problem: ${heal.reason ?? 'see the test output'} (${specPath})`;
    case 'test-failed':
      return `failed — ${heal.reason ?? 'see the test output'} (${specPath})`;
    default:
      return `${heal.status}${heal.reason ? ` — ${heal.reason}` : ''}`;
  }
}

/** The case's code (scope) plus every file its generation wrote: the review's input version. */
async function reviewHash(
  manifest: ReviewManifest,
  scope: ReviewScope,
  root: string,
): Promise<string> {
  const digest = createHash('sha256').update(await hashScope(scope, root));
  for (const file of [...manifest.generatedFiles].sort((a, b) => a.path.localeCompare(b.path))) {
    const text = await fs.readFile(path.join(root, file.path), 'utf-8').catch(() => '<missing>');
    digest.update(`\u0000${file.path}\u0000${text.replace(/\r\n/g, '\n')}`);
  }
  return digest.digest('hex');
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
