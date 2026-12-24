import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { closeSync, openSync, statSync, truncateSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runnerAlive } from './review-state';
import { ensureDir, listFiles, readJson } from './file-utils';
import { automationRoot, resolveFromRepoRoot, reviewsDir } from './paths';
import { readReviewManifest, saveReviewManifest, type ReviewManifest } from './review-queue';

// The background half of the automatic review. A pipeline command queues its case and starts this
// worker detached, then returns; the worker runs the agents and records every result in the case's
// manifest, which `npm run review -- --status` reads.
//
// One worker at a time, for the whole project, enforced by a lock file created with O_EXCL. That is
// deliberate, not a limit to lift: two cases recorded back to back usually share a screen component
// (dashboard.component.ts serves four cases), and two agents editing one file at once would corrupt
// it. A second recording therefore waits in the queue; it is never started twice.
//
// Nothing is lost if the worker dies (closed terminal, reboot, kill): the manifest still says which
// stages are owed, and the next worker — started by the next pipeline command or by
// `npm run review` — finds every active review whose owner is gone and resumes it. A stage that was
// mid-run counts as an attempt; one that keeps dying is marked failed (src/agents/run-local-review.ts).

const LOCK_FILE = '.worker.lock';
const LOG_FILE = 'worker.log';
const LOG_LIMIT_BYTES = 1024 * 1024;
const MAX_LOCK_AGE_MS = 3 * 60 * 60 * 1000;

interface LockOwner {
  pid: number;
  startedAt: string;
}

function lockPath(dir: string): string {
  return path.join(dir, LOCK_FILE);
}

