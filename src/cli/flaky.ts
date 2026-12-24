import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { toSlug } from '../core/naming.js';
import { automationRoot, reviewsDir } from '../core/paths.js';
import { readReviewManifest } from '../core/review-queue.js';
import { flakyDir, reportsDir } from '../flaky/history.js';
import { printReport } from '../flaky/report.js';
import { FlakyBlockedError, analyzeHistory, detect, preflight, verify } from '../flaky/runner.js';

//   npm run flaky                                   classify the recorded history (no test runs)
//   npm run flaky -- --spec <path> | --case "<case>" detect: controlled repeats of one spec
//        [--test "<Describe › title>"]... [--repeat 10] [--parallel] [--workers 3]
//        [--project chromium] [--allow-mutating]
//   npm run flaky -- --verify --spec <path> [--note "what was fixed"]
//                                                   verify a fix: tsc, regression set, repeats
//   npm run flaky -- --preflight <file>...          read-only: may these files be edited now?
//   npm run flaky -- --report                       print the latest flaky report
//
// flow and convert start the --case detection themselves after generating a test (once per recording,
// src/flaky/after-recording.ts; QA_FLAKY_AUTO=off turns that off).
//
// Local and deterministic: Playwright and tsc only, no AI calls. Code fixes for what the report hands
// to `flaky-healer` are made by that Claude Code agent, and only when a person asks for it.

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: {
      spec: { type: 'string' },
      case: { type: 'string' },
      test: { type: 'string', multiple: true },
      project: { type: 'string' },
      repeat: { type: 'string' },
      parallel: { type: 'boolean', default: false },
      workers: { type: 'string' },
      'allow-mutating': { type: 'boolean', default: false },
      verify: { type: 'boolean', default: false },
      note: { type: 'string' },
      preflight: { type: 'boolean', default: false },
      report: { type: 'boolean', default: false },
    },
    allowPositionals: true,
    strict: true,
  });
  const root = automationRoot();

  if (values.report) {
    try {
      console.log(await fs.readFile(path.join(reportsDir(flakyDir(root)), 'latest.md'), 'utf-8'));
    } catch {
      console.log('No flaky report yet: run `npm run flaky` or `npm run flaky -- --spec <path>`.');
    }
    return;
  }

  if (values.preflight) {
    if (positionals.length === 0)
      throw new Error('Pass the files to check: npm run flaky -- --preflight <file>...');
    const result = await preflight(root, positionals);
    if (result.ok) {
      console.log(`PREFLIGHT OK — nothing else is running against: ${positionals.join(', ')}`);
    } else {
      console.log(`PREFLIGHT BLOCKED — do not edit yet:\n  - ${result.blockers.join('\n  - ')}`);
      process.exitCode = 1;
    }
    return;
  }

  let spec = values.spec;
  if (!spec && values.case) {
    const slug = toSlug(values.case);
    const manifest = await readReviewManifest(slug, reviewsDir());
    spec = manifest?.specPath ?? `tests/${slug}/${slug}.spec.ts`;
  }
  const number = (raw: string | undefined, name: string) => {
    if (raw === undefined) return undefined;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a positive whole number`);
    return n;
  };
  const common = {
    root,
    project: values.project,
    workers: number(values.workers, 'workers'),
    allowMutating: values['allow-mutating'],
  };

  if (values.verify) {
    if (!spec) throw new Error('Pass --spec <path> (or --case "<case>") with --verify.');
    const { report, reportPath } = await verify({ ...common, spec, note: values.note });
    printReport(report, reportPath, root);
    if (report.entries.some((e) => e.finalStatus !== 'FIXED_VERIFIED')) process.exitCode = 1;
    return;
  }

  if (spec) {
    const { report, reportPath } = await detect({
      ...common,
      spec,
      tests: values.test,
      repeat: number(values.repeat, 'repeat'),
      parallel: values.parallel,
    });
    printReport(report, reportPath, root);
    return;
  }

  const { report, reportPath } = await analyzeHistory({ root, project: values.project });
  printReport(report, reportPath, root);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = error instanceof FlakyBlockedError ? 2 : 1;
});
