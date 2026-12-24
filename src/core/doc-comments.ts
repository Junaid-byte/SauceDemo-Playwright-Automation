import { splitWords } from './naming';
import type { ActionKind, LiteralArg, RecordedAction } from './types';

// The single source of every JSDoc comment the generator emits into a page object or component.
// Both generation paths funnel through here — `renderNewPageObjectFile` for a fresh class and
// `spliceIntoPageObject` for a re-converted one consume the same pre-rendered strings — so the
// comment format can only ever drift in one place.

/**
 * `searchInput` -> `search Input`, `noDataFound` -> `no Data Found`. Reuses naming.ts's word
 * splitter (the same one property names are built from) and keeps each word's original casing, so
 * the prose reads as the split form of the identifier a reader is looking at rather than a
 * re-cased paraphrase of it.
 */
export function humanize(name: string): string {
  return splitWords(name).join(' ');
}

// .prettierrc sets printWidth 100, but Prettier never reflows comment text — a long generated
// sentence would sit there over-wide forever. Wrap it here instead so generated files match the
// width the rest of the repo is held to.
const MAX_LINE_WIDTH = 100;

/** Wraps one sentence in a JSDoc block at the given indent (class members sit at two spaces). */
export function renderDocComment(text: string, indent = '  '): string {
  const prefix = `${indent} * `;
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(/\s+/).filter((entry) => entry.length > 0)) {
    const candidate = current.length === 0 ? word : `${current} ${word}`;
    // A single word longer than the budget (a long URL) still gets its own line rather than being
    // broken mid-token, which would corrupt it.
    if (current.length > 0 && prefix.length + candidate.length > MAX_LINE_WIDTH) {
      lines.push(current);
      current = word;
      continue;
    }
    current = candidate;
  }
  if (current.length > 0) lines.push(current);

  return [`${indent}/**`, ...lines.map((line) => `${prefix}${line}`), `${indent} */`].join('\n');
}

/**
 * Locator declarations take a fixed sentence built from the property name — every locator gets
 * one, and the property name is the only thing that reliably describes the element across all
 * locator strategies (a `page.locator('#products')` has no accessible name to draw on).
 */
export function locatorDoc(propertyName: string, indent = '  '): string {
  return renderDocComment(
    `Returns the locator helper for ${humanize(propertyName)} Locator.`,
    indent,
  );
}

export function openMethodDoc(url: string, indent = '  '): string {
  return renderDocComment(`Opens ${url}, the entry point recorded for this case.`, indent);
}

export function navigationMethodDoc(url: string, indent = '  '): string {
  return renderDocComment(`Navigates to ${url}.`, indent);
}

// Third-person verb for each recorded action, used to describe what a method does to an element.
// `goto`/`expect`/`unknown` never reach here: goto becomes a navigation method, expect becomes an
// assertion method, and unknown is dropped before grouping.
const ACTION_DESCRIPTION_VERB: Partial<Record<ActionKind, string>> = {
  click: 'clicks',
  fill: 'fills',
  type: 'fills',
  check: 'checks',
  uncheck: 'unchecks',
  selectOption: 'selects an option in',
  hover: 'hovers over',
  press: 'presses a key on',
};

const MATCHER_PHRASE: Record<string, { singular: string; plural: string }> = {
  toBeVisible: { singular: 'is visible', plural: 'are visible' },
  toBeHidden: { singular: 'is hidden', plural: 'are hidden' },
  toBeAttached: { singular: 'is attached', plural: 'are attached' },
  toBeEnabled: { singular: 'is enabled', plural: 'are enabled' },
  toBeDisabled: { singular: 'is disabled', plural: 'are disabled' },
  toBeEditable: { singular: 'is editable', plural: 'are editable' },
  toBeChecked: { singular: 'is checked', plural: 'are checked' },
  toBeEmpty: { singular: 'is empty', plural: 'are empty' },
  toBeFocused: { singular: 'is focused', plural: 'are focused' },
  toBeInViewport: { singular: 'is in the viewport', plural: 'are in the viewport' },
  toHaveText: { singular: 'has the expected text', plural: 'have the expected text' },
  toContainText: { singular: 'contains the expected text', plural: 'contain the expected text' },
  toHaveValue: { singular: 'has the expected value', plural: 'have the expected value' },
  toHaveCount: { singular: 'has the expected count', plural: 'have the expected count' },
  toHaveAttribute: {
    singular: 'has the expected attribute',
    plural: 'have the expected attribute',
  },
  toHaveClass: { singular: 'has the expected class', plural: 'have the expected class' },
  toHaveTitle: { singular: 'has the expected title', plural: 'have the expected title' },
  toHaveURL: { singular: 'has the expected URL', plural: 'have the expected URL' },
};

