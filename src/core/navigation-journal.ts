import ts from 'typescript';

// Codegen does not record a navigation that an action caused. A click that moves a single-page app
// from the dashboard to the cart leaves no trace in the recording, so to the converter a whole flow
// looked like one screen, and every screen's locators were appended to the first screen's component.
//
// The recorder (recorder.ts) therefore keeps a journal while codegen runs: the code of every
// recorded action and the URL of the page it was performed on. Once the recording ends, this module
// writes that journal back into the recording as plain Playwright statements:
//
//   await page.getByRole('button', { name: 'Cart' }).click();
//   await page.waitForURL('https://…/client/#/dashboard/cart');   <- added here
//   await page.getByRole('button', { name: 'Checkout❯' }).click();
//
// The converter treats each `waitForURL` as the start of a new screen (converter.ts
// segmentByNavigation). Because the marker is ordinary code, a recording still explains itself, and a
// recording made without a journal can be given boundaries by hand.
//
// Pure (text in, text out) so it can be tested without a browser.

export interface JournalEntry {
  /** The code codegen generated for the action, as its actionAdded/actionUpdated event gave it. */
  code: string;
  /**
   * The URL of the page the action was performed on, read when the recorder reported the action.
   * Undefined when the action was on another page (a popup), whose screens this does not track.
   */
  url?: string;
}

export interface AnnotateResult {
  source: string;
  /** How many boundaries were inserted. */
  boundaries: number;
  /** Set when the journal could not be lined up with the recording; `source` is then unchanged. */
  warning?: string;
}

const compact = (text: string): string => text.replace(/\s+/g, '');

function quote(url: string): string {
  return `'${url.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

// A URL that names no screen: the blank page a recording opens on before its first goto.
function isScreenUrl(url: string | undefined): url is string {
  return !!url && !url.startsWith('about:') && !url.startsWith('data:');
}

function gotoUrlOf(statement: ts.Statement): string | undefined {
  if (!ts.isExpressionStatement(statement)) return undefined;
  let expr: ts.Expression = statement.expression;
  if (ts.isAwaitExpression(expr)) expr = expr.expression;
  if (!ts.isCallExpression(expr) || !ts.isPropertyAccessExpression(expr.expression))
    return undefined;
  const target = expr.expression;
  if (target.name.text !== 'goto') return undefined;
  if (!ts.isIdentifier(target.expression) || target.expression.text !== 'page') return undefined;
  const urlArg = expr.arguments[0];
  return urlArg && ts.isStringLiteralLike(urlArg) ? urlArg.text : undefined;
}

function firstTestBody(sourceFile: ts.SourceFile): ts.Block | undefined {
  let body: ts.Block | undefined;
  const visit = (node: ts.Node): void => {
    if (body) return;
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'test'
    ) {
      const fn = node.arguments[1];
      if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isBlock(fn.body)) {
        body = fn.body;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return body;
}

/**
 * Inserts `await page.waitForURL('<url>');` before each statement whose action ran on a different
 * URL than the one before it. A `page.goto` sets the URL itself and gets no marker; the first action
 * after it gets one only if the page ended up somewhere else (a redirect).
 *
 * Journal entries are matched to statements in order by their code, ignoring whitespace; one entry
 * may span several statements. If anything fails to line up, the recording is returned unchanged
 * with a warning: a recording without boundaries converts exactly as before, while a wrong boundary
 * would send locators to the wrong component.
 */
export function annotateRecording(source: string, journal: JournalEntry[]): AnnotateResult {
  const unchanged = (warning: string): AnnotateResult => ({ source, boundaries: 0, warning });

  const sourceFile = ts.createSourceFile('recording.ts', source, ts.ScriptTarget.ES2022, true);
  const body = firstTestBody(sourceFile);
  if (!body) return unchanged('The recording has no test(...) block to add screen boundaries to.');

  const statements = [...body.statements];
  const entries = journal.filter((entry) => compact(entry.code).length > 0);
  const insertions: { pos: number; text: string }[] = [];
  let currentUrl: string | undefined;
  let next = 0;

  for (const [entryIndex, entry] of entries.entries()) {
    const wanted = compact(entry.code);
    const first = statements[next];
    if (!first) {
      return unchanged(
        `Recorded action ${entryIndex + 1} (\`${entry.code.trim()}\`) is not in the recording, so ` +
          'no screen boundaries were added.',
      );
    }

    // Take statements until together they read as this entry's code.
    let covered = '';
    let end = next;
    while (end < statements.length && covered.length < wanted.length) {
      covered += compact(statements[end]!.getText(sourceFile));
      end += 1;
    }
    if (covered !== wanted) {
      const line = sourceFile.getLineAndCharacterOfPosition(first.getStart(sourceFile)).line + 1;
      return unchanged(
        `Line ${line} of the recording does not match recorded action ${entryIndex + 1} ` +
          `(\`${entry.code.trim()}\`), so no screen boundaries were added.`,
      );
    }

    const gotoUrl = end - next === 1 ? gotoUrlOf(first) : undefined;
    if (gotoUrl !== undefined) {
      currentUrl = gotoUrl;
    } else if (isScreenUrl(entry.url) && currentUrl !== undefined && entry.url !== currentUrl) {
      const start = first.getStart(sourceFile);
      const lineStart = source.lastIndexOf('\n', start - 1) + 1;
      const indent = source.slice(lineStart, start);
      insertions.push({
        pos: lineStart,
        text: `${indent}await page.waitForURL(${quote(entry.url)});\n`,
      });
      currentUrl = entry.url;
    }
    next = end;
  }

  let annotated = source;
  for (const { pos, text } of [...insertions].reverse()) {
    annotated = annotated.slice(0, pos) + text + annotated.slice(pos);
  }
  return { source: annotated, boundaries: insertions.length };
}
