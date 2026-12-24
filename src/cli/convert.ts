import { parseConvertArgs } from '../core/args.js';
import { convertRecording } from '../core/converter.js';
import { toSlug } from '../core/naming.js';
import { toRepoRelative } from '../core/paths.js';
import { findLatestRecording } from '../core/recorder.js';
import { queueGenerationReview } from '../core/review-queue.js';
import { dispatchReview } from '../core/review-runner.js';
import { dispatchFlakyCheck, queueFlakyCheck } from '../flaky/after-recording.js';

async function main(): Promise<void> {
  const options = parseConvertArgs();
  const caseSlug = toSlug(options.case);
  const recordingPath = options.recordingPath ?? (await findLatestRecording(caseSlug));
  if (!recordingPath) {
    throw new Error(
      `No recording found for case "${options.case}" (expected ${caseSlug}.<timestamp>.spec.ts in ` +
        '.automation/recordings). Run `npm run record -- --case "..."` first, or pass ' +
        '--recording-path to convert a specific file.',
    );
  }

  const result = await convertRecording({
    recordingPath,
    caseSlug,
    caseTitle: options.case,
    authenticated: options.authenticated,
    reuseComponents: options.reuseComponents,
    overwrite: options.overwrite,
  });

  // Repo-root-relative so the editor terminal renders them as clickable links — an absolute path
  // breaks link detection because the repo path contains a space.
  console.log(`Converted ${toRepoRelative(recordingPath)} -> ${toRepoRelative(result.modelPath)}`);
  for (const file of result.generatedFiles)
    console.log(`  [${file.status}] ${toRepoRelative(file.filePath)}`);
  for (const note of result.notes) console.log(`  ${note}`);
  for (const warning of result.warnings) console.warn(`  warning: ${warning}`);

  await queueGenerationReview({
    caseSlug,
    caseTitle: options.case,
    source: 'convert',
    modelPath: result.modelPath,
    generatedFiles: result.generatedFiles,
    warnings: result.warnings,
  });
  const flakyCheck = await queueFlakyCheck({
    caseSlug,
    caseTitle: options.case,
    recordingPath,
    generatedFiles: result.generatedFiles,
  });
  // Convert alone hasn't run dedup, so the review starts with that.
  if (!(await dispatchReview(caseSlug))) process.exitCode = 1;
  await dispatchFlakyCheck(flakyCheck);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
