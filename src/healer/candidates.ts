import type { Page } from '@playwright/test';
import { isStoredElement } from './dom-probe';
import type { HealIntent } from './intent';
import { buildLocator, renderSteps } from './render';
import type { ElementInfo, Replacement, ReplacementStep } from './types';

// Turns the element the ranker chose into a replacement locator, trying strategies in the
// framework's priority order — role, label, placeholder, test id, text, alt/title, stable CSS, then
// attribute-only XPath — and, when none of those is unique on its own, a relational locator scoped by
// the element's section heading. Never `.first()`, `.last()` or `.nth()`.
//
// Each candidate is verified by Playwright itself, not by the probe's approximations: it must match
// exactly one element, that element must be the one the ranker chose (identity, not lookalike), and
// it must be able to take the action.

export interface Candidate {
  strategy: string;
  steps: ReplacementStep[];
}

const UNSTABLE_ID = /\d{3,}|[a-f0-9]{8,}|^(?:ember|react|ng-|mat-|cdk-|radix-|headlessui-|:r)|__/i;
const UNSTABLE_CLASS =
  /\d{3,}|^(?:ng-|css-|sc-|jsx-|_|is-|has-)|active|selected|hover|focus|disabled|hidden|show|open|collapsed|ripple/i;
const STABLE_DATA = /^data-(?:test|test-id|qa|cy|automation|automation-id|e2e|id|name|action)$/;

function cssString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function xpathString(value: string): string {
  return value.includes('"') ? `'${value}'` : `"${value}"`;
}

const usable = (text: string, max = 80): boolean => text.length > 0 && text.length <= max;

export function candidatesFor(el: ElementInfo): Candidate[] {
  const list: Candidate[] = [];
  const push = (strategy: string, ...steps: ReplacementStep[]) => list.push({ strategy, steps });
  const name = el.name.trim();

  if (el.role && usable(name, 100)) {
    push('role', { method: 'getByRole', args: [el.role, { name, exact: true }] });
    push('role', { method: 'getByRole', args: [el.role, { name }] });
  }
  if (usable(el.label)) push('label', { method: 'getByLabel', args: [el.label, { exact: true }] });
  if (usable(el.placeholder)) {
    push('placeholder', { method: 'getByPlaceholder', args: [el.placeholder, { exact: true }] });
  }
  if (el.testId) push('testid', { method: 'getByTestId', args: [el.testId] });
  const text = el.ownText || (el.text.length <= 60 ? el.text : '');
  if (usable(text, 60)) push('text', { method: 'getByText', args: [text, { exact: true }] });
  if (usable(el.alt)) push('alt', { method: 'getByAltText', args: [el.alt, { exact: true }] });
  if (usable(el.title)) push('title', { method: 'getByTitle', args: [el.title, { exact: true }] });

  // Stable CSS.
  if (el.id && /^[A-Za-z][\w-]*$/.test(el.id) && !UNSTABLE_ID.test(el.id)) {
    push('css', { method: 'locator', args: [`#${el.id}`] });
  }
  if (el.nameAttr) push('css', { method: 'locator', args: [`${el.tag}[name="${cssString(el.nameAttr)}"]`] });
  for (const [attr, value] of Object.entries(el.dataAttrs)) {
    if (STABLE_DATA.test(attr) && value) {
      push('css', { method: 'locator', args: [`[${attr}="${cssString(value)}"]`] });
    }
  }
  const classes = el.classes.filter((c) => /^[A-Za-z][\w-]*$/.test(c) && !UNSTABLE_CLASS.test(c));
  if (classes.length) push('css', { method: 'locator', args: [`${el.tag}.${classes.slice(0, 3).join('.')}`] });

  // XPath, attributes only, as the last single-element resort.
  const xpathAttrs: string[] = [];
  if (el.ariaLabel) xpathAttrs.push(`@aria-label=${xpathString(el.ariaLabel)}`);
  if (el.type) xpathAttrs.push(`@type=${xpathString(el.type)}`);
  if (el.value) xpathAttrs.push(`@value=${xpathString(el.value)}`);
  if (xpathAttrs.length) {
    push('xpath', { method: 'locator', args: [`xpath=//${el.tag}[${xpathAttrs.join(' and ')}]`] });
  }

  // Relational: the element inside the one section whose heading names it. This is how repeated
  // controls ("Add To Cart" on every product card) get a unique, non-positional locator.
  const heading = el.container?.heading?.trim();
  if (heading && usable(heading, 100)) {
    const containerClasses = (el.container?.classes ?? []).filter(
      (c) => /^[A-Za-z][\w-]*$/.test(c) && !UNSTABLE_CLASS.test(c),
    );
    const containerSelector = containerClasses.length
      ? `${el.container!.tag}.${containerClasses.slice(0, 2).join('.')}`
      : el.container!.tag;
    const inner: ReplacementStep =
      el.role && usable(name, 100)
        ? { method: 'getByRole', args: [el.role, { name }] }
        : usable(text, 60)
          ? { method: 'getByText', args: [text, { exact: true }] }
          : { method: 'locator', args: [el.tag] };
    push(
      'relational',
      { method: 'locator', args: [containerSelector] },
      {
        method: 'filter',
        args: [{ has: { $locator: [{ method: 'getByRole', args: ['heading', { name: heading, exact: true }] }] } }],
      },
      inner,
    );
    push(
      'relational',
      { method: 'locator', args: [containerSelector] },
      { method: 'filter', args: [{ hasText: heading }] },
      inner,
    );
  }

  return list;
}

export interface VerifiedReplacement {
  replacement: Replacement;
  verification: string;
  tried: number;
}

/**
 * Returns the first candidate, in priority order, that Playwright resolves to exactly the chosen
 * element and that can take the action. Undefined when none does.
 */
export async function verifyCandidates(
  page: Page,
  elementIndex: number,
  candidates: Candidate[],
  intent: HealIntent,
): Promise<VerifiedReplacement | undefined> {
  let tried = 0;
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const expression = renderSteps(candidate.steps);
    if (seen.has(expression)) continue;
    seen.add(expression);
    tried += 1;
    try {
      const locator = buildLocator(page, candidate.steps);
      if ((await locator.count()) !== 1) continue;
      if (!(await locator.evaluate(isStoredElement, elementIndex))) continue;
      if (!intent.needs.fileInput) {
        if (!(await locator.isVisible())) continue;
        if (!(await locator.isEnabled())) continue;
      }
      if (intent.needs.editable && !(await locator.isEditable())) continue;
      return {
        replacement: { strategy: candidate.strategy, steps: candidate.steps, expression },
        verification:
          'passed — exactly one element matches, it is the element identified from the intent, ' +
          `and it is ${intent.needs.fileInput ? 'attached' : intent.needs.editable ? 'visible and editable' : 'visible and enabled'}`,
        tried,
      };
    } catch {
      // An invalid selector for this page (or a detached element) just disqualifies the candidate.
    }
  }
  return undefined;
}
