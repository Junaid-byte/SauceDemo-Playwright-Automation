import { spawn } from 'node:child_process';
import path from 'node:path';
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import {
  ensureDir,
  exists,
  latestByMtime,
  listFiles,
  readTextFile,
  writeTextFile,
} from './file-utils';
import { annotateRecording, type JournalEntry } from './navigation-journal';
import { automationRoot, rawRecordingsDir, recordingPath } from './paths';

export interface RecordFlowParams {
  url: string;
  caseSlug: string;
  storageStatePath?: string;
}

export interface RecordFlowResult {
  recordingPath: string;
  url: string;
  caseSlug: string;
  recordedAt: string;
  /** `waitForURL` screen boundaries written into the recording (see navigation-journal.ts). */
  screenBoundaries: number;
  /** Something about the recording a person should know before converting it. */
  warnings: string[];
}

// The only module that runs Playwright's recorder — recorder.ts owns all Playwright
// recording/process concerns so nothing else in core or cli needs to know how it's invoked. The
// recorder runs in this process (runInProcessRecorder) so the screen each action ran on can be
// written into the recording; `playwright codegen` is the fallback, and QA_RECORDER=codegen forces it.
export async function recordFlow(params: RecordFlowParams): Promise<RecordFlowResult> {
  await ensureDir(rawRecordingsDir());
  const recordedAt = new Date();
  const outPath = recordingPath(params.caseSlug, recordedAt);
  const warnings: string[] = [];

  const session =
    process.env.QA_RECORDER?.toLowerCase() === 'codegen'
      ? undefined
      : await runInProcessRecorder(params.url, outPath, params.storageStatePath);
  const journal = session?.journal;
  if (session && !journal) {
    warnings.push(
      'The recorder did not report its actions, so this recording has no screen boundaries and ' +
        "the converter will treat it as one screen. Add `await page.waitForURL('<url>');` after " +
        'each click that changes screen if it visits more than one.',
    );
  }
  if (!session) {
    if (process.env.QA_RECORDER?.toLowerCase() !== 'codegen') {
      warnings.push(
        'This Playwright version has no in-process recorder hook, so the recording was made with ' +
          '`playwright codegen` and has no screen boundaries: the converter will treat it as one ' +
          "screen. Add `await page.waitForURL('<url>');` after each click that changes screen if " +
          'it visits more than one.',
      );
    }
    await runCodegen(params.url, outPath, params.storageStatePath);
  }
  if (!(await exists(outPath))) {
    throw new Error(`playwright codegen exited without producing a recording at ${outPath}`);
  }

  let screenBoundaries = 0;
  if (journal) {
    const annotated = annotateRecording(await readTextFile(outPath), journal);
    if (annotated.warning) warnings.push(annotated.warning);
    if (annotated.boundaries > 0) await writeTextFile(outPath, annotated.source);
    screenBoundaries = annotated.boundaries;
  }

  return {
    recordingPath: outPath,
    url: params.url,
    caseSlug: params.caseSlug,
    recordedAt: recordedAt.toISOString(),
    screenBoundaries,
    warnings,
  };
}

// Recordings are named `<caseSlug>.<timestamp>.spec.ts`. Scoping to the requested case matters:
// without it, converting an older case silently picks up whatever was recorded most recently and
// generates that flow under this case's name.
export async function findLatestRecording(caseSlug?: string): Promise<string | undefined> {
  const all = await listFiles(rawRecordingsDir(), '.spec.ts');
  if (!caseSlug) return latestByMtime(all);
  const forCase = all.filter((filePath) => path.basename(filePath).startsWith(`${caseSlug}.`));
  return forCase.length > 0 ? latestByMtime(forCase) : undefined;
}

// Invokes the locally-installed @playwright/test CLI script directly via `node`, rather than
// `npx`/`npx.cmd`. Two reasons: (1) Node refuses to spawn .cmd/.bat files without shell:true
// (locked down as a security fix — nodejs/node#52554), and shell:true in turn only concatenates
// args instead of escaping them (Node's DEP0190), which is unsafe given `url` is user-supplied;
// spawning `node <script.js> ...args` as an array needs no shell at all, so neither problem
// applies. (2) It also avoids depending on npx's own resolution/download behavior for a package
// that's already a direct devDependency.
function playwrightCliPath(): string {
  return path.join(automationRoot(), 'node_modules', '@playwright', 'test', 'cli.js');
}

// Playwright's recorder, reached through BrowserContext._enableRecorder: the call the
// `playwright codegen` CLI makes itself (and the VS Code extension's "Record new"). It is not public
// API, so it is feature-checked rather than assumed.
interface RecorderEventSink {
  actionAdded?: (page: Page, action: unknown, code: string) => void;
  actionUpdated?: (page: Page, action: unknown, code: string) => void;
}
type RecordingContext = BrowserContext & {
  _enableRecorder?: (
    params: Record<string, unknown>,
    eventSink?: RecorderEventSink,
  ) => Promise<void>;
};

