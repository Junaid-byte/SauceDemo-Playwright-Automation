import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Reporter, TestCase, TestError, TestResult } from '@playwright/test/reporter';

/**
 * `SyntaxError: src\a.ts: Unexpected token (88:4)`: Babel puts the position after the message, where
 * the terminal does not connect it to the file.
 */
const BABEL_POSITION = /^(\w*Error: )?([^\s:]+\.[cm]?[jt]sx?): (.*) \((\d+):(\d+)\)$/gm;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Rewrites absolute paths under rootDir as paths relative to it, and moves a Babel syntax error's
 * position next to its file (`src\a.ts:88:4: Unexpected token`). Paths elsewhere are left alone.
 */
export function makePathsClickable(text: string, rootDir: string): string {
  const root = path.resolve(rootDir);
  const prefixes = [pathToFileURL(root).href, root, root.replaceAll('\\', '/')].map(escapeRegExp);
  // Windows paths are case-insensitive, and the drive letter's case varies between shells.
  const flags = process.platform === 'win32' ? 'gi' : 'g';
  return text
    .replace(new RegExp(`(?:${prefixes.join('|')})[\\\\/]`, flags), '')
    .replace(BABEL_POSITION, (_match, kind = '', file, message, line, column) => {
      return `${kind}${file}:${line}:${column}: ${message}`;
    });
}

/**
 * Keeps file links in error output clickable when the repo folder's own path contains spaces.
 *
 * Playwright prints absolute paths inside error messages and stack traces, and the VS Code terminal
 * ends a link at a space: `E:\QA-Automation Framework Project\src\a.ts` links to `Project\src\a.ts`,
 * which does not exist. Reporters share the error objects and run in order, so this one prints
 * nothing itself and must be listed before the reporters whose output it fixes.
 */
export default class ClickablePathsReporter implements Reporter {
  private readonly rootDir: string;

  /** Playwright passes every reporter the folder holding playwright.config.ts as `configDir`. */
  constructor(options: { configDir?: string } = {}) {
    this.rootDir = options.configDir ?? process.cwd();
  }

  /**
   * Opts in to Playwright's internal reporter protocol, the one its built-in reporters use. Without
   * it, errors raised while loading files (a syntax error in a component) are held back from this
   * reporter until the run begins, after `list` has already printed them. Should an upgrade drop
   * the protocol, only those errors lose their short paths; test failures are still rewritten.
   */
  version(): 'v2' {
    return 'v2';
  }

  onTestEnd(_test: TestCase, result: TestResult): void {
    for (const error of result.errors) this.rewrite(error);
  }

  /** Errors outside any test, such as a file that does not compile. */
  onError(error: TestError): void {
    this.rewrite(error);
  }

  printsToStdio(): boolean {
    return false;
  }

  private rewrite(error: TestError): void {
    if (error.message) error.message = makePathsClickable(error.message, this.rootDir);
    if (error.stack) error.stack = makePathsClickable(error.stack, this.rootDir);
    if (error.cause) this.rewrite(error.cause);
  }
}
