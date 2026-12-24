import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { toSlug } from '../core/naming.js';
import { reviewsDir } from '../core/paths.js';
import { assessHealing, readHealReport, stageFromAssessment } from '../agents/locator-healer.js';
import { automationRoot } from '../core/paths.js';
import { readReviewManifest, saveReviewManifest } from '../core/review-queue.js';
import { locatorHealerAgentAuto } from '../core/review-config.js';
import { describeStage } from '../core/review-runner.js';
import { stageOf } from '../core/review-state.js';
import { healerReportsDir } from '../healer/config.js';
import { describeHealCheck, runHealCheck } from '../healer/pipeline.js';

//   npm run heal -- --case "<case>"     run the case's spec once with the healer on and record the
//                                       result in its review manifest (the pipeline's heal check)
//   npm run heal -- --spec <path>       the same for any spec, without touching a manifest
//   npm run heal -- --report            print the latest healing report
//
// Deterministic: Playwright and the local engine only, no AI calls. QA_LOCATOR_HEALER=off skips it.
// With --case, the local locator-healer agent then reads the healing report and records its stage.
async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      case: { type: 'string' },
      spec: { type: 'string' },
      project: { type: 'string' },
      report: { type: 'boolean', default: false },
      dir: { type: 'string' },
    },
    strict: true,
  });

  if (values.report) {
    try {
      console.log(await fs.readFile(path.join(healerReportsDir(), 'latest.md'), 'utf-8'));
    } catch {
      console.log('No healing report yet: nothing has been healed or reported.');
    }
    return;
  }

  const dir = values.dir ?? reviewsDir();
  const slug = values.case ? toSlug(values.case) : undefined;
  const manifest = slug ? await readReviewManifest(slug, dir) : undefined;
  const specPath = values.spec ?? manifest?.specPath ?? undefined;
  if (!specPath) {
    throw new Error(
      slug
        ? `No spec is recorded for "${slug}" (no review manifest, or a dedup-only review). Pass --spec.`
        : 'Pass --case "<case>" or --spec <path> (or --report).',
    );
  }

  const startedAt = Date.now();
  const summary = await runHealCheck({ specPath, caseSlug: slug, project: values.project });
  console.log(`
${describeHealCheck(summary)}`);

  const root = automationRoot();
  const report = summary.reportPath ? await readHealReport(summary.reportPath, root) : undefined;
  const assessment = assessHealing(report?.events ?? [], root);
  if (slug && manifest) {
    // Re-read: the spec run may have taken minutes.
    const fresh = await readReviewManifest(slug, dir);
    if (fresh && fresh.createdAt === manifest.createdAt) {
      fresh.heal = {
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
      const stage = stageOf(fresh, 'locator-healer');
      if (stage && locatorHealerAgentAuto() && summary.status !== 'skipped' && summary.status !== 'error') {
        Object.assign(stage, stageFromAssessment(assessment, startedAt));
        console.log(describeStage(stage));
      }
      await saveReviewManifest(fresh, dir);
    }
  } else if (assessment.triggered) {
    for (const finding of assessment.findings) {
      console.log(`  - [${finding.resolution === 'fixed' ? 'fixed' : finding.severity}] ${finding.rule ?? ''} ${finding.description}`);
    }
  }
  if (assessment.outcome === 'NEEDS_MANUAL_REVIEW') {
    console.log(
      'Some locators could not be repaired with confidence and need a person: the healing report ' +
        'lists the candidates. Nothing was guessed or written for them.',
    );
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
