import type { ActionKind, LiteralArg, LocatorStep, LocatorStrategy, RecordedAction } from './types';

export function toSlug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function splitWords(input: string): string[] {
  return input
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^a-zA-Z0-9]+/)
    .filter((word) => word.length > 0);
}

// Every camel/Pascal name this module produces ends up as a TypeScript identifier (a class, a
// property, a method or a parameter), and an identifier may not start with a digit. Recorded text
// often does: a product card's text can lead with its database id, a button can read "2 items".
// Rather than trust each caller to remember, the conversion itself guarantees a legal first
// character, so `readonly 6960eae1…Item` (a Prettier "Digit expected" failure) cannot be emitted.
const DIGIT_LEAD_PREFIX = 'N';

export function toPascalCase(input: string): string {
  const pascal = splitWords(input)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join('');
  return /^\d/.test(pascal) ? `${DIGIT_LEAD_PREFIX}${pascal}` : pascal;
}

export function toCamelCase(input: string): string {
  const pascal = toPascalCase(input);
  return pascal.length > 0 ? pascal.charAt(0).toLowerCase() + pascal.slice(1) : pascal;
}

// Built on splitWords (not toSlug) deliberately: toSlug only hyphenates on characters that were
// already non-alphanumeric in the input, so it can't split a PascalCase class name with no spaces
// ("LoginPage" would stay "loginpage"). splitWords already handles both a space-separated title and
// a PascalCase identifier the same way, so file names derived from either source stay consistent.
export function toKebabCase(input: string): string {
  return splitWords(input)
    .map((word) => word.toLowerCase())
    .join('-');
}

export function componentClassNameForCase(caseTitle: string): string {
  return `${toPascalCase(caseTitle)}Component`;
}

// Words that are legal as a property or method name (`this.delete`) but not as a parameter or
// variable name, which is where a recorded field's name also ends up.
const RESERVED_WORDS = new Set([
  'arguments',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'eval',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'let',
  'new',
  'null',
  'package',
  'private',
  'protected',
  'public',
  'return',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'yield',
]);

/** A name safe to declare as a parameter: a reserved word gains a `Value` suffix (`new` -> `newValue`). */
export function toParameterName(name: string): string {
  return RESERVED_WORDS.has(name) ? `${name}Value` : name;
}

export function uniqueName(base: string, existing: Set<string>): string {
  if (!existing.has(base)) return base;
  let counter = 2;
  while (existing.has(`${base}${counter}`)) counter += 1;
  return `${base}${counter}`;
}

