import ts from 'typescript';
import { flattenAssignmentChain } from '../core/locator-ast';
import type { LiteralArg, LocatorStep } from '../core/types';
import type { Fingerprint } from './types';

// What the broken locator was meant to find. Built only from evidence: the original locator's own
// arguments, the POM property's name, the action being performed on it, and — when the locator
// worked before — a fingerprint of the element it used to match. The ranker (rank.ts) scores live
// elements against this; nothing here guesses an identity.

export type TextMatcher =
  | { kind: 'string'; value: string; exact: boolean }
  | { kind: 'regex'; source: string; flags: string };

export interface CssHints {
  tag?: string;
  id?: string;
  classes: string[];
  attrs: Record<string, string>;
  /** Text an XPath predicate required (text()='x', contains(., 'x'), normalize-space()='x'). */
  text?: string;
}

export interface ActionNeeds {
  editable?: boolean;
  checkable?: boolean;
  selectable?: boolean;
  fileInput?: boolean;
}

export interface HealIntent {
  action: string;
  needs: ActionNeeds;
  role?: string;
  name?: TextMatcher;
  text?: TextMatcher;
  placeholder?: TextMatcher;
  label?: TextMatcher;
  testId?: string;
  alt?: TextMatcher;
  title?: TextMatcher;
  css?: CssHints;
  /** `filter({ hasText })` texts anywhere in the chain. */
  hasText: string[];
  /** The original chain narrowed by position (.nth/.first/.last). */
  positional: boolean;
  /** Meaningful words of the POM property name: `checkoutButton` -> ['checkout']. */
  propertyTokens: string[];
  /** Role implied by the property name's suffix: `checkoutButton` -> 'button'. */
  propertyRole?: string;
  fingerprint?: Fingerprint;
}

