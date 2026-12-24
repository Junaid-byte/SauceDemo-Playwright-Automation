import fs from 'node:fs/promises';
import path from 'node:path';
import { pidAlive } from '../core/review-state';

// Concurrency control for agent fixes. Two cases recorded back to back often share a screen
// component (dashboard.component.ts serves several), and two reviews — or a review and the locator
// healer writing a repair — must never edit one file at the same time.
//
//   - Per-file locks: .automation/locks/<file>.lock, created with O_EXCL ('wx') and holding the
//     owner's pid. A lock whose owner is dead, or that is older than STALE_MS, is taken over.
//   - The Playwright-run lock: .automation/locks/playwright-run.<pid>.lock, written by the
//     locator-healer reporter while a browser test run is in progress. Agents do not edit POM
//     files during a run; they wait for it, bounded, and otherwise record their fixes as deferred.
//
// Locks are always acquired in sorted order, so two processes can never deadlock on each other.

const STALE_MS = 30 * 60 * 1000;
const POLL_MS = 250;

interface LockOwner {
  pid: number;
  startedAt: string;
  purpose?: string;
}

export function locksDir(root: string): string {
  return path.join(root, '.automation', 'locks');
}

function lockFileFor(root: string, file: string): string {
  return path.join(locksDir(root), `${file.replace(/[\\/:]/g, '__')}.lock`);
}

async function readOwner(file: string): Promise<LockOwner | undefined> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf-8')) as LockOwner;
  } catch {
    return undefined;
  }
}

function live(owner: LockOwner | undefined): owner is LockOwner {
  if (!owner) return false;
  if (Date.now() - Date.parse(owner.startedAt) > STALE_MS) return false;
  return pidAlive(owner.pid);
}

async function tryLock(lockFile: string, purpose: string): Promise<LockOwner | undefined> {
  const owner: LockOwner = { pid: process.pid, startedAt: new Date().toISOString(), purpose };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await fs.writeFile(lockFile, JSON.stringify(owner), { flag: 'wx' });
      return undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const holder = await readOwner(lockFile);
      if (live(holder)) return holder;
      // Left by a process that died: whoever removes it first and recreates it wins.
      await fs.rm(lockFile, { force: true });
    }
  }
  return (await readOwner(lockFile)) ?? { pid: -1, startedAt: new Date().toISOString() };
}

export interface HeldLocks {
  release: () => Promise<void>;
}

/**
 * Locks `files` (repo-relative) for editing, waiting up to `waitMs` for other holders. Resolves to
 * the held locks, or to the first holder that did not let go in time.
 */
export async function acquireFileLocks(
  root: string,
  files: string[],
  { waitMs, purpose = 'review fix' }: { waitMs: number; purpose?: string },
): Promise<HeldLocks | { blockedBy: string; pid: number }> {
  await fs.mkdir(locksDir(root), { recursive: true });
  const held: string[] = [];
  const release = async () => {
    for (const lockFile of held.reverse()) {
      if ((await readOwner(lockFile))?.pid === process.pid) await fs.rm(lockFile, { force: true });
    }
  };
  const deadline = Date.now() + waitMs;
  for (const file of [...new Set(files)].sort()) {
    const lockFile = lockFileFor(root, file);
    for (;;) {
      const holder = await tryLock(lockFile, purpose);
      if (!holder) {
        held.push(lockFile);
        break;
      }
      if (Date.now() >= deadline) {
        await release();
        return { blockedBy: file, pid: holder.pid };
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }
  return { release };
}

/** The live holder of a file's lock, if any (another process's or this one's). */
export async function fileLockHolder(root: string, file: string): Promise<number | undefined> {
  const owner = await readOwner(lockFileFor(root, file));
  return live(owner) ? owner.pid : undefined;
}

// ---------------------------------------------------------------------------------------------
// The Playwright-run lock

function runLockFile(root: string, pid = process.pid): string {
  return path.join(locksDir(root), `playwright-run.${pid}.lock`);
}

export async function markPlaywrightRunStarted(root: string): Promise<void> {
  await fs.mkdir(locksDir(root), { recursive: true });
  const owner: LockOwner = {
    pid: process.pid,
    startedAt: new Date().toISOString(),
    purpose: 'playwright test run',
  };
  await fs.writeFile(runLockFile(root), JSON.stringify(owner), 'utf-8');
}

export async function markPlaywrightRunEnded(root: string): Promise<void> {
  await fs.rm(runLockFile(root), { force: true });
}

/** The pid of a Playwright run in progress (other than this process), if any. */
export async function activePlaywrightRun(root: string): Promise<number | undefined> {
  let names: string[];
  try {
    names = await fs.readdir(locksDir(root));
  } catch {
    return undefined;
  }
  for (const name of names) {
    if (!/^playwright-run\.\d+\.lock$/.test(name)) continue;
    const file = path.join(locksDir(root), name);
    const owner = await readOwner(file);
    if (owner?.pid === process.pid) continue;
    if (live(owner)) return owner.pid;
    await fs.rm(file, { force: true }).catch(() => undefined);
  }
  return undefined;
}

/** Waits, bounded, until no Playwright run is in progress. Resolves to a blocking pid, if any. */
export async function waitForPlaywrightRuns(
  root: string,
  waitMs: number,
): Promise<number | undefined> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const pid = await activePlaywrightRun(root);
    if (pid === undefined || Date.now() >= deadline) return pid;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 4));
  }
}