// The title of the generated test() call. eslint's playwright/valid-title rejects one whose first word
// is "test", which a case recorded as "Test Case 2 User Searches Product" would have. Only the test
// title drops it: the describe title keeps the full case title, so `-g "Test Case 2"` still matches.
export function testTitleForCase(caseTitle: string): string {
  const title = caseTitle.trim();
  const stripped = title.replace(/^test(?:\s+case(?:\s+#?\d+)?(?:\s*[-:.])?)?(?:\s+|$)/i, '');
  return stripped || 'runs the recorded flow';
}

// One page object per test case, named from the case title — NOT from the recorded URL. A
// URL-derived name collapses every case that happens to start at the same entry point (and every
// SPA route reached without a `page.goto`) into one ever-growing class.
export function pageObjectClassNameForCase(caseTitle: string): string {
  return `${toPascalCase(caseTitle)}Page`;
}

// A recorded URL identifies a screen only through the segment that names it. Numeric and hex-id
// segments are one run's data, not an identity — /products/12345 and /products/98765 are the same
// screen, and naming a component after either would make it unreusable by the next recording.
function isDataSegment(segment: string): boolean {
  return /^\d+$/.test(segment) || /^[0-9a-f]{8,}$/i.test(segment);
}

/**
 * The path segments of a URL that could name the screen it shows, in source order, with data
 * segments removed. Shared by both namers below so a screen component and the navigation method
 * that reaches it can never disagree about which segment identifies the screen.
 */
function screenSegments(url: string): { segments: string[]; hostLabel?: string } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { segments: [url].filter((segment) => segment.length > 0) };
  }
  // A hash route carries its own query (`#/dashboard/order?prop=%5B…%5D`), which URL leaves inside
  // `hash`. That query is one run's data, and left in place it would become part of the last path
  // segment — and so of the screen's name.
  const hashPath = parsed.hash.replace(/^#/, '').replace(/[?#].*$/, '');
  const combinedPath = `${parsed.pathname}${hashPath}`;
  const segments = combinedPath
    .split('/')
    .filter((segment) => segment.length > 0 && !isDataSegment(segment));
  return { segments, hostLabel: parsed.hostname.split('.')[0] ?? parsed.hostname };
}

// Still used to label secondary `page.goto(...)` navigations within a case, e.g. a second goto to
// `/client/#/dashboard/myorders` becomes `openMyorders()`.
export function pageObjectClassNameFromUrl(url: string): string {
  const { segments, hostLabel } = screenSegments(url);
  const lastSegment = segments[segments.length - 1];
  if (lastSegment) return `${toPascalCase(lastSegment)}Page`;
  if (hostLabel) return `${toPascalCase(hostLabel)}Page`;
  return `${toPascalCase(url)}Page`;
}

/**
 * Names for screens whose URL segment is not what the team calls them, keyed by that segment
 * (`{ "thanks": "OrderConfirmation" }`). Read from src/pom/screens.json by the converter; matched
 * case-insensitively. A screen with no entry keeps its URL-derived name.
 */
export type ScreenAliases = Record<string, string>;

function aliasFor(segment: string, aliases: ScreenAliases | undefined): string | undefined {
  if (!aliases) return undefined;
  const wanted = segment.toLowerCase();
  const key = Object.keys(aliases).find((candidate) => candidate.toLowerCase() === wanted);
  return key === undefined ? undefined : aliases[key];
}

/**
 * The component that owns the screen at `url` — the name a case reuses when one already exists and
 * creates when one does not, so the screen has a single home no matter how many cases drive it.
 *
 * Unlike a case-derived name this must be stable across recordings, which is why it takes the most
 * specific *named* segment rather than the literal last one. Routers commonly abbreviate the leaf
 * of a section route (`#/dashboard/dash`, `#/orders/ord`); taking `dash` there would give two
 * recordings of the same screen two different owners, so a leaf that is merely a prefix of the
 * segment above it defers to the fuller name and yields `DashboardComponent`.
 */
export function screenComponentClassNameFromUrl(
  url: string,
  aliases?: ScreenAliases,
): string | undefined {
  const { segments } = screenSegments(url);
  const last = segments[segments.length - 1];
  if (!last) return undefined;

  const previous = segments[segments.length - 2];
  const chosen = previous && previous !== last && previous.startsWith(last) ? previous : last;
  const pascal = toPascalCase(aliasFor(chosen, aliases) ?? chosen);
  // A segment of pure punctuation pascal-cases to nothing, which would leave a bare `Component`.
  return pascal.length > 0 ? `${pascal}Component` : undefined;
}

// Locator/method naming pulls from the accessible-name argument Playwright Codegen itself
// records (the `name` option on getByRole, or the sole string arg on getByLabel/Text/etc.) —
// never from raw DOM text or guessed intent.
function extractAccessibleNameText(step: LocatorStep): string | undefined {
  if (step.strategy === 'getByRole') {
    const optionsArg = step.args[1];
    if (optionsArg && optionsArg.kind === 'object') {
      const nameField = optionsArg.value.name;
      if (nameField && nameField.kind === 'string') return nameField.value;
    }
    return undefined;
  }
  // A filter refines a query rather than issuing one, but its hasText/hasNotText is the only thing
  // in the whole chain that says which of the matched elements was meant — for
  // getByRole('listitem').filter({ hasText: 'Cart' }) it is the difference between cartItem and a
  // meaningless elementElement. The nested-locator forms (has/hasNot) arrive as raw expression text
  // and contribute no name; the chain falls back to its query step for that.
  if (step.strategy === 'filter') {
    const optionsArg = step.args[0];
    if (!optionsArg || optionsArg.kind !== 'object') return undefined;
    const hasText = optionsArg.value.hasText;
    if (hasText && hasText.kind === 'string') return hasText.value;
    const hasNotText = optionsArg.value.hasNotText;
    if (hasNotText && hasNotText.kind === 'string') return `not ${hasNotText.value}`;
    return undefined;
  }
  const firstArg = step.args[0];
  if (firstArg && firstArg.kind === 'string') return firstArg.value;
  return undefined;
}

// Email-shaped accessible names (common on login-form fields recorded from real sample data)
// collapse to their local part so "email@example.com" yields "emailInput", not a run-on name.
function baseNameFromAccessibleText(nameText: string): string {
  const emailMatch = /^([^\s@]+)@/.exec(nameText);
  return emailMatch ? (emailMatch[1] ?? nameText) : nameText;
}

// A word of recorded text that is one run's data rather than a description: a database id
// (`6960eae1c941646b7a8b3ed3`, a Mongo ObjectId) or a number of three or more digits (a price such
// as `11500`, a quantity, an order or phone number). The id rule is the one isDataSegment applies to
// URLs, with one difference: a word must contain a digit, so an all-letter hex-looking English word
// ("deadbeef", "facade") still counts as a description. Short numbers stay: they are usually part of
// a name (`ZARA COAT 3`, `Step 2`) rather than a value that changes between runs.
function isDataWord(word: string): boolean {
  return /^\d{3,}$/.test(word) || (/\d/.test(word) && /^[0-9a-f]{8,}$/i.test(word));
}

/**
 * The camelCase name recorded text contributes, with data words removed. Codegen records a filter's
 * text verbatim, so a product card arrives as
 * `#6960eae1c941646b7a8b3ed3ADIDAS ORIGINAL MRP $ 11500 …` — the id would otherwise lead the name
 * and differ on every product and every environment. May return '' (text that was only an id or
 * punctuation); callers fall back to the role noun.
 */
function camelNameFromText(nameText: string): string {
  const words = splitWords(nameText).filter((word) => !isDataWord(word));
  return toCamelCase(words.join(' '));
}

const ROLE_NOUN_SUFFIX: Record<string, string> = {
  button: 'Button',
  link: 'Link',
  checkbox: 'Checkbox',
  radio: 'Radio',
  heading: 'Heading',
  textbox: 'Input',
  combobox: 'Select',
  // Container and collection roles. These rarely carry an accessible name of their own, so they
  // used to be unreachable — a chain rooted at one only gets a usable name once a filter supplies
  // the text, which is what makes them worth naming properly now.
  listitem: 'Item',
  list: 'List',
  listbox: 'List',
  row: 'Row',
  cell: 'Cell',
  option: 'Option',
  tab: 'Tab',
  dialog: 'Dialog',
  alert: 'Alert',
};

const FILL_LIKE_ACTIONS = new Set<ActionKind>(['fill', 'type']);

export function locatorPropertyName(step: LocatorStep, actionKind: ActionKind): string {
  const nameText = extractAccessibleNameText(step);
  // An accessible name of pure punctuation (a '$' price heading) camel-cases to the empty string,
  // which would leave the role suffix standing alone as an illegal capitalized property name.
  const camel = nameText ? camelNameFromText(baseNameFromAccessibleText(nameText)) : 'element';

  let suffix = 'Element';
  if (step.strategy === 'getByRole') {
    const roleArg = step.args[0];
    const role = roleArg && roleArg.kind === 'string' ? roleArg.value : undefined;
    const roleSuffix = role ? ROLE_NOUN_SUFFIX[role] : undefined;
    suffix = roleSuffix ?? (FILL_LIKE_ACTIONS.has(actionKind) ? 'Input' : 'Element');
  } else if (step.strategy === 'getByTestId') {
    suffix = 'Element';
  } else {
    // getByLabel, getByPlaceholder, getByText, getByAltText, getByTitle
    suffix = FILL_LIKE_ACTIONS.has(actionKind) ? 'Input' : 'Element';
  }

  if (camel.length === 0) return suffix.charAt(0).toLowerCase() + suffix.slice(1);
  return `${camel}${suffix}`;
}

const POSITIONAL_STRATEGIES = new Set<LocatorStrategy>(['first', 'last', 'nth']);

// Steps that narrow an existing result set instead of querying for one. They decide *which* of the
// matched elements is meant, so they can supply a name (a filter's hasText) or a prefix (a
// position), but never the noun the property is named after — that always comes from the query
// step they refine.
const REFINEMENT_STRATEGIES = new Set<LocatorStrategy>(['filter', 'first', 'last', 'nth']);

function positionalPrefix(step: LocatorStep): string {
  if (step.strategy === 'nth') {
    const indexArg = step.args[0];
    return indexArg && indexArg.kind === 'number' ? `nth${indexArg.value}` : 'nth';
  }
  return step.strategy;
}

/**
 * A chain's final step is often a refinement carrying no queryable identity of its own —
 * `getByRole('button', { name: 'View' }).first()`, or
 * `getByRole('listitem').filter({ hasText: 'Cart' })`. Naming off that step alone yields
 * `elementElement`, the recorder-echo name this framework rejects.
 *
 * So the two halves of the name come from different steps: the descriptive text from the last step
 * that carries one (which may be the filter), and the noun suffix from the last step that actually
 * queries the DOM (which the filter is not). The listitem chain above resolves to text `Cart` plus
 * the `listitem` role's noun, giving `cartItem`. A trailing position still prefixes the result.
 */
export function locatorPropertyNameFromChain(chain: LocatorStep[], actionKind: ActionKind): string {
  const final = chain[chain.length - 1];
  if (!final) return 'element';

  const queries = chain.filter((step) => !REFINEMENT_STRATEGIES.has(step.strategy));
  const queried = queries[queries.length - 1] ?? final;
  const namedQuery = [...queries].reverse().find((s) => extractAccessibleNameText(s) !== undefined);
  const qualifier = refinementQualifier(chain);

  let core: string;
  if (qualifier === undefined) {
    // No refinement text to fold in: name off the last query step that identifies something, which
    // for a chain of pure queries is the same step this has always used.
    core = locatorPropertyName(namedQuery ?? queried, actionKind);
  } else if (namedQuery) {
    // The query already says what the element is; the filter says *which one*, so it qualifies the
    // name rather than replacing it — one `Add To Cart` button among many becomes zaraAddToCartButton.
    const base = locatorPropertyName(namedQuery, actionKind);
    // A qualifier that was only an id or punctuation adds nothing, and must not leave the base
    // name standing capitalized (`AddToCartButton`).
    const qualifierCamel = camelNameFromText(qualifier);
    core = qualifierCamel
      ? `${qualifierCamel}${base.charAt(0).toUpperCase()}${base.slice(1)}`
      : base;
  } else {
    // The query has no name of its own (a bare `getByRole('listitem')`), so the filter text is the
    // only thing naming this element. Fold it in as the query's accessible name and let the role
    // supply the noun: cartItem rather than the elementElement this used to produce.
    core = locatorPropertyName(
      { strategy: queried.strategy, args: withAccessibleName(queried, qualifier) },
      actionKind,
    );
  }

  if (!POSITIONAL_STRATEGIES.has(final.strategy)) return core;
  return `${positionalPrefix(final)}${core.charAt(0).toUpperCase()}${core.slice(1)}`;
}

// The text a refinement contributes to the name — today only a filter carries one, since a
// position identifies nothing on its own and is rendered as a prefix instead.
function refinementQualifier(chain: LocatorStep[]): string | undefined {
  const refinements = chain.filter((step) => REFINEMENT_STRATEGIES.has(step.strategy));
  for (const step of [...refinements].reverse()) {
    const text = extractAccessibleNameText(step);
    if (text !== undefined) return text;
  }
  return undefined;
}

// Rewrites a query step's args so its accessible name reads as the given text, leaving everything
// else — crucially getByRole's role argument, which picks the noun suffix — untouched.
function withAccessibleName(queried: LocatorStep, nameText: string): LiteralArg[] {
  const nameArg: LiteralArg = { kind: 'string', value: nameText };
  if (queried.strategy === 'getByRole') {
    const roleArg = queried.args[0];
    return [...(roleArg ? [roleArg] : []), { kind: 'object', value: { name: nameArg } }];
  }
  return [nameArg, ...queried.args.slice(1)];
}

const MATCHER_SUFFIX: Record<string, string> = {
  toBeVisible: 'Visible',
  toBeHidden: 'Hidden',
  toBeAttached: 'Attached',
  toBeEnabled: 'Enabled',
  toBeDisabled: 'Disabled',
  toBeEditable: 'Editable',
  toBeChecked: 'Checked',
  toBeEmpty: 'Empty',
  toBeFocused: 'Focused',
  toBeInViewport: 'InViewport',
  toHaveText: 'Text',
  toContainText: 'Text',
  toHaveValue: 'Value',
  toHaveCount: 'Count',
  toHaveAttribute: 'Attribute',
  toHaveClass: 'Class',
  toHaveTitle: 'Title',
  toHaveURL: 'Url',
};

// A run of consecutive recorded assertions becomes one method: `assertEmailInputVisible()` for a
// lone check, `assertAdidasOriginalHeadingSection()` for a run covering several elements.
export function assertionMethodName(
  propertyNames: string[],
  matcher: string | undefined,
  negated: boolean,
): string {
  const head = toPascalCase(propertyNames[0] ?? 'element');
  if (propertyNames.length > 1) return `assert${head}Section`;
  const suffix = (matcher ? MATCHER_SUFFIX[matcher] : undefined) ?? 'State';
  return `assert${head}${negated ? 'Not' : ''}${suffix}`;
}

function roleFromStep(step: LocatorStep): string | undefined {
  if (step.strategy !== 'getByRole') return undefined;
  const roleArg = step.args[0];
  return roleArg && roleArg.kind === 'string' ? roleArg.value : undefined;
}

const ACTION_VERB: Partial<Record<ActionKind, string>> = {
  click: 'click',
  check: 'check',
  uncheck: 'uncheck',
  selectOption: 'select',
  fill: 'fill',
  type: 'fill',
  hover: 'hover',
};

const METHOD_NAME_SYNONYMS: Record<string, string> = {
  'sign in': 'login',
  'log in': 'login',
  login: 'login',
  'sign out': 'logout',
  'log out': 'logout',
  logout: 'logout',
};

export function methodNameForTerminalAction(
  terminal: RecordedAction,
  existing: Set<string>,
): { name: string; isGeneric: boolean } {
  const named = [...terminal.locatorChain]
    .reverse()
    .find((step) => extractAccessibleNameText(step) !== undefined);
  const nameText = named ? extractAccessibleNameText(named) : undefined;
  const synonym = nameText ? METHOD_NAME_SYNONYMS[nameText.trim().toLowerCase()] : undefined;
  // The same id-stripping as locator names: clicking a card filtered by `#6960eae1…Buy Now` is
  // `buyNow`, not a method whose name starts with a digit.
  const base = synonym ?? (nameText ? camelNameFromText(nameText) : '');
  if (!base) {
    // No accessible name (a bare `getByRole('combobox')`). The role plus the action verb still
    // describes the intent — `selectCombobox` — and beats a numbered `performRecordedSteps2`.
    // The role comes from the last step that has one, so a trailing filter/first()/nth() — which
    // has no role of its own — doesn't hide it.
    const role = [...terminal.locatorChain]
      .reverse()
      .map(roleFromStep)
      .find((r) => r !== undefined);
    const verb = ACTION_VERB[terminal.kind];
    if (role && verb) {
      return { name: uniqueName(`${verb}${toPascalCase(role)}`, existing), isGeneric: false };
    }
    return { name: uniqueName('performRecordedSteps', existing), isGeneric: true };
  }
  return { name: uniqueName(base, existing), isGeneric: false };
}
