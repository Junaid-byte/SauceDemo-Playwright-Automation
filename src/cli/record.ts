import { parseRecordArgs } from '../core/args.js';
import { loadRuntimeContext } from '../core/config-loader.js';
import { toSlug } from '../core/naming.js';
import { toRepoRelative } from '../core/paths.js';
import { recordFlow } from '../core/recorder.js';
import { resolveRequestedSite } from '../core/sites.js';

async function main(): Promise<void> {
  const options = parseRecordArgs();
  const ctx = loadRuntimeContext({ environment: options.env });
  const site = await resolveRequestedSite(options);
  const result = await recordFlow({
    url: options.url ?? site?.baseUrl ?? ctx.baseUrl,
    caseSlug: toSlug(options.case),
  });
  console.log(`Recorded "${options.case}" -> ${toRepoRelative(result.recordingPath)}`);
  console.log(`${result.screenBoundaries} screen change(s) marked with page.waitForURL(...).`);
  for (const warning of result.warnings) console.warn(`  warning: ${warning}`);
  console.log('\nThis saved the raw recording only — no page objects or specs yet. Next:');
  // Carried through so the convert stage generates the same kind of spec this was recorded for;
  // dropping it here would silently produce a login block for a deliberately public flow.
  const authFlag = options.authenticated ? '' : ' --unauthenticated';
  console.log(`  npm run convert -- --case ${JSON.stringify(options.case)}${authFlag}`);
  console.log('Or record and generate in a single step next time with:');
  const siteFlag = site ? ` --site ${site.name}` : '';
  console.log(`  npm run flow -- --case ${JSON.stringify(options.case)}${siteFlag}${authFlag}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
