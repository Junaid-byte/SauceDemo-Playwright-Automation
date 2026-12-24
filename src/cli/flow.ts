import { parseFlowArgs } from '../core/args.js';
import { ensureAuthSession } from '../core/auth-session.js';
import { loadRuntimeContext } from '../core/config-loader.js';
import type { ConvertRecordingResult } from '../core/converter.js';
import { DeduplicationError } from '../core/dedup.js';
import {
  loadLocalConfig,
  readOptionalLocalConfig,
  resolveUserProfile,
} from '../core/local-config.js';
import { toSlug } from '../core/naming.js';
import { runFlow } from '../core/orchestrator.js';
import { toRepoRelative } from '../core/paths.js';
import type { RecordFlowResult } from '../core/recorder.js';
import { caseSlugFromDedupReportPath } from '../core/review-queue.js';
import { dispatchReview } from '../core/review-runner.js';
import { resolveRequestedSite, siteEnv } from '../core/sites.js';
import { dispatchFlakyCheck, queueFlakyCheck } from '../flaky/after-recording.js';

/** Printed before the dedup gate runs, so a blocked case still lists the files it wrote. */
function printGenerated(record: RecordFlowResult, convert: ConvertRecordingResult): void {
  // Paths are printed repo-root-relative so the editor's terminal treats them as clickable links.
  // Absolute paths break link detection here because the repo lives under a directory whose name
  // contains a space ("QA-Automation Framework Project"), and the terminal stops the link at it.
  console.log(`\nRecorded  ${toRepoRelative(record.recordingPath)}`);
  console.log(`Screens   ${record.screenBoundaries + 1} (screen changes marked in the recording)`);
  for (const warning of record.warnings) console.warn(`\n  warning: ${warning}`);
  console.log(`Model     ${toRepoRelative(convert.modelPath)}`);
  console.log('\nGenerated:');
  for (const file of convert.generatedFiles)
    console.log(`  [${file.status}] ${toRepoRelative(file.filePath)}`);
  if (convert.notes.length > 0) console.log('');
  for (const note of convert.notes) console.log(note);
  for (const warning of convert.warnings) console.warn(`\n  warning: ${warning}`);
}

async function main(): Promise<void> {
  const options = parseFlowArgs();
  const site = await resolveRequestedSite(options);
  if (site && options.env) {
    throw new Error(
      `--env selects an environment of the default site; "${site.name}" has only one.`,
    );
  }

  // local.config.json is the single source of truth for both the default environment and the
  // credentials used to authenticate — required for Record & Play so a login never has to be
  // typed in (or recorded) by hand. A --unauthenticated run authenticates as nobody, so the file
  // becomes optional there and is consulted only for the base URL.
  const localConfig = options.authenticated
    ? await loadLocalConfig()
    : await readOptionalLocalConfig();
  const userProfile =
    options.authenticated && localConfig
      ? resolveUserProfile(localConfig, options.user ?? site?.user)
      : undefined;
  // BASE_URL and QA_ENV describe the default site. Another site's name stands in for the
  // environment, which also keeps its cached session in a file of its own (.auth/<site>.<user>.json).
  const environment =
    site?.name ?? options.env ?? process.env.QA_ENV ?? localConfig?.defaults.env ?? 'local';
  const siteBaseUrl = site && (siteEnv(site.name, 'BASE_URL') ?? site.baseUrl);
  const baseUrl =
    options.url ??
    siteBaseUrl ??
    process.env.BASE_URL ??
    localConfig?.environments?.[environment]?.baseUrl;
  const ctx = loadRuntimeContext({ environment, baseUrl });

  console.log(`${site ? 'Site        ' : 'Environment '}  ${ctx.environment}`);

  let storageStatePath: string | undefined;
  if (userProfile) {
    console.log(`User profile  ${userProfile.profile} (${userProfile.username})`);
    storageStatePath = await ensureAuthSession({
      environment: ctx.environment,
      userProfile: userProfile.profile,
      username: userProfile.username,
      password: userProfile.password,
      baseUrl: siteBaseUrl ?? ctx.baseUrl,
      site: site?.name,
    });
    console.log(`Auth session  ${toRepoRelative(storageStatePath)}`);
  } else {
    console.log('User profile  (none — recording unauthenticated)');
  }

  // The credentials used for this session's headless login are handed to the generator so the
  // spec it writes for an authenticated case embeds the exact account used to record it, instead
  // of a value resolved independently at run time.
  const report = await runFlow({
    url: options.url ?? ctx.baseUrl,
    caseSlug: toSlug(options.case),
    caseTitle: options.case,
    force: options.force,
    storageStatePath,
    authenticated: options.authenticated,
    reuseComponents: options.reuseComponents,
    overwrite: options.overwrite,
    recordedCredentials: userProfile
      ? { username: userProfile.username, password: userProfile.password }
      : undefined,
    onGenerated: printGenerated,
  });

  const [record, convert, dedup] = report.stages;

  console.log(
    `\nDedup     ${dedup.result.report.findings.length} finding(s) -> ${toRepoRelative(
      dedup.result.reportPath,
    )}`,
  );
  // The recording is saved and its spec written: the only point the automatic flaky check (off unless
  // QA_FLAKY_AUTO=on) starts from.
  const flakyCheck = await queueFlakyCheck({
    caseSlug: report.caseSlug,
    caseTitle: options.case,
    recordingPath: record.result.recordingPath,
    generatedFiles: convert.result.generatedFiles,
  });
  if (!(await dispatchReview(report.caseSlug))) process.exitCode = 1;
  await dispatchFlakyCheck(flakyCheck);
}

main().catch(async (error: unknown) => {
  if (error instanceof DeduplicationError) {
    // Record and convert both completed before dedup ran, so the generated page objects,
    // component, fixtures and spec are already on disk — only the dedup gate failed.
    console.error(
      `\nDedup blocked: ${error.findings.length} blocking issue(s) — see ${toRepoRelative(
        error.reportPath,
      )}`,
    );
    for (const finding of error.findings) {
      console.error(`  - ${finding.description}\n    ${finding.suggestedResolution}`);
    }
    console.error(
      '\nThe POM files and spec were still generated. Re-run with --force to accept these findings.',
    );
    await dispatchReview(caseSlugFromDedupReportPath(error.reportPath));
  } else {
    console.error(error instanceof Error ? error.message : String(error));
  }
  process.exitCode = 1;
});