const FALLBACK_MATCHER_PHRASE = {
  singular: 'is in the expected state',
  plural: 'are in the expected state',
};

function capitalizeFirst(text: string): string {
  return text.length > 0 ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

// "a, b and c" — the element list in an assertion sentence.
function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function pressedKey(actionArgs: LiteralArg[]): string | undefined {
  const first = actionArgs[0];
  return first && first.kind === 'string' ? first.value : undefined;
}

function elementNamesFor(
  steps: RecordedAction[],
  propertyNameByKey: Map<string, string>,
): (string | undefined)[] {
  return steps.map((step) => propertyNameByKey.get(JSON.stringify(step.locatorChain)));
}

/**
 * Describes an action method by the steps it actually performs — "Fills email Input, fills enter
 * Your Passsword Input, then clicks login Button." — rather than restating the method's own name,
 * which is the boilerplate this framework's playbooks reject.
 */
export function actionMethodDoc(
  steps: RecordedAction[],
  propertyNameByKey: Map<string, string>,
  indent = '  ',
): string {
  const names = elementNamesFor(steps, propertyNameByKey);
  const phrases: string[] = [];
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i]!;
    const propertyName = names[i];
    if (!propertyName) continue;
    const verb = ACTION_DESCRIPTION_VERB[step.kind];
    if (!verb) continue;
    const key = step.kind === 'press' ? pressedKey(step.actionArgs) : undefined;
    const verbPhrase = key ? `presses ${key} on` : verb;
    phrases.push(`${verbPhrase} ${humanize(propertyName)}`);
  }

  if (phrases.length === 0) {
    return renderDocComment('Performs the recorded interaction for this step of the flow.', indent);
  }
  const sentence =
    phrases.length === 1
      ? phrases[0]!
      : `${phrases.slice(0, -1).join(', ')}, then ${phrases[phrases.length - 1]}`;
  return renderDocComment(`${capitalizeFirst(sentence)}.`, indent);
}

// `.not` inverts the matcher, so the sentence has to invert with it — "is not visible", not a
// description that claims the opposite of what the method checks.
function matcherPhrase(matcher: string | undefined, negated: boolean, plural: boolean): string {
  const phrase = (matcher ? MATCHER_PHRASE[matcher] : undefined) ?? FALLBACK_MATCHER_PHRASE;
  const verbPhrase = plural ? phrase.plural : phrase.singular;
  return negated
    ? verbPhrase.replace(/^(is|are|has|have|contains|contain)\b/, '$1 not')
    : verbPhrase;
}

/**
 * Describes an assertion method by the elements it checks and the matchers it checks them with —
 * "Asserts that app Dashboard Element and search Input are visible."
 *
 * A run of recorded assertions doesn't have to share one matcher (`toHaveURL` on the page followed
 * by `toBeVisible` on a panel is a normal login-success check), so consecutive steps are grouped
 * by matcher and each group gets its own clause. Describing the whole run with the first step's
 * matcher would state something the method doesn't actually assert.
 */
export function assertionMethodDoc(
  steps: RecordedAction[],
  propertyNameByKey: Map<string, string>,
  indent = '  ',
): string {
  const names = elementNamesFor(steps, propertyNameByKey);
  const named = steps
    .map((step, index) => ({ step, name: names[index] }))
    .filter((entry): entry is { step: RecordedAction; name: string } => !!entry.name);

  if (named.length === 0) {
    return renderDocComment('Asserts the recorded outcome of this step of the flow.', indent);
  }

  const clauses: string[] = [];
  let group: { step: RecordedAction; name: string }[] = [];
  const flush = (): void => {
    if (group.length === 0) return;
    const head = group[0]!.step;
    const phrase = matcherPhrase(head.matcher, !!head.negated, group.length > 1);
    clauses.push(`${joinList(group.map((entry) => humanize(entry.name)))} ${phrase}`);
    group = [];
  };
  for (const entry of named) {
    const head = group[0]?.step;
    const sameMatcher =
      !!head && head.matcher === entry.step.matcher && !!head.negated === !!entry.step.negated;
    if (!sameMatcher) flush();
    group.push(entry);
  }
  flush();

  return renderDocComment(`Asserts that ${joinList(clauses)}.`, indent);
}

/**
 * Describes a case page object's single workflow method by the case it replays and the
 * component(s) it drives.
 */
export function componentWorkflowDoc(
  caseTitle: string,
  collaboratorClassNames: string[],
  indent = '  ',
): string {
  const against =
    collaboratorClassNames.length > 0 ? ` against ${joinList(collaboratorClassNames)}` : '';
  return renderDocComment(
    `Runs the recorded "${caseTitle}" workflow end to end${against}.`,
    indent,
  );
}
