import fs from 'node:fs/promises';
import path from 'node:path';
import type { AttemptRecord, HistoryRecord, RunRecord } from './types';

// The flaky layer's state, under .automation/flaky/ (gitignored with the rest of .automation/):
//
//   history.jsonl          one line per run and per attempt, appended by the passive tracker
//   runs/<id>/<phase>.*    each `npm run flaky` phase: Playwright output (traces, error-context.md),
//                          its test list, and the attempts it produced
//   reports/<id>.{json,md} + latest.{json,md}   classification reports and work orders
//   fixes.jsonl            one line per `npm run flaky -- --verify` result
//
// The tracker only ever appends. Trimming rewrites the file, so only the runner does it, while it
// holds the Playwright-run lock (runner.ts): two writers can then never interleave a rewrite.

/** QA_FLAKY_DIR lets the runner point a child run at the right folder; otherwise <root>/.automation/flaky. */
export function flakyDir(root: string, env: NodeJS.ProcessEnv = process.env): string {
  const override = env.QA_FLAKY_DIR?.trim();
  return override ? path.resolve(override) : path.join(root, '.automation', 'flaky');
}

export function historyFile(dir: string): string {
  return path.join(dir, 'history.jsonl');
}

export function reportsDir(dir: string): string {
  return path.join(dir, 'reports');
}

export function runsDir(dir: string): string {
  return path.join(dir, 'runs');
}

export function fixesFile(dir: string): string {
  return path.join(dir, 'fixes.jsonl');
}

export async function appendRecords(dir: string, records: HistoryRecord[]): Promise<void> {
  if (records.length === 0) return;
  await fs.mkdir(dir, { recursive: true });
  await fs.appendFile(
    historyFile(dir),
    `${records.map((record) => JSON.stringify(record)).join('\n')}\n`,
    'utf-8',
  );
}

export interface History {
  runs: RunRecord[];
  attempts: AttemptRecord[];
}

export function parseHistory(text: string): History {
  const runs: RunRecord[] = [];
  const attempts: AttemptRecord[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line) as HistoryRecord;
      if (record?.kind === 'run') runs.push(record);
      else if (record?.kind === 'attempt' && typeof record.key === 'string') attempts.push(record);
    } catch {
      // A torn or hand-edited line is skipped; one bad line never hides the rest.
    }
  }
  return { runs, attempts };
}

export async function readHistory(dir: string): Promise<History> {
  try {
    return parseHistory(await fs.readFile(historyFile(dir), 'utf-8'));
  } catch {
    return { runs: [], attempts: [] };
  }
}

function recordTime(record: HistoryRecord): number {
  return Date.parse(record.kind === 'run' ? record.startedAt : record.startTime);
}

/**
 * Drops records older than `maxAgeDays`, then the oldest ones until the file is under `maxBytes`.
 * Atomic (temp file + rename). Returns the number of records removed. Runner only (see header).
 */
export async function trimHistory(
  dir: string,
  { maxAgeDays = 30, maxBytes = 5 * 1024 * 1024, now = Date.now() } = {},
): Promise<number> {
  const file = historyFile(dir);
  let text: string;
  try {
    text = await fs.readFile(file, 'utf-8');
  } catch {
    return 0;
  }
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  const cutoff = now - maxAgeDays * 24 * 60 * 60 * 1000;
  let kept = lines.filter((line) => {
    try {
      const time = recordTime(JSON.parse(line) as HistoryRecord);
      return Number.isNaN(time) || time >= cutoff;
    } catch {
      return false;
    }
  });
  let size = kept.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);
  let drop = 0;
  while (size > maxBytes && drop < kept.length) {
    size -= Buffer.byteLength(kept[drop]!) + 1;
    drop += 1;
  }
  kept = kept.slice(drop);
  const removed = lines.length - kept.length;
  if (removed === 0) return 0;
  const temp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temp, kept.length ? `${kept.join('\n')}\n` : '', 'utf-8');
  await fs.rename(temp, file);
  return removed;
}

/** Runs from other processes whose time span overlaps [start, end]: they may have shared state. */
export function overlappingRuns(
  runs: RunRecord[],
  window: { start: number; end: number; ownRunId: string },
): RunRecord[] {
  return runs.filter((run) => {
    if (run.runId.startsWith(window.ownRunId)) return false;
    const start = Date.parse(run.startedAt);
    const end = Date.parse(run.endedAt);
    return start < window.end && end > window.start;
  });
}

/** Attempts grouped by test key, each group in execution order. */
export function groupByTest(attempts: AttemptRecord[]): Map<string, AttemptRecord[]> {
  const groups = new Map<string, AttemptRecord[]>();
  for (const attempt of attempts) {
    const group = groups.get(attempt.key) ?? [];
    group.push(attempt);
    groups.set(attempt.key, group);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  }
  return groups;
}

/** A sortable id for a run: `flaky-2026-12-10T10-00-00-000Z`. */
export function makeFlakyRunId(now = new Date()): string {
  return `flaky-${now.toISOString().replace(/[:.]/g, '-')}`;
}
