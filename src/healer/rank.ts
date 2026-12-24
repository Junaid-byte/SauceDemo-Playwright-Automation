import type { HealIntent, TextMatcher } from './intent';
import { splitWords } from './intent';
import type { CandidateSummary, ElementInfo } from './types';

// Scores the live page's elements against the intent and decides, conservatively, whether exactly
// one of them is the element the broken locator meant. Pure, so the decision rules are unit-tested
// without a browser.
//
// A match needs (a) a high enough score, (b) at least one *strong* signal — a name, label,
// placeholder, test id, id or a remembered fingerprint that agrees — never structure alone, and
// (c) a clear lead over the runner-up. Anything less is AMBIGUOUS or UNRESOLVED: the engine reports
// and leaves the test to fail, rather than act on an element it is not sure about.

export interface Scored {
  element: ElementInfo;
  score: number;
  strong: boolean;
  evidence: string[];
}

export interface RankResult {
  decision: 'MATCH' | 'AMBIGUOUS' | 'UNRESOLVED';
  best?: Scored;
  runnerUp?: Scored;
  ranked: Scored[];
  reason: string;
}

export interface RankOptions {
  threshold?: number;
  margin?: number;
}

export const DEFAULT_THRESHOLD = 6;
export const DEFAULT_MARGIN = 2;