function alive(owner: LockOwner | undefined): owner is LockOwner {
  if (!owner || Date.now() - Date.parse(owner.startedAt) > MAX_LOCK_AGE_MS) return false;
  try {
    process.kill(owner.pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function readLock(dir: string): Promise<LockOwner | undefined> {
  try {
    return await readJson<LockOwner>(lockPath(dir));
  } catch {
    return undefined;
  }
}

/** The live worker's pid, if one is running. */
export async function liveWorker(dir = reviewsDir()): Promise<number | undefined> {
  const owner = await readLock(dir);
  return alive(owner) ? owner.pid : undefined;
}

/** Takes the project-wide worker lock, or returns undefined when a live worker holds it. */
export async function acquireWorkerLock(
  dir = reviewsDir(),
): Promise<{ release: () => Promise<void>; refresh: () => Promise<void> } | undefined> {
  await ensureDir(dir);
  const file = lockPath(dir);
  const write = async (flag: 'wx' | 'w') => {
    const owner: LockOwner = { pid: process.pid, startedAt: new Date().toISOString() };
    await fs.writeFile(file, JSON.stringify(owner), { flag });
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await write('wx');
      return {
        release: async () => {
          if ((await readLock(dir))?.pid === process.pid) await fs.rm(file, { force: true });
        },
        // Long queues outlive MAX_LOCK_AGE_MS; refreshing between jobs keeps the lock honest.
        refresh: () => write('w'),
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (alive(await readLock(dir))) return undefined;
      // Left by a worker that died. Whoever removes it first and recreates it wins; the loser sees
      // EEXIST again on its second attempt and backs off.
      await fs.rm(file, { force: true });
    }
  }
  return undefined;
}

/** Owed work a worker may take: active, worker-driven, and its owner (if any) is this process or gone. */
function claimable(manifest: ReviewManifest): boolean {
  if (manifest.version !== 1 || manifest.status !== 'active' || !manifest.runner) return false;
  if (manifest.runner.pid !== process.pid && runnerAlive(manifest)) return false;
  return (
    manifest.heal?.status === 'not-run' ||
    manifest.stages.some((s) => s.status === 'queued' || s.status === 'running')
  );
}

async function claimableCases(dir: string, preferred?: string): Promise<string[]> {
  const manifests: ReviewManifest[] = [];
  for (const file of await listFiles(dir, '.review.json')) {
    try {
      manifests.push(await readJson<ReviewManifest>(file));
    } catch {
      // Being replaced right now, or not a manifest; the next scan sees it.
    }
  }
  return manifests
    .filter(claimable)
    .sort((a, b) =>
      a.caseSlug === preferred
        ? -1
        : b.caseSlug === preferred
          ? 1
          : a.createdAt.localeCompare(b.createdAt),
    )
    .map((m) => m.caseSlug);
}

export interface WorkerOptions {
  dir?: string;
  log?: (line: string) => void;
  /** Reviews one case to completion; review-runner.ts's runAutomaticReview (the local agents) in production. */
  review: (caseSlug: string) => Promise<boolean>;
  /** The case this worker was started for, taken first. */
  caseSlug?: string;
}

/**
 * Takes the lock and reviews every claimable case, oldest first, until none is left. Returns the
 * cases it reviewed; an empty list when another worker holds the lock (that one will get to them).
 */
export async function drainReviewQueue(options: WorkerOptions): Promise<string[]> {
  const { dir = reviewsDir(), log = console.log, review, caseSlug } = options;
  const reviewed: string[] = [];
  for (let round = 0; round < 2; round += 1) {
    const lock = await acquireWorkerLock(dir);
    if (!lock) {
      log(`Another review worker (pid ${await liveWorker(dir)}) is running; it takes this queue.`);
      return reviewed;
    }
    try {
      // Each generation is reviewed at most once per worker, so a case that cannot progress can
      // never spin this loop.
      const seen = new Set<string>();
      for (;;) {
        const next = await nextJob(dir, caseSlug, seen);
        if (!next) break;
        seen.add(next.key);
        await claim(next.caseSlug, dir);
        log(`\n=== ${new Date().toISOString()} reviewing ${next.caseSlug}`);
        await review(next.caseSlug);
        reviewed.push(next.caseSlug);
        await lock.refresh();
      }
    } finally {
      await lock.release();
    }
    // A pipeline command may have queued a case after the last scan but before the release, and
    // seen the lock still held. One more look closes that gap.
    if ((await claimableCases(dir)).length === 0) break;
  }
  return reviewed;
}

async function nextJob(
  dir: string,
  preferred: string | undefined,
  seen: Set<string>,
): Promise<{ caseSlug: string; key: string } | undefined> {
  for (const slug of await claimableCases(dir, preferred)) {
    const manifest = await readReviewManifest(slug, dir);
    if (!manifest) continue;
    const key = `${slug}@${manifest.createdAt}`;
    if (!seen.has(key)) return { caseSlug: slug, key };
  }
  return undefined;
}

async function claim(caseSlug: string, dir: string): Promise<void> {
  const manifest = await readReviewManifest(caseSlug, dir);
  if (!manifest) return;
  manifest.runner = { pid: process.pid, startedAt: new Date().toISOString() };
  await saveReviewManifest(manifest, dir);
}

/**
 * Hands a queued case to the background worker, starting one when none is running, and records that
 * worker as the review's owner so no second process takes it.
 */
export async function startBackgroundReview(
  caseSlug: string,
  { dir = reviewsDir() }: { dir?: string } = {},
): Promise<{ pid: number; started: boolean }> {
  const running = await liveWorker(dir);
  const pid = running ?? spawnWorker(caseSlug, dir);
  const manifest = await readReviewManifest(caseSlug, dir);
  if (manifest && manifest.runner?.pid !== pid) {
    manifest.runner = { pid, startedAt: new Date().toISOString() };
    await saveReviewManifest(manifest, dir);
  }
  return { pid, started: running === undefined };
}

// Detached with no console and no inherited pipes, so closing the terminal (or the command's own
// exit) does not take it down; output goes to worker.log. It runs under the same Node with the tsx
// loader, the way `npm run` would, but without the npm/npx wrappers (each costs seconds on Windows,
// and needs a shell, which `detached` on Windows would show as a window).
function spawnWorker(caseSlug: string, dir: string): number {
  const logFile = path.join(dir, LOG_FILE);
  try {
    if (statSync(logFile).size > LOG_LIMIT_BYTES) truncateSync(logFile, 0);
  } catch {
    // No log yet.
  }
  const out = openSync(logFile, 'a');
  try {
    const tsx = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
    const child = spawn(
      process.execPath,
      [
        '--import',
        tsx,
        resolveFromRepoRoot('src', 'cli', 'review.ts'),
        '--worker',
        '--case',
        caseSlug,
        ...(path.resolve(dir) === path.resolve(reviewsDir()) ? [] : ['--dir', dir]),
      ],
      {
        cwd: automationRoot(),
        detached: true,
        stdio: ['ignore', out, out],
        windowsHide: true,
        env: { ...process.env, QA_REVIEW_WORKER: String(process.pid) },
      },
    );
    // A launch failure surfaces as an 'error' event, which would otherwise crash this process.
    child.on('error', () => undefined);
    child.unref();
    if (child.pid === undefined) throw new Error('the review worker could not be started');
    return child.pid;
  } finally {
    closeSync(out);
  }
}
