import { chainSignature, type ComponentIndexEntry } from './locator-ast';
import {
  componentClassNameForCase,
  screenComponentClassNameFromUrl,
  type ScreenAliases,
} from './naming';
import type { ComponentTargetReason, LocatorStep } from './types';

// Decides which component each screen of a recording belongs to. This is the whole of the
// "reuse before you create" rule, kept pure and free of file IO so the judgment can be tested
// directly — converter.ts supplies the scanned index and writes whatever this returns.
//
// The ordering below is deliberate. Content is checked before names because a component that
// already declares every locator a screen touches demonstrably owns that screen, whatever it
// happens to be called; a name match is the weaker signal and only decides the cases content can't.
// Both are exact — there is no similarity threshold anywhere in this module, because a fuzzy match
// here would silently graft one screen's locators onto an unrelated component.

export interface ScreenInput {
  url: string;
  /** Distinct locator chains this screen touches, in first-seen order. */
  chains: LocatorStep[][];
}

export interface ComponentTarget {
  className: string;
  reason: ComponentTargetReason;
  /** The indexed component this target reuses; absent when the component is being created. */
  existing?: ComponentIndexEntry;
  /** Screen URLs routed here, in order. Several screens can share one component. */
  urls: string[];
}

export interface OverlapReport {
  /** The component this screen was routed to. */
  className: string;
  /** A different component that already declares some — but not all — of the same chains. */
  otherClassName: string;
  otherFilePath: string;
  /**
   * The shared locators, identified by chain rather than by name. The two components will often
   * have given the same element different names (`noProductsInYourCartHeading` in one,
   * `emptyCartHeading` in the other), so a report carrying only the other component's names would
   * describe one duplicated element as two — and attribute names to the routed component that it
   * does not have. The caller resolves each signature back to its own property name.
   */
  sharedChains: { signature: string; otherPropertyName: string }[];
}

export interface ResolvedComponents {
  /** One entry per distinct component, in the order its first screen appeared. */
  targets: ComponentTarget[];
  /** Parallel to the screens passed in: which target each screen was routed to. */
  targetByScreen: ComponentTarget[];
  overlaps: OverlapReport[];
}

export interface ResolveComponentTargetsOptions {
  /**
   * False -> every screen routes to one component named after the case, exactly as conversions
   * behaved before components became reusable. The CLI escape hatch for a screen whose reuse the
   * rules below get wrong.
   */
  reuse?: boolean;
  /**
   * URL segment -> screen name, from src/pom/screens.json. Applied wherever a screen's component
   * name is derived from its URL, so an aliased screen is both found and created under its alias.
   */
  screenAliases?: ScreenAliases;
}

/**
 * Routes each screen of a recording to the component that should own it.
 *
 * Per screen, first match wins:
 *  1. `reused-content` — an indexed component already declares *every* chain this screen touches.
 *                        The screen's own component is preferred when several do, and a case-named
 *                        component never claims a screen that has a name of its own (see
 *                        findContentOwner).
 *  2. `reused-screen`  — a component named after this screen's URL already exists.
 *  3. `new-screen`     — no owner exists, but the URL names a screen; create that component so the
 *                        next case recording the same screen lands on it instead of duplicating it.
 *  4. `new-case`       — the URL carries no screen identity at all; fall back to a component named
 *                        after the case, which is where every conversion used to land.
 */