/**
 * The same recording session `playwright codegen` gives — same browser, same Inspector, same
 * `--load-storage`/`--save-storage` behaviour, the same file written to `outPath` — run in this
 * process so the recorder's events can be observed. Codegen writes no line for a navigation an
 * action caused, so this keeps a journal of every recorded action and the URL of the page it ran on,
 * from which navigation-journal.ts writes the screen boundaries back into the recording.
 *
 * Resolves to undefined, having started nothing, when the recorder hook is not available, and to a
 * session without a journal when recording worked but its events could not be observed.
 */
async function runInProcessRecorder(
  url: string,
  outPath: string,
  storageStatePath?: string,
): Promise<{ journal?: JournalEntry[] } | undefined> {
  const launchOptions = { headless: false };
  // Passing storageState here is also what makes the recorder write the recording's
  // `test.use({ storageState })` header, exactly as `--load-storage` does for the CLI.
  const contextOptions = storageStatePath ? { storageState: storageStatePath } : {};
  const browser = await chromium.launch(launchOptions);
  try {
    const context = (await browser.newContext(contextOptions)) as RecordingContext;
    if (typeof context._enableRecorder !== 'function') {
      await browser.close();
      return undefined;
    }
    // The CLI records with no action timeout: the person, not a timer, decides when a step happens.
    context.setDefaultTimeout(0);
    context.setDefaultNavigationTimeout(0);

    // Filled in once the first page opens, after the recorder is enabled (the CLI's order).
    const tracked: { mainPage?: Page } = {};
    const journal: JournalEntry[] = [];
    // Read when the recorder reports the action. The report reaches this process before the
    // navigation the action causes (both travel the same ordered connection, and the recorder adds
    // the action before performing it), so this is the screen the action was performed on. Only the
    // first page's screens are tracked: a popup has its own `page1` variable and no boundaries.
    const urlOf = (page: Page): string | undefined =>
      page === tracked.mainPage ? page.url() : undefined;

    // Ends the session the way the CLI does: when the last page closes, save the session state (the
    // CLI's --save-storage, which keeps the cached login fresh) and close the browser.
    const finished = new Promise<void>((resolve) => {
      let closing = false;
      const finish = async (): Promise<void> => {
        if (closing) return;
        closing = true;
        if (storageStatePath) {
          await context.storageState({ path: storageStatePath }).catch(() => undefined);
        }
        await browser.close().catch(() => undefined);
      };
      context.on('page', (page) => {
        page.on('close', () => {
          if (context.pages().length === 0) void finish();
        });
      });
      browser.on('disconnected', () => resolve());
    });

    const recorderParams = {
      language: 'playwright-test',
      launchOptions,
      contextOptions,
      saveStorage: storageStatePath,
      mode: 'recording',
      handleSIGINT: false,
    };
    // Two registrations of the one recorder. The first is exactly the CLI's: the Inspector window,
    // and the recording written to outPath. The recorder only reports actions to this process in
    // its 'api' mode, which shows no Inspector and writes no file, so the second registration adds
    // that alongside. If it is refused, the recording itself is unaffected; it just gets no journal.
    await context._enableRecorder({ ...recorderParams, outputFile: path.resolve(outPath) });
    const observed = await context
      ._enableRecorder(
        { ...recorderParams, recorderMode: 'api' },
        {
          actionAdded: (page, _action, code) => journal.push({ code, url: urlOf(page) }),
          // Codegen merges an action into the previous one (a fill typed in several bursts) and
          // reports it as an update to that last action: its code changes, the page it ran on
          // does not.
          actionUpdated: (page, _action, code) => {
            const last = journal[journal.length - 1];
            if (last) last.code = code;
            else journal.push({ code, url: urlOf(page) });
          },
        },
      )
      .then(
        () => true,
        () => false,
      );

    const mainPage = context.pages()[0] ?? (await context.newPage());
    tracked.mainPage = mainPage;
    await mainPage.goto(url);
    await finished;
    return { journal: observed ? journal : undefined };
  } catch (error) {
    await browser.close().catch(() => undefined);
    throw error;
  }
}

function runCodegen(url: string, outPath: string, storageStatePath?: string): Promise<void> {
  const args = [playwrightCliPath(), 'codegen', url, '--target', 'playwright-test', '-o', outPath];
  // Loading and saving the same file means a recording session starts already authenticated and
  // keeps the cached session fresh, without ever recording a login step (or its credentials).
  if (storageStatePath) {
    args.push(`--load-storage=${storageStatePath}`, `--save-storage=${storageStatePath}`);
  }
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`playwright codegen exited with code ${code}`));
    });
  });
}