/** Parses Playwright's `locator.toString()` (e.g. `getByRole('button', { name: 'X' }).nth(2)`). */
export function parseLocatorDescription(description: string): LocatorStep[] | undefined {
  const source = `page.${description.trim()};`;
  const file = ts.createSourceFile('locator.ts', source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const statement = file.statements[0];
  if (!statement || !ts.isExpressionStatement(statement)) return undefined;
  return flattenAssignmentChain(statement.expression);
}

const KIND_WORDS: Record<string, string> = {
  button: 'button',
  btn: 'button',
  link: 'link',
  input: 'textbox',
  field: 'textbox',
  textbox: 'textbox',
  textarea: 'textbox',
  heading: 'heading',
  header: 'heading',
  select: 'combobox',
  dropdown: 'combobox',
  combobox: 'combobox',
  checkbox: 'checkbox',
  radio: 'radio',
  cell: 'cell',
  row: 'row',
  item: 'listitem',
  listitem: 'listitem',
  image: 'img',
  img: 'img',
  icon: 'img',
  tab: 'tab',
  option: 'option',
};

const STOP_WORDS = new Set([
  'nth',
  'first',
  'last',
  'element',
  'elements',
  'locator',
  'div',
  'span',
  'section',
  'the',
  'a',
  'an',
  'to',
  'of',
  'in',
  'on',
  'for',
  'and',
  'my',
  'your',
  'is',
  'el',
]);

export function splitWords(text: string): string[] {
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .replace(/(\d)([A-Za-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

export function propertyIntent(property: string): { tokens: string[]; role?: string } {
  const words = splitWords(property);
  let role: string | undefined;
  let kindIndex = -1;
  for (let i = words.length - 1; i >= 0; i -= 1) {
    const kind = KIND_WORDS[words[i]!];
    if (kind) {
      role = kind;
      kindIndex = i;
      break;
    }
  }
  // Only the word that names the element kind is dropped: in `selectCountryInput`
  // the leading "select" is part of the purpose, not the element type.
  const tokens = words.filter(
    (w, i) => i !== kindIndex && !STOP_WORDS.has(w) && !/^\d+$/.test(w),
  );
  return { tokens, role };
}

export function actionNeeds(action: string): ActionNeeds {
  switch (action) {
    case 'fill':
    case 'pressSequentially':
    case 'clear':
      return { editable: true };
    case 'check':
    case 'uncheck':
    case 'setChecked':
      return { checkable: true };
    case 'selectOption':
      return { selectable: true };
    case 'setInputFiles':
      return { fileInput: true };
    default:
      return {};
  }
}

function stringOf(arg: LiteralArg | undefined): string | undefined {
  return arg?.kind === 'string' ? arg.value : undefined;
}

function matcherOf(arg: LiteralArg | undefined, options?: LiteralArg): TextMatcher | undefined {
  if (!arg) return undefined;
  const exact = options?.kind === 'object' && options.value.exact?.kind === 'boolean'
    ? options.value.exact.value
    : false;
  if (arg.kind === 'string') return { kind: 'string', value: arg.value, exact };
  if (arg.kind === 'raw') {
    const regex = /^\/(.*)\/([a-z]*)$/s.exec(arg.text);
    if (regex) return { kind: 'regex', source: regex[1]!, flags: regex[2]! };
  }
  return undefined;
}

export function parseCssHints(selector: string): CssHints {
  const hints: CssHints = { classes: [], attrs: {} };
  const xpath = selector.startsWith('xpath=') ? selector.slice(6) : selector;
  if (/^\(?\.?\/\//.test(xpath) || selector.startsWith('xpath=')) {
    const tags = [...xpath.matchAll(/\/\/?([a-zA-Z][\w-]*)/g)].map((m) => m[1]!);
    if (tags.length) hints.tag = tags[tags.length - 1]!.toLowerCase();
    for (const m of xpath.matchAll(/@([\w:-]+)\s*=\s*(['"])(.*?)\2/g)) {
      const [, attr, , value] = m;
      if (attr === 'id') hints.id = value;
      else if (attr === 'class') hints.classes.push(...value!.split(/\s+/).filter(Boolean));
      else hints.attrs[attr!] = value!;
    }
    for (const m of xpath.matchAll(/contains\(\s*@class\s*,\s*(['"])(.*?)\1\s*\)/g)) {
      hints.classes.push(m[2]!);
    }
    const text =
      /(?:text\(\)|normalize-space\((?:\.|text\(\))?\)|\.)\s*=\s*(['"])(.*?)\1/.exec(xpath) ??
      /contains\(\s*(?:text\(\)|\.|normalize-space\(\))\s*,\s*(['"])(.*?)\1\s*\)/.exec(xpath);
    if (text) hints.text = text[2];
    return hints;
  }
  // CSS: only the last compound selector names the element itself.
  const compounds = selector.split(/\s*[>+~]\s*|\s+(?![^[]*\])/).filter(Boolean);
  const last = compounds[compounds.length - 1] ?? selector;
  const tag = /^([a-zA-Z][\w-]*)/.exec(last);
  if (tag) hints.tag = tag[1]!.toLowerCase();
  const id = /#([\w-]+)/.exec(last);
  if (id) hints.id = id[1];
  for (const m of last.matchAll(/\.([\w-]+)/g)) hints.classes.push(m[1]!);
  for (const m of last.matchAll(/\[([\w:-]+)\s*(?:[*^$~|]?=\s*(['"]?)(.*?)\2)?\s*\]/g)) {
    const [, attr, , value] = m;
    if (attr === 'id' && value) hints.id = value;
    else if (attr === 'class' && value) hints.classes.push(...value.split(/\s+/));
    else hints.attrs[attr!] = value ?? '';
  }
  return hints;
}

export interface IntentInput {
  description: string;
  action: string;
  property?: string;
  fingerprint?: Fingerprint;
}

export function buildIntent(input: IntentInput): HealIntent {
  const steps = parseLocatorDescription(input.description) ?? [];
  const property = input.property ? propertyIntent(input.property) : { tokens: [] };
  const intent: HealIntent = {
    action: input.action,
    needs: actionNeeds(input.action),
    hasText: [],
    positional: false,
    propertyTokens: property.tokens,
    propertyRole: property.role,
    fingerprint: input.fingerprint,
  };

  for (const step of steps) {
    const [first, second] = step.args;
    switch (step.strategy) {
      case 'getByRole': {
        intent.role = stringOf(first) ?? intent.role;
        if (second?.kind === 'object' && second.value.name) {
          intent.name = matcherOf(second.value.name, second);
        }
        break;
      }
      case 'getByText':
        intent.text = matcherOf(first, second);
        break;
      case 'getByPlaceholder':
        intent.placeholder = matcherOf(first, second);
        break;
      case 'getByLabel':
        intent.label = matcherOf(first, second);
        break;
      case 'getByTestId':
        intent.testId = stringOf(first);
        break;
      case 'getByAltText':
        intent.alt = matcherOf(first, second);
        break;
      case 'getByTitle':
        intent.title = matcherOf(first, second);
        break;
      case 'locator': {
        const selector = stringOf(first);
        if (selector) {
          const hints = parseCssHints(selector);
          intent.css = intent.css
            ? {
                ...hints,
                classes: [...intent.css.classes, ...hints.classes],
                attrs: { ...intent.css.attrs, ...hints.attrs },
              }
            : hints;
          if (hints.text && !intent.text) {
            intent.text = { kind: 'string', value: hints.text, exact: false };
          }
        }
        break;
      }
      case 'filter': {
        if (first?.kind === 'object') {
          const hasText = first.value.hasText;
          if (hasText?.kind === 'string') intent.hasText.push(hasText.value);
        }
        break;
      }
      case 'nth':
      case 'first':
      case 'last':
        intent.positional = true;
        break;
    }
  }
  return intent;
}
