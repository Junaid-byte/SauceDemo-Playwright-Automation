import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { syntaxErrors } from './ast-utils';
import { acquireFileLocks, waitForPlaywrightRuns } from './file-lock';
import { fixesOf, type LocalFinding } from './types';

// Applies one agent's fixes safely:
//
//   1. wait (bounded) for any Playwright run in progress, then lock every file the batch touches;
//   2. re-read each file and apply the fixes to its current text (a fix that no longer finds its
//      target is skipped, not forced);
//   3. refuse any edit that leaves the file unparseable;
//   4. keep the file's formatting: Prettier is applied only to files that were Prettier-clean;
//   5. write, then type-check the project; any error that was not there before the review started
//      restores every file of the batch, and its findings stay open with the reason.
//
// The type-check is the same incremental `tsc --noEmit` the healer uses (its own build-info file),
// run under this Node — a local process, no network.

export type ProjectTypecheck = (root: string) => Promise<string[]>;

/** Every type error in the project, as `file TSxxxx: message` (no line numbers, so edits that only
 * move code do not read as new errors). */
export function typecheckProject(root: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [
        path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'),
        '--noEmit',
        '--incremental',
        '--tsBuildInfoFile',
        '.automation/cache/review-tsc.tsbuildinfo',
        '-p',
        'tsconfig.json',
      ],
      { cwd: root, maxBuffer: 20 * 1024 * 1024, timeout: 300_000, windowsHide: true },
      (error, stdout) => {
        if (error && !stdout) return reject(error);
        const errors: string[] = [];
        for (const line of stdout.split(/\r?\n/)) {
          const m = /^(.+?)\(\d+,\d+\): error (TS\d+: .*)$/.exec(line.trim());
          if (m) errors.push(`${m[1]!.replace(/\\/g, '/')} ${m[2]}`);
        }
        resolve(errors);
      },
    );
  });
}

async function formatLike(original: string, updated: string, filePath: string): Promise<string> {
  try {
    const prettier = await import('prettier');
    const config = { ...((await prettier.resolveConfig(filePath)) ?? {}), filepath: filePath };
    if (!(await prettier.check(original, config))) return updated;
    return await prettier.format(updated, config);
  } catch {
    return updated;
  }
}

export interface FixSessionOptions {
  root: string;
  typecheck?: ProjectTypecheck;
  lockWaitMs: number;
}

export interface BatchResult {
  /** Fixes written and kept. */
  applied: LocalFinding[];
  /** Fixes not written, with why; their findings stay open. */
  skipped: { finding: LocalFinding; reason: string }[];
  filesModified: string[];
}

/** One review's fix sessions share a type-check baseline taken before the first write. */
export class FixSession {
  private baseline: Promise<Set<string>> | undefined;
  private readonly typecheck: ProjectTypecheck;

  constructor(private readonly options: FixSessionOptions) {
    this.typecheck = options.typecheck ?? typecheckProject;
  }

  private errorsBefore(): Promise<Set<string>> {
    this.baseline ??= this.typecheck(this.options.root).then((errors) => new Set(errors));
    return this.baseline;
  }

  async apply(findings: LocalFinding[]): Promise<BatchResult> {
    const fixable = findings.filter((f) => fixesOf(f).length > 0);
    const result: BatchResult = { applied: [], skipped: [], filesModified: [] };
    if (fixable.length === 0) return result;
    const { root, lockWaitMs } = this.options;
    const skipAll = (reason: string) => {
      result.skipped.push(...fixable.map((finding) => ({ finding, reason })));
      return result;
    };

    const runPid = await waitForPlaywrightRuns(root, lockWaitMs);
    if (runPid !== undefined) {
      return skipAll(`deferred: a Playwright run (pid ${runPid}) is in progress`);
    }
    const files = [...new Set(fixable.flatMap((f) => fixesOf(f).map((fix) => fix.file)))];
    const locks = await acquireFileLocks(root, files, { waitMs: lockWaitMs });
    if ('blockedBy' in locks) {
      return skipAll(
        `deferred: ${locks.blockedBy} is being edited by another process (pid ${locks.pid})`,
      );
    }
    try {
      let baseline: Set<string>;
      try {
        baseline = await this.errorsBefore();
      } catch (error) {
        return skipAll(`not applied: the type-check could not run (${String(error)})`);
      }

      const originals = new Map<string, string>();
      const failed = new Map<LocalFinding, string>();
      const touched = new Set<LocalFinding>();
      for (const file of files) {
        const absolute = path.join(root, file);
        const pairs = fixable.flatMap((finding) =>
          fixesOf(finding)
            .filter((fix) => fix.file === file)
            .map((fix) => ({ finding, fix })),
        );
        let original: string;
        try {
          original = await fs.readFile(absolute, 'utf-8');
        } catch {
          for (const { finding } of pairs)
            failed.set(finding, 'not applied: the file no longer exists');
          continue;
        }
        let text = original;
        for (const { finding, fix } of pairs) {
          if (failed.has(finding)) continue;
          let next: string | undefined;
          try {
            next = fix.apply(text);
          } catch (error) {
            failed.set(finding, `not applied: ${String(error)}`);
            continue;
          }
          if (next === undefined || next === text) {
            failed.set(finding, 'not applied: its target is no longer there');
            continue;
          }
          const broken = syntaxErrors(next);
          if (broken.length > 0) {
            failed.set(finding, `not applied: it would break syntax (${broken[0]})`);
            continue;
          }
          text = next;
          touched.add(finding);
        }
        if (text === original) continue;
        originals.set(file, original);
        await fs.writeFile(absolute, await formatLike(original, text, absolute), 'utf-8');
      }
      for (const [finding, reason] of failed) result.skipped.push({ finding, reason });
      const appliedHere = [...touched].filter((finding) => !failed.has(finding));
      if (originals.size === 0) return result;

      let introduced: string[];
      try {
        introduced = (await this.typecheck(root)).filter((e) => !baseline.has(e));
      } catch (error) {
        introduced = [`the type-check could not run (${String(error)})`];
      }
      if (introduced.length > 0) {
        for (const [file, original] of originals) {
          await fs.writeFile(path.join(root, file), original, 'utf-8');
        }
        result.skipped.push(
          ...appliedHere.map((finding) => ({
            finding,
            reason: `fix rolled back: it introduced a type error (${introduced[0]})`,
          })),
        );
        return result;
      }
      result.applied.push(...appliedHere);
      result.filesModified.push(...originals.keys());
      return result;
    } finally {
      await locks.release();
    }
  }
}