export function normalize(text: string | undefined): string {
  return (text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** 0..1 similarity of two short texts: equality, containment, then shared words. */
export function similarity(a: string | undefined, b: string | undefined): number {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const shorter = na.length < nb.length ? na : nb;
  const longer = na.length < nb.length ? nb : na;
  if (` ${longer} `.includes(` ${shorter} `)) return 0.55 + 0.35 * (shorter.length / longer.length);
  const ta = new Set(na.split(' '));
  const tb = new Set(nb.split(' '));
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared += 1;
  return shared === 0 ? 0 : (0.7 * shared) / new Set([...ta, ...tb]).size;
}

export function matcherSimilarity(matcher: TextMatcher | undefined, value: string): number {
  if (!matcher || !value) return 0;
  if (matcher.kind === 'regex') {
    try {
      return new RegExp(matcher.source, matcher.flags).test(value) ? 1 : 0;
    } catch {
      return 0;
    }
  }
  return similarity(matcher.value, value);
}

function tokenOverlap(wanted: string[], haystack: string): number {
  if (wanted.length === 0) return 0;
  const words = new Set(splitWords(haystack));
  return wanted.filter((w) => words.has(w)).length / wanted.length;
}

function compatible(intent: HealIntent, el: ElementInfo): boolean {
  if (intent.needs.fileInput) return el.fileInput;
  if (!el.visible) return false;
  if (intent.needs.editable && !el.editable) return false;
  if (intent.needs.checkable && !el.checkable) return false;
  if (intent.needs.selectable && !el.selectable) return false;
  // Clicking/typing into a disabled control is not something a new selector can fix.
  return el.enabled;
}

export function scoreElement(intent: HealIntent, el: ElementInfo): Scored | undefined {
  if (!compatible(intent, el)) return undefined;
  let score = 0;
  let strong = false;
  const evidence: string[] = [];
  const add = (points: number, why: string, isStrong = false) => {
    if (points === 0) return;
    score += points;
    evidence.push(`${points > 0 ? '+' : ''}${points.toFixed(1)} ${why}`);
    if (isStrong) strong = true;
  };

  // Role.
  if (intent.role) {
    if (el.role === intent.role) add(3, `role ${el.role}`);
    else add(-2, `role ${el.role || el.tag} is not ${intent.role}`);
  } else if (intent.propertyRole && el.role === intent.propertyRole) {
    add(1.5, `role ${el.role} fits the property name`);
  }

  // Name / visible text: the strongest semantic evidence.
  const nameMatcher =
    intent.name ?? intent.text ?? intent.label ?? intent.placeholder ?? intent.alt ?? intent.title;
  if (nameMatcher) {
    const sim = Math.max(
      matcherSimilarity(nameMatcher, el.name),
      matcherSimilarity(nameMatcher, el.ownText),
      el.text.length <= 120 ? matcherSimilarity(nameMatcher, el.text) : 0,
      matcherSimilarity(nameMatcher, el.label),
      matcherSimilarity(nameMatcher, el.placeholder),
      matcherSimilarity(nameMatcher, el.value),
    );
    if (sim > 0) add(6 * sim, `name/text similarity ${sim.toFixed(2)}`, sim >= 0.6);
  }
  if (intent.placeholder) {
    const sim = matcherSimilarity(intent.placeholder, el.placeholder);
    if (sim > 0) add(4 * sim, `placeholder similarity ${sim.toFixed(2)}`, sim >= 0.6);
  }
  if (intent.label) {
    const sim = matcherSimilarity(intent.label, el.label);
    if (sim > 0) add(4 * sim, `label similarity ${sim.toFixed(2)}`, sim >= 0.6);
  }
  if (intent.testId && el.testId === intent.testId) add(6, 'same test id', true);
  if (intent.alt) add(3 * matcherSimilarity(intent.alt, el.alt), 'alt text');
  if (intent.title) add(3 * matcherSimilarity(intent.title, el.title), 'title');

  // CSS / XPath hints from the old selector.
  const css = intent.css;
  if (css) {
    if (css.id) {
      if (el.id === css.id) add(6, 'same id', true);
      else {
        const idWords = splitWords(css.id).filter((w) => w.length > 1);
        add(2 * tokenOverlap(idWords, el.id), 'id shares words with the old id');
        add(
          2 * tokenOverlap(idWords, `${el.name} ${el.nameAttr} ${el.placeholder}`),
          'old id words appear in its name',
        );
      }
    }
    if (css.tag && css.tag === el.tag) add(1, `tag ${el.tag}`);
    const sharedClasses = css.classes.filter((c) => el.classes.includes(c)).length;
    add(Math.min(sharedClasses, 3), `${sharedClasses} shared class(es)`);
    for (const [attr, value] of Object.entries(css.attrs)) {
      const actual =
        attr === 'name'
          ? el.nameAttr
          : attr === 'placeholder'
            ? el.placeholder
            : attr === 'type'
              ? el.type
              : attr === 'aria-label'
                ? el.ariaLabel
                : attr === 'data-testid'
                  ? el.testId
                  : (el.dataAttrs[attr] ?? '');
      if (value && actual === value) {
        const isStrong = attr === 'name' || attr.startsWith('data-') || attr === 'aria-label';
        add(attr === 'type' ? 1 : 3, `same ${attr}`, isStrong);
      }
    }
  }

  for (const text of intent.hasText) {
    const where = `${el.text} ${el.container?.heading ?? ''}`;
    if (normalize(where).includes(normalize(text))) add(2, `contains "${text}"`);
  }

  // The POM property's own name: `checkoutButton` says what it is for.
  if (intent.propertyTokens.length) {
    const own = `${el.name} ${el.ownText} ${el.id} ${el.nameAttr} ${el.placeholder} ${el.label} ${el.testId}`;
    const ratio = tokenOverlap(intent.propertyTokens, own);
    if (ratio > 0) add(4 * ratio, `property name words match (${ratio.toFixed(2)})`, ratio >= 0.67);
    const ctx = tokenOverlap(intent.propertyTokens, el.container?.heading ?? '');
    if (ctx > 0) add(2 * ctx, 'property name words match its section heading');
  }

  // What the element looked like when this locator last worked.
  const fp = intent.fingerprint;
  if (fp) {
    if (fp.tag === el.tag) add(1, 'fingerprint tag');
    if (fp.role && fp.role === el.role) add(2, 'fingerprint role');
    const nameSim = similarity(fp.name || fp.text, el.name || el.text);
    if (nameSim > 0) add(5 * nameSim, `fingerprint name ${nameSim.toFixed(2)}`, nameSim >= 0.8);
    if (fp.id && fp.id === el.id) add(3, 'fingerprint id', true);
    if (fp.nameAttr && fp.nameAttr === el.nameAttr) add(2, 'fingerprint name attribute');
    if (fp.placeholder && fp.placeholder === el.placeholder) add(2, 'fingerprint placeholder');
    if (fp.testId && fp.testId === el.testId) add(4, 'fingerprint test id', true);
    if (fp.container?.heading) {
      const sim = similarity(fp.container.heading, el.container?.heading);
      if (sim > 0) add(4 * sim, `fingerprint section "${fp.container.heading}"`);
    }
    if (fp.siblingText) add(similarity(fp.siblingText, el.siblingText), 'fingerprint neighbours');
    const sharedClasses = fp.classes.filter((c) => el.classes.includes(c)).length;
    add(Math.min(sharedClasses * 0.5, 2), 'fingerprint classes');
  }

  return { element: el, score: Math.round(score * 100) / 100, strong, evidence };
}

export function rankCandidates(
  intent: HealIntent,
  elements: ElementInfo[],
  options: RankOptions = {},
): RankResult {
  const threshold = options.threshold ?? DEFAULT_THRESHOLD;
  const margin = options.margin ?? DEFAULT_MARGIN;
  const ranked = elements
    .map((el) => scoreElement(intent, el))
    .filter((s): s is Scored => s !== undefined)
    .sort((a, b) => b.score - a.score);
  const [best, runnerUp] = ranked;

  if (!best) {
    return { decision: 'UNRESOLVED', ranked, reason: 'no visible element can take this action' };
  }
  if (best.score < threshold || !best.strong) {
    return {
      decision: 'UNRESOLVED',
      best,
      runnerUp,
      ranked,
      reason:
        `no element matches the intended one with enough confidence (best score ${best.score}` +
        `${best.strong ? '' : ', no name/label/id/fingerprint agreement'})`,
    };
  }
  if (runnerUp && best.score - runnerUp.score < margin) {
    return {
      decision: 'AMBIGUOUS',
      best,
      runnerUp,
      ranked,
      reason:
        `${describe(best.element)} (${best.score}) and ${describe(runnerUp.element)} ` +
        `(${runnerUp.score}) fit the intent almost equally`,
    };
  }
  return {
    decision: 'MATCH',
    best,
    runnerUp,
    ranked,
    reason: `${describe(best.element)} scored ${best.score}${runnerUp ? `, next best ${runnerUp.score}` : ''}`,
  };
}

export function describe(el: ElementInfo): string {
  const name = el.name || el.text;
  return `<${el.tag}${el.role ? ` role=${el.role}` : ''}${name ? ` "${name.slice(0, 50)}"` : ''}>`;
}

export function summarize(scored: Scored[], limit = 5): CandidateSummary[] {
  return scored.slice(0, limit).map((s) => ({
    score: s.score,
    evidence: s.evidence,
    tag: s.element.tag,
    role: s.element.role,
    name: s.element.name.slice(0, 80),
    text: s.element.text.slice(0, 80),
    id: s.element.id,
    container: s.element.container?.heading || undefined,
  }));
}
