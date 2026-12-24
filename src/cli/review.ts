import path from 'node:path';
import { parseReviewArgs } from '../core/args.js';
import { listFiles, readJson } from '../core/file-utils.js';
import { toSlug } from '../core/naming.js';
import { reviewsDir } from '../core/paths.js';
import { renderAgentsSummary } from '../agents/summary.js';
import {
  ranOnClaude,
  readReviewManifest,
  reviewHistoryDir,
  type ReviewManifest,
} from '../core/review-queue.js';
import { describeStage, retryReview, runAutomaticReview } from '../core/review-runner.js';
import { runnerAlive } from '../core/review-state.js';
import { drainReviewQueue, liveWorker } from '../core/review-worker.js';
import { runQueuedFlakyCheck } from '../flaky/after-recording.js';

//   npm run review -- --status [--case "<case>"]   what every review (or one) is doing / found
//   npm run review --status                        the same (npm passes it as npm_config_status)
//                                                  Read-only: runs no agent, writes no file.
//   npm run review -- --case "<case>"              re-run only what failed or never finished
//   npm run review -- --case "<case>" --wait       ...in this terminal, waiting for the result
//   (internal) --worker [--case <slug>]            the background worker a pipeline command starts
async function main(): Promise<void> {
  const options = parseReviewArgs();
  const dir = options.dir ?? reviewsDir();
  const slug = options.case ? toSlug(options.case) : undefined;

  if (options.worker) {
    const log = (line: string) => console.log(line);
    log(`\n=== ${new Date().toISOString()} review worker ${process.pid} started`);
    const reviewed = await drainReviewQueue({
      dir,
      log,
      caseSlug: slug,
      review: (caseSlug) => runAutomaticReview(caseSlug, { dir, log }),
    });
    // The flaky checks flow and convert left to this worker: after every review, because a check does
    // not start while a review of the same files is active. Nobody is waiting, so it can wait longer.
    for (const caseSlug of new Set(reviewed)) {
      await runQueuedFlakyCheck(caseSlug, { log, waitMs: 30 * 60 * 1000 });
    }
    log(
      `=== ${new Date().toISOString()} worker ${process.pid} done: ${reviewed.join(', ') || 'nothing to do'}`,
    );
    return;
  }

  if (options.status) {
    await printStatus(dir, slug);
    return;
  }

  if (options.wait && slug) {
    const manifest = await readReviewManifest(slug, dir);
    if (
      manifest &&
      manifest.runner &&
      manifest.runner.pid !== process.pid &&
      runnerAlive(manifest)
    ) {
      await waitFor(slug, dir);
      await printStatus(dir, slug);
      return;
    }
  }
  if (!(await retryReview(slug!, { dir, wait: options.wait }))) process.exitCode = 1;
}

// Strictly read-only: it reads the manifests and the worker lock, and nothing else. No agent runs,
// no file is written, no process is started, and nothing goes over the network.
async function printStatus(dir: string, slug?: string): Promise<void> {
  const worker = await liveWorker(dir);
  console.log(
    worker ? `Background review worker: running (pid ${worker})` : 'Background review worker: idle',
  );
  const manifests: ReviewManifest[] = [];
  for (const file of await listFiles(dir, '.review.json')) {
    try {
      const manifest = await readJson<ReviewManifest>(file);
      if (!slug || manifest.caseSlug === slug) manifests.push(manifest);
    } catch {
      // Mid-write; it will read on the next call.
    }
  }
  if (manifests.length === 0) {
    console.log(slug ? `No review exists for "${slug}".` : 'No reviews yet.');
    return;
  }
  manifests.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const manifest of manifests) {
    const orphaned = manifest.status === 'active' && !!manifest.runner && !runnerAlive(manifest);
    const owner =
      manifest.status === 'active'
        ? manifest.runner
          ? orphaned
            ? ' (its worker stopped; it resumes with the next pipeline command, or now with: ' +
              `npm run review -- --case "${manifest.caseSlug}")`
            : ` (pid ${manifest.runner.pid})`
          : ' (waiting for a worker)'
        : '';
    const state = { active: 'in progress', done: 'finished', halted: 'stopped: a stage failed' }[
      manifest.status
    ];
    console.log('');
    console.log(`${manifest.caseTitle} — ${state}${owner}`);
    console.log(`  .automation/reviews/${manifest.caseSlug}.review.json`);
    if (manifest.heal) {
      const heal = manifest.heal;
      const detail = heal.reason ? ` - ${heal.reason}` : '';
      const confirm = heal.confirmation
        ? ` (re-run after repairs: ${heal.confirmation.passed ? 'passed' : heal.confirmation.status})`
        : '';
      console.log(`  [playback] ${heal.status}${detail}${confirm}`);
    }
    if (slug) {
      console.log(indent(renderAgentsSummary(manifest, { ranThisRun: new Set() })));
      continue;
    }
    for (const stage of manifest.stages) {
      // Its process is gone, so not "Running"; the manifest still owes the stage.
      const line =
        orphaned && stage.status === 'running'
          ? `[${stage.agent}] Interrupted - its worker stopped mid-run; it runs again on resume`
          : describeStage(stage, { compact: true });
      console.log(`  ${indent(line)}`);
    }
  }
  const costs = historicalAiCost(manifests);
  console.log('');
  if (costs.stages > 0) {
    console.log(
      `Historical AI usage (recorded before the agents ran locally; unchanged): ${costs.stages} stage(s)` +
        (costs.known ? `, $${costs.usd.toFixed(3)} recorded cost` : '') +
        `. Archived copies of replaced records: ${toPosix(path.relative(process.cwd(), reviewHistoryDir(dir)))}/`,
    );
  }
  console.log('Execution mode: LOCAL · External AI/API calls by this command: NONE');
}

function historicalAiCost(manifests: ReviewManifest[]): {
  stages: number;
  usd: number;
  known: boolean;
} {
  let stages = 0;
  let usd = 0;
  let known = false;
  for (const manifest of manifests) {
    for (const stage of manifest.stages) {
      if (!ranOnClaude(stage)) continue;
      stages += 1;
      if (stage.usage?.costUsd !== undefined) {
        usd += stage.usage.costUsd;
        known = true;
      }
    }
  }
  return { stages, usd, known };
}

function indent(text: string): string {
  return text.replace(/\n/g, '\n  ');
}

function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

async function waitFor(slug: string, dir: string): Promise<void> {
  let last = '';
  for (;;) {
    const manifest = await readReviewManifest(slug, dir);
    if (!manifest) return;
    const now = manifest.stages.map((s) => `${s.agent}:${s.status}`).join(' ');
    if (now !== last) {
      console.log(`[${new Date().toLocaleTimeString()}] ${now}`);
      last = now;
    }
    if (manifest.status !== 'active' || !manifest.runner || !runnerAlive(manifest)) return;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