export function resolveComponentTargets(
  screens: ScreenInput[],
  index: ComponentIndexEntry[],
  caseTitle: string,
  options: ResolveComponentTargetsOptions = {},
): ResolvedComponents {
  const caseClassName = componentClassNameForCase(caseTitle);
  const targets: ComponentTarget[] = [];
  const targetByScreen: ComponentTarget[] = [];
  const overlaps: OverlapReport[] = [];
  const byClassName = new Map<string, ComponentTarget>();

  // Two screens resolving to the same class share one target rather than each producing their own
  // — that is what lets a case whose flow re-enters a screen keep one component for it.
  const take = (
    className: string,
    reason: ComponentTargetReason,
    existing: ComponentIndexEntry | undefined,
    url: string,
  ): ComponentTarget => {
    const found = byClassName.get(className);
    if (found) {
      found.urls.push(url);
      return found;
    }
    const target: ComponentTarget = { className, reason, existing, urls: [url] };
    byClassName.set(className, target);
    targets.push(target);
    return target;
  };

  for (const screen of screens) {
    const signatures = screen.chains.map(chainSignature);

    if (options.reuse === false) {
      targetByScreen.push(
        take(caseClassName, 'new-case', findByName(index, caseClassName), screen.url),
      );
      continue;
    }

    const screenClassName = screenComponentClassNameFromUrl(screen.url, options.screenAliases);
    const owner = findContentOwner(index, signatures, screenClassName, options.screenAliases);
    const screenMatch = screenClassName ? findByName(index, screenClassName) : undefined;

    let target: ComponentTarget;
    if (owner) {
      target = take(owner.className, 'reused-content', owner, screen.url);
    } else if (screenMatch) {
      target = take(screenMatch.className, 'reused-screen', screenMatch, screen.url);
    } else if (screenClassName) {
      target = take(screenClassName, 'new-screen', undefined, screen.url);
    } else {
      target = take(caseClassName, 'new-case', findByName(index, caseClassName), screen.url);
    }
    targetByScreen.push(target);

    overlaps.push(...partialOverlaps(index, signatures, target.className));
  }

  return { targets, targetByScreen, overlaps };
}

function findByName(
  index: ComponentIndexEntry[],
  className: string,
): ComponentIndexEntry | undefined {
  return index.find((entry) => entry.className === className);
}

// "Owns this screen" means declares every one of its chains — nothing weaker. A component holding
// most of them is a partial overlap, reported for a human to extract rather than silently treated
// as the owner and then grown by the locators it was missing.
//
// Two refinements, both about components from before screens were split:
//  - When several components declare every chain, the one named after this screen wins, instead of
//    whichever file happens to sort first.
//  - A *case-named* component — one whose own open() goes to a screen it is not named after, like
//    UserAddsProductToCartComponent opening the dashboard — is passed over for a screen that has a
//    name of its own. Those components hold every screen their case visited, so their declaring a
//    screen's locators says nothing about owning it; letting them claim it would keep growing a
//    per-case component with methods for the cart or the order confirmation. A screen component
//    (DashboardComponent, still free to own the shared header) and a component whose open() names
//    no fixed screen (LoginComponent) can still own any screen, exactly as before.
function findContentOwner(
  index: ComponentIndexEntry[],
  signatures: string[],
  screenClassName: string | undefined,
  screenAliases: ScreenAliases | undefined,
): ComponentIndexEntry | undefined {
  if (signatures.length === 0) return undefined;
  const owners = index.filter((entry) =>
    signatures.every((signature) => entry.chainsBySignature.has(signature)),
  );
  const ownScreen = owners.find((entry) => entry.className === screenClassName);
  if (ownScreen) return ownScreen;
  if (!screenClassName) return owners[0];
  return owners.find((entry) => !isCaseNamedForAnotherScreen(entry, screenAliases));
}

function isCaseNamedForAnotherScreen(
  entry: ComponentIndexEntry,
  screenAliases: ScreenAliases | undefined,
): boolean {
  const url = entry.openMethod?.url;
  if (!url) return false;
  const opensScreen = screenComponentClassNameFromUrl(url, screenAliases);
  return opensScreen !== undefined && opensScreen !== entry.className;
}

// Chains this screen shares with a component other than the one it was routed to. Surfaced so the
// duplication is reported at the moment it is created, while the recording that caused it is still
// in front of the user, instead of accumulating as info findings in a dedup report nobody reads.
function partialOverlaps(
  index: ComponentIndexEntry[],
  signatures: string[],
  routedClassName: string,
): OverlapReport[] {
  const reports: OverlapReport[] = [];
  for (const entry of index) {
    if (entry.className === routedClassName) continue;
    const shared = signatures
      .map((signature) => ({
        signature,
        otherPropertyName: entry.chainsBySignature.get(signature),
      }))
      .filter(
        (pair): pair is { signature: string; otherPropertyName: string } =>
          !!pair.otherPropertyName,
      );
    if (shared.length === 0) continue;
    reports.push({
      className: routedClassName,
      otherClassName: entry.className,
      otherFilePath: entry.filePath,
      sharedChains: shared,
    });
  }
  return reports;
}
