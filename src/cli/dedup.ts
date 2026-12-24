import { parseDedupArgs } from '../core/args.js';
import { findLatestModel } from '../core/converter.js';
import { DeduplicationError } from '../core/dedup.js';
import { toSlug } from '../core/naming.js';
import { modelPath as resolveModelPath, toRepoRelative } from '../core/paths.js';
import { caseSlugFromDedupReportPath, runDedupWithReview } from '../core/review-queue.js';
import { dispatchReview } from '../core/review-runner.js';

async function main(): Promise<void> {
  const options = parseDedupArgs();
  const modelFilePath =
    options.modelPath ??
    (options.case ? resolveModelPath(toSlug(options.case)) : await findLatestModel());
  if (!modelFilePath) {
    throw new Error('No model found; pass --model-path, --case, or run `npm run convert` first.');
  }

  try {
    const result = await runDedupWithReview({
      modelPath: modelFilePath,
      force: options.force,
    });
    console.log(
      `Dedup report written to ${toRepoRelative(result.reportPath)} (${
        result.report.findings.length
      } finding(s)).`,
    );
    if (!(await dispatchReview(result.report.caseSlug))) process.exitCode = 1;
  } catch (error) {
    if (error instanceof DeduplicationError) {
      console.error(
        `Dedup blocked: ${error.findings.length} blocking issue(s) — see ${toRepoRelative(
          error.reportPath,
        )}`,
      );
      for (const finding of error.findings) {
        console.error(`  - ${finding.description}\n    ${finding.suggestedResolution}`);
      }
      await dispatchReview(caseSlugFromDedupReportPath(error.reportPath));
      process.exitCode = 1;
      return;
    }
    throw error;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
