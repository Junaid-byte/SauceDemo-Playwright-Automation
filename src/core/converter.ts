import ts from 'typescript';
import prettier from 'prettier';
import { parseRecording } from './parser';
import {
  actionMethodDoc,
  assertionMethodDoc,
  componentWorkflowDoc,
  locatorDoc,
  navigationMethodDoc,
  openMethodDoc,
} from './doc-comments';
import {
  assertionMethodName,
  locatorPropertyNameFromChain,
  methodNameForTerminalAction,
  pageObjectClassNameForCase,
  pageObjectClassNameFromUrl,
  splitWords,
  testTitleForCase,
  toCamelCase,
  toParameterName,
  toPascalCase,
  toSlug,
  uniqueName,
  type ScreenAliases,
} from './naming';
import {
  exists,
  latestByMtime,
  listFiles,
  readJson,
  readTextFile,
  writeJson,
  writeTextFileIfChanged,
} from './file-utils';
import {
  buildImportRegistry,
  collectRequiredImports,
  ensureImports,
  renderImportBlock,
  specifierFor,
} from './imports';
import {
  chainSignature,
  existingLocatorChainsByName,
  scanComponentLocatorIndex,
} from './locator-ast';
import { assertSafeToRegenerate, hashGeneratedFiles } from './generated-files';
import {
  findReusableLocator,
  methodShapesByName,
  MethodNamer,
  PARAMETERIZABLE_KINDS,
  stepsSignature,
  type PriorMemberNames,
} from './member-identity';
import {
  resolveComponentTargets,
  type ComponentTarget,
  type OverlapReport,
} from './component-registry';
import {
  automationRoot,
  componentPath,
  componentsFixturePath,
  modelPath,
  modelsDir,
  pageObjectPath,
  screenAliasesPath,
  specPath,
  testDataUtilsPath,
  toRepoRelative,
} from './paths';
import { reviewLockWaitMs } from './review-config';
import { siteForUrl } from './sites';
import { acquireFileLocks } from '../agents/file-lock';
import type {
  ActionKind,
  CredentialRole,
  LiteralArg,
  LocatorStep,
  LocatorStrategy,
  PomComponentCall,
  PomComponentModel,
  PomLocatorModel,
  PomMethodModel,
  PomMethodParam,
  PomModel,
  PomPageModel,
  RecordedAction,
  TestCredentials,
} from './types';

export interface ConvertRecordingParams {
  recordingPath: string;
  caseSlug: string;
  caseTitle?: string;
  // Defaults to true: the generated spec logs in through LoginPage before running the recorded
  // flow. Set false (CLI `--unauthenticated` / `--public`) only for flows that must run logged
  // out — a login screen, a registration flow, a public landing page.
  authenticated?: boolean;
  // The exact username/password used to headlessly authenticate this recording session (from
  // `npm run flow --user <profile>`, resolved via local.config.json — see flow.ts). When present
  // and `authenticated` is true, writeSpecFile embeds these as a literal `testCredentials` constant
  // instead of destructuring the runtime fixture, so the generated spec logs in as the exact
  // account that was used to record it. Unused when the recorded flow fills its own login form
  // (that value wins instead — see `resolveCredentialParams`) or when the case is unauthenticated.
  recordedCredentials?: TestCredentials;
  // Defaults to true: each screen the recording visits is routed to the component that already
  // owns it, and a screen with no owner gets a component named after the screen so the next case
  // to record it reuses that one. Set false (CLI `--case-component`) to put every locator in a
  // single component named after the case, the way conversions behaved before components became
  // reusable — the escape hatch for a screen whose reuse the resolver gets wrong.
  reuseComponents?: boolean;
  // Defaults to false: a page object or spec that was edited after it was generated is left alone
  // and the conversion fails before writing anything (see generated-files.ts). CLI `--overwrite`.
  overwrite?: boolean;
}

export interface GeneratedFile {
  filePath: string;
  status: 'created' | 'updated' | 'unchanged';
}

export interface ConvertRecordingResult {
  model: PomModel;
  modelPath: string;
  generatedFiles: GeneratedFile[];
  /** Something is missing or doubtful in the output and needs a person to look at it. */
  warnings: string[];
  /** What the conversion decided. Nothing to act on. */
  notes: string[];
}

interface PageSegment {
  url: string;
  /**
   * How the flow reached this screen: an explicit `page.goto` the workflow must replay, or a
   * navigation an earlier action caused (a click, a redirect), marked in the recording by a
   * `waitForURL`/`toHaveURL` boundary. Replaying the action replays the navigation, so a
   * `navigation` segment adds no call of its own.
   */
  entry: 'goto' | 'navigation';
  actions: RecordedAction[];
}

export async function convertRecording(
  params: ConvertRecordingParams,
): Promise<ConvertRecordingResult> {
  const warnings: string[] = [];
  const notes: string[] = [];
  const source = await readTextFile(params.recordingPath);
  const parsed = parseRecording(source, params.recordingPath);

  if (parsed.testBlocks.length === 0) {
    throw new Error(`No test(...) blocks found in recording ${params.recordingPath}`);
  }

  const firstBlock = parsed.testBlocks[0]!;
  const caseTitle = params.caseTitle ?? firstBlock.title;
  const wantedSlug = toSlug(caseTitle);
  const matched = parsed.testBlocks.find((block) => toSlug(block.title) === wantedSlug);
  const testBlock = matched ?? firstBlock;
  if (!matched && parsed.testBlocks.length > 1) {
    warnings.push(
      `Multiple recorded test blocks found; none matched "${caseTitle}" — used the first ` +
        `("${testBlock.title}"). Pass a matching --case title to disambiguate.`,
    );
  }

  const segments = segmentByNavigation(testBlock.actions);
  if (segments.length === 0) {
    throw new Error(
      `Recording ${params.recordingPath} has no page.goto(...) navigation to anchor a page object.`,
    );
  }

  // The first screen's host decides it, so a saved recording converts into the right site's folder
  // without having to be told which one it came from.
  const site = (await siteForUrl(segments[0]!.url))?.name;

  await assertSafeToRegenerate({
    caseSlug: params.caseSlug,
    caseTitle,
    site,
    overwrite: params.overwrite,
  });

  warnDroppedStatements(testBlock.actions, warnings);

  const generatedFiles: GeneratedFile[] = [];
  const built = await buildComponentsForCase(
    params.caseSlug,
    caseTitle,
    segments,
    params.reuseComponents ?? true,
    site,
    warnings,
  );
  const components: PomComponentModel[] = built.components;
  const allCalls: PomComponentCall[] = built.calls;
  const allCallParamNames: string[][] = built.callParamNames;
  const allCallCredentialRoles: (CredentialRole | undefined)[][] = built.callParamCredentialRoles;
  generatedFiles.push(...built.files);

  // Page-level params mirror each component method's own param names (matching the existing
  // submitValidCredentials(email, password) -> loginComponent.login(email, password) convention),
  // de-duplicated across all components involved in this case. credentialRole rides along so
  // writeSpecFile can tell which params, if any, must be sourced from the testCredentials fixture
  // instead of the value typed during recording.
  const usedPageParamNames = new Set<string>();
  const pageParams: PomMethodParam[] = [];
  const renderedCallParamNames: string[][] = [];
  for (let i = 0; i < allCalls.length; i += 1) {
    const call = allCalls[i]!;
    const rawNames = allCallParamNames[i] ?? [];
    const rawRoles = allCallCredentialRoles[i] ?? [];
    const finalNames: string[] = [];
    for (let j = 0; j < rawNames.length; j += 1) {
      const unique = uniqueName(rawNames[j]!, usedPageParamNames);
      usedPageParamNames.add(unique);
      finalNames.push(unique);
      const sampleValue = call.args[j];
      if (sampleValue) {
        pageParams.push({
          name: unique,
          type: 'string',
          sampleValue,
          credentialRole: rawRoles[j],
        });
      }
    }
    renderedCallParamNames.push(finalNames);
  }

  const pageClassName = pageObjectClassNameForCase(caseTitle);
  const page: PomPageModel = {
    className: pageClassName,
    filePath: pageObjectPath(pageClassName, site),
    workflowMethodName: toCamelCase(caseTitle),
    params: pageParams,
    calls: allCalls,
    // Only nag about a missing outcome check when the recording genuinely captured no assertions —
    // across every component the case drives, not just the first.
    needsOutcomeTodo: !components.some((component) =>
      component.methods.some((method) => method.steps.some((step) => step.kind === 'expect')),
    ),
  };

  // Resolved before any file is written: a recorded flow whose credential fields can't be safely
  // paired must fail the whole convert, not leave a spec with the wrong field's value written in
  // next to an otherwise-clean page object/component.
  const credentialParams = resolveCredentialParams(caseTitle, params.caseSlug, page.params);
  const needsExistingAccount =
    EXISTING_ACCOUNT_TITLE.test(caseTitle) ||
    testBlock.actions.some(
      (action) => action.kind === 'expect' && EXISTING_ACCOUNT_MESSAGE.test(action.rawText),
    );

  // Component first (written by buildCaseComponent above), then the page object that constructs it,
  // then the spec that constructs the page object. buildImportRegistry resolves symbols by scanning
  // what is on disk, so each stage has to exist before the next one scans for it.
  generatedFiles.push(
    await withFileLock(page.filePath, () =>
      writePageObjectFile(components, page, renderedCallParamNames, caseTitle, site, warnings),
    ),
  );
  generatedFiles.push(
    await withFileLock(specPath(params.caseSlug), () =>
      writeSpecFile(
        params.caseSlug,
        caseTitle,
        page,
        site,
        params.authenticated ?? true,
        credentialParams,
        params.recordedCredentials,
        needsExistingAccount,
        notes,
      ),
    ),
  );

  notes.push(routingNote(built));
  reportOverlaps(built, warnings, notes);

  const model: PomModel = {
    modelVersion: 4,
    caseSlug: params.caseSlug,
    caseTitle,
    ...(site ? { site } : {}),
    sourceRecordingPath: params.recordingPath,
    generatedAt: new Date().toISOString(),
    components,
    page,
    specFilePath: specPath(params.caseSlug),
    generatedHashes: await hashGeneratedFiles([page.filePath, specPath(params.caseSlug)]),
    warnings,
  };

  const outModelPath = modelPath(params.caseSlug);
  await writeJson(outModelPath, model);

  return { model, modelPath: outModelPath, generatedFiles, warnings, notes };
}

// Which component each screen's locators went to. Purely informational: a reuse and a creation are
// both the pipeline working as intended.
function routingNote(built: BuiltComponents): string {
  const describe = (target: ComponentTarget): string => {
    switch (target.reason) {
      case 'reused-content':
        return `reused ${target.className} (it already declares every locator this flow touches)`;
      case 'reused-screen':
        return `reused ${target.className} (the component that already owns this screen)`;
      case 'new-screen':
        return `created ${target.className} for this screen, reusable by later cases`;
      case 'new-case':
        // Two different causes reach this reason, and blaming the URL for a flag the caller passed
        // would send them looking for a routing bug that isn't there.
        return built.reuse
          ? `created ${target.className} from the case title (the URL names no screen to own it)`
          : `put every locator in ${target.className}, named from the case title (--case-component)`;
      default:
        return `targeted ${target.className}`;
    }
  };
  return `Locators: ${built.targets.map(describe).join('; ')}.`;
}

// Locators a routed component shares with other components, split by whether this run added them.
// One it just added is new duplication, worth a warning while the recording is still in front of
// the user. One that was already there is not something this recording did: warning about it would
// repeat the same list on every case that touches the screen, so it gets a single pointer to dedup.
//
// Aggregated per routed component, then per locator. Reporting each (component, other component)
// pair on its own line produces a line per existing component that happens to declare a common
// element, which buries the finding it is trying to make.
function reportOverlaps(built: BuiltComponents, warnings: string[], notes: string[]): void {
  // Each shared chain is resolved back to *this* component's name for it, because two components
  // routinely name the same element differently. Reporting the other side's names would both
  // double-count one element and attribute properties to a component that has no such property.
  const ownNameBySignature = new Map<string, string>();
  for (const component of built.components) {
    for (const locator of component.locators) {
      if (locator.chain) {
        ownNameBySignature.set(
          `${component.className}\u0000${chainSignature(locator.chain)}`,
          locator.propertyName,
        );
      }
    }
  }

  const addedByClass = new Map<string, Map<string, Set<string>>>();
  const alreadyShared = new Set<string>();
  for (const overlap of built.overlaps) {
    for (const shared of overlap.sharedChains) {
      const key = `${overlap.className}\u0000${shared.signature}`;
      if (!built.addedChains.has(key)) {
        alreadyShared.add(key);
        continue;
      }
      const ownName = ownNameBySignature.get(key) ?? shared.otherPropertyName;
      const perLocator = addedByClass.get(overlap.className) ?? new Map<string, Set<string>>();
      addedByClass.set(overlap.className, perLocator);
      const owners = perLocator.get(ownName) ?? new Set<string>();
      owners.add(overlap.otherClassName);
      perLocator.set(ownName, owners);
    }
  }

  for (const [className, perLocator] of addedByClass) {
    const described = [...perLocator].map(
      ([propertyName, owners]) => `${propertyName} (also in ${[...owners].join(', ')})`,
    );
    warnings.push(
      `This run added ${perLocator.size} locator(s) to ${className} that other components already ` +
        `declare: ${described.join('; ')}. If they are the same element, keep it on the component ` +
        'that owns the screen; the dedup report lists each one for dedup-guardian.',
    );
  }
  if (alreadyShared.size > 0) {
    notes.push(
      `${alreadyShared.size} locator(s) this flow uses were already declared in more than one ` +
        'component before this run; see the dedup report.',
    );
  }
}

export async function findLatestModel(): Promise<string | undefined> {
  return latestByMtime(await listFiles(modelsDir(), '.model.json'));
}

// One segment per screen the recording visits. Codegen writes `page.goto` only for an address-bar
// navigation; a screen reached by clicking is invisible to it, so the recorder marks each such change
// with a `page.waitForURL(...)` boundary (see navigation-journal.ts), and a person can add the same
// marker by hand. Both start a segment. Without boundaries a whole recording is one segment — which
// is how every screen of a flow used to end up in the first screen's component.
function segmentByNavigation(actions: RecordedAction[]): PageSegment[] {
  const segments: PageSegment[] = [];
  let current: PageSegment | undefined;
  for (const action of actions) {
    if (action.kind === 'goto' || action.kind === 'navigate') {
      const urlArg = action.actionArgs[0];
      const url = urlArg && urlArg.kind === 'string' ? urlArg.value : undefined;
      if (!url) continue;
      // A boundary before the first goto has no screen to leave; one naming the screen the flow is
      // already on (a hand-added duplicate) changes nothing.
      if (action.kind === 'navigate' && (!current || current.url === url)) continue;
      current = { url, entry: action.kind === 'goto' ? 'goto' : 'navigation', actions: [] };
      segments.push(current);
      continue;
    }
    if (current) current.actions.push(action);
  }
  return segments;
}

const FIELD_ACTION_KINDS = new Set<ActionKind>([
  'fill',
  'type',
  'selectOption',
  'press',
  'check',
  'uncheck',
]);

// Codegen emits click() immediately before fill()/selectOption()/etc. on the same locator purely
// to establish focus, and sometimes emits several identical repeated clicks in a row (e.g. while
// waiting on a slow page). Left as-is, the focus click would close a method group one action too
// early — shifting every field's fill onto the *next* field's method — and the repeats would
// each become their own redundant method. Both are recorder noise, not distinct user intent, so
// both are stripped before grouping.
//
// Two more kinds of noise come from typing: a lone lock/modifier key (NumLock, CapsLock, Shift...)
// changes nothing on the page but splits the typing around it into two fills, and a fill that the
// next fill on the same field overwrites never reaches the end state. Left in, a field typed as
// 'User@', NumLock, 'User@456' becomes two parameters with different values, which reads as two
// different passwords.
const NO_OP_KEYS = new Set([
  'NumLock',
  'CapsLock',
  'ScrollLock',
  'Shift',
  'Control',
  'Alt',
  'AltGraph',
  'Meta',
]);

function isNoOpKeyPress(action: RecordedAction): boolean {
  const key = action.actionArgs[0];
  return action.kind === 'press' && key?.kind === 'string' && NO_OP_KEYS.has(key.value);
}

function stripRecorderNoise(recorded: RecordedAction[]): RecordedAction[] {
  const actions = recorded.filter((action) => !isNoOpKeyPress(action));
  const result: RecordedAction[] = [];
  for (let i = 0; i < actions.length; i += 1) {
    const action = actions[i]!;
    const next = actions[i + 1];

    const isOverwrittenFill =
      action.kind === 'fill' &&
      next?.kind === 'fill' &&
      JSON.stringify(action.locatorChain) === JSON.stringify(next.locatorChain);
    if (isOverwrittenFill) continue;

    const isFocusClick =
      action.kind === 'click' &&
      !!next &&
      FIELD_ACTION_KINDS.has(next.kind) &&
      JSON.stringify(action.locatorChain) === JSON.stringify(next.locatorChain);
    if (isFocusClick) continue;

    const previous = result[result.length - 1];
    const isRepeatOfPrevious = !!previous && isSameAction(previous, action);
    if (isRepeatOfPrevious) continue;

    result.push(action);
  }
  return result;
}

function isSameAction(a: RecordedAction, b: RecordedAction): boolean {
  return (
    a.kind === b.kind &&
    JSON.stringify(a.locatorChain) === JSON.stringify(b.locatorChain) &&
    JSON.stringify(a.actionArgs) === JSON.stringify(b.actionArgs)
  );
}

type MethodUnit =
  { kind: 'action'; actions: RecordedAction[] } | { kind: 'assert'; actions: RecordedAction[] };

// Every click closes the current action group (inclusive); other actions accumulate — reproduces
// the pom-architect agent's fill(Username) -> fill(Password) -> click(Sign in) => one login(...)
// example. Consecutive assertions form their own unit, so a recorded run of expects becomes one
// assert method on the page object instead of being discarded.
function groupIntoUnits(actions: RecordedAction[]): MethodUnit[] {
  const cleaned = stripRecorderNoise(actions);
  const units: MethodUnit[] = [];
  let pendingActions: RecordedAction[] = [];
  let pendingAsserts: RecordedAction[] = [];

  const flushActions = (): void => {
    if (pendingActions.length === 0) return;
    units.push({ kind: 'action', actions: pendingActions });
    pendingActions = [];
  };
  const flushAsserts = (): void => {
    if (pendingAsserts.length === 0) return;
    units.push({ kind: 'assert', actions: pendingAsserts });
    pendingAsserts = [];
  };

  for (const action of cleaned) {
    if (action.kind === 'unknown') continue;
    if (action.kind === 'expect') {
      // An assertion whose locator chain the parser couldn't represent (e.g. `.filter(...)`) has
      // nothing to bind to a page-object property; warnDroppedStatements already surfaced it.
      if (action.locatorChain.length === 0 || !action.matcher) continue;
      flushActions();
      pendingAsserts.push(action);
      continue;
    }
    flushAsserts();
    pendingActions.push(action);
    if (action.kind === 'click') flushActions();
  }

  flushAsserts();
  flushActions();
  return units;
}

// Statements the parser couldn't model become `unknown` and vanish from the generated POM. That
// silence is how a recorded navigation click can disappear and leave a test that never leaves the
// first screen, so surface every drop instead.
//
// The chained locator shapes codegen actually emits — `.filter(...)`, `.locator(...)`, `.first()`,
// `.nth(n)` — are all representable now, so reaching here means the recording used something
// genuinely outside the strategy set. The message names that method rather than citing a fixed
// example, because a warning that blames `.filter(...)` for an `.and(...)` sends the reader looking
// in the wrong place.
function warnDroppedStatements(actions: RecordedAction[], warnings: string[]): void {
  for (const action of actions) {
    const isRecorderStatement =
      action.rawText.includes('page.') || action.rawText.includes('expect(');
    const blame = action.unsupportedStep
      ? ` It chains \`.${action.unsupportedStep}(...)\`, which the converter cannot name.`
      : '';

    if (action.kind === 'unknown' && isRecorderStatement) {
      warnings.push(
        `Line ${action.line}: could not convert \`${action.rawText.trim()}\` — dropped from the ` +
          `generated page object.${blame} Add it by hand if the flow depends on it.`,
      );
      continue;
    }
    if (action.kind === 'expect' && action.locatorChain.length === 0) {
      warnings.push(
        `Line ${action.line}: assertion \`${action.rawText.trim()}\` has no locator this ` +
          `converter can bind to a page-object property — dropped.${blame} Re-express it against ` +
          'a role/label locator if you need it.',
      );
    }
  }
}

function literalArgToCode(arg: LiteralArg): string {
  switch (arg.kind) {
    case 'string':
      return JSON.stringify(arg.value);
    case 'number':
      return String(arg.value);
    case 'boolean':
      return String(arg.value);
    case 'object': {
      const entries = Object.entries(arg.value).map(
        ([key, value]) => `${key}: ${literalArgToCode(value)}`,
      );
      return `{ ${entries.join(', ')} }`;
    }
    case 'raw':
      return arg.text;
  }
}

// Refinements narrow a result set rather than querying for one, so the step that actually says
// *what* a locator points at is the last non-refinement in the chain. Mirrors naming.ts's
// REFINEMENT_STRATEGIES; kept local because this side only needs the step, not the naming rules.
const REFINEMENT_STRATEGIES = new Set<LocatorStrategy>(['filter', 'first', 'last', 'nth']);

function identifyingStep(chain: LocatorStep[]): LocatorStep {
  const queried = [...chain].reverse().find((step) => !REFINEMENT_STRATEGIES.has(step.strategy));
  return queried ?? chain[chain.length - 1]!;
}

function chainToPlaywrightCode(chain: LocatorStep[]): string {
  return chain.reduce((expr, step) => {
    const args = step.args.map(literalArgToCode).join(', ');
    return `${expr}.${step.strategy}(${args})`;
  }, 'page');
}

// Collapses runs of the same repeated letter to one, e.g. "passsword" -> "pasword" (also
// "password" -> "pasword", since it has its own "ss"). Field names come from accessible names
// typed into the recorded site's own UI — this repo's real LoginPage carries exactly this typo
// (`enterYourPassswordInput`, from a page whose placeholder literally reads "enter your passsword")
// — so an exact-spelling match would miss a real login field. Collapsing repeats unifies that
// typo with the correctly-spelled word without merging genuinely different words: "passport"
// collapses to "pasport", which still doesn't match "pasword".
function collapseRepeatedLetters(word: string): string {
  return word.replace(/(.)\1+/g, '$1');
}

const PASSWORD_FIELD_WORDS = new Set(['password', 'pass', 'pwd'].map(collapseRepeatedLetters));
const USERNAME_FIELD_WORDS = new Set(
  ['username', 'user', 'email', 'login', 'loginid'].map(collapseRepeatedLetters),
);

// Looks at the *words* making up a field name (splitting camelCase the same way naming.ts does)
// rather than substring-matching the whole name, so `passportNumber` isn't mistaken for a password
// field. Deliberately over-inclusive on the password side — `confirmPassword`, `oldPassword`, and
// `newPassword` all flag as 'password' too, so a field the framework can't confidently pair with
// exactly one username ends up refused (see `resolveCredentialParams`) rather than silently written
// into a spec as a literal.
function credentialRoleForFieldName(fieldName: string): CredentialRole | undefined {
  const words = splitWords(fieldName).map((word) => collapseRepeatedLetters(word.toLowerCase()));
  if (words.some((word) => PASSWORD_FIELD_WORDS.has(word))) return 'password';
  if (words.some((word) => USERNAME_FIELD_WORDS.has(word))) return 'username';
  return undefined;
}

function buildMethod(
  group: RecordedAction[],
  propertyNameByKey: Map<string, string>,
  methodNamer: MethodNamer,
): { method: PomMethodModel; reused: boolean; code: string } {
  const terminal = group[group.length - 1]!;
  const base = methodNameForTerminalAction(terminal, new Set());

  const params: PomMethodParam[] = [];
  const paramNameByAction = new Map<RecordedAction, string>();
  for (const action of group) {
    if (!PARAMETERIZABLE_KINDS.has(action.kind)) continue;
    const valueArg = action.actionArgs[0];
    if (!valueArg || valueArg.kind !== 'string') continue;
    const propName = propertyNameByKey.get(JSON.stringify(action.locatorChain));
    const candidate = propName
      ? propName.replace(/(Input|Select|Element)$/, '')
      : `value${params.length + 1}`;
    const paramName = uniqueName(
      toParameterName(toCamelCase(candidate) || `value${params.length + 1}`),
      new Set(params.map((p) => p.name)),
    );
    const credentialRole = credentialRoleForFieldName(candidate);
    params.push({ name: paramName, type: 'string', sampleValue: valueArg, credentialRole });
    paramNameByAction.set(action, paramName);
  }

  const bodyLines = group
    .map((action) => {
      const propName = propertyNameByKey.get(JSON.stringify(action.locatorChain));
      if (!propName) return undefined;
      const paramName = paramNameByAction.get(action);
      const argsCode = paramName ?? action.actionArgs.map(literalArgToCode).join(', ');
      return `await this.${propName}.${action.kind}(${argsCode});`;
    })
    .filter((line): line is string => !!line);

  const render = (methodName: string): string =>
    [
      actionMethodDoc(group, propertyNameByKey),
      `  async ${methodName}(${params.map((p) => `${p.name}: ${p.type}`).join(', ')}): Promise<void> {`,
      `    ${bodyLines.join('\n    ')}`,
      '  }',
    ].join('\n');
  const { name, reused, code } = methodNamer.resolve(base.name, render, stepsSignature(group));

  return { method: { name, params, steps: group, isGeneric: base.isGeneric }, reused, code };
}

function buildAssertionMethod(
  group: RecordedAction[],
  propertyNameByKey: Map<string, string>,
  methodNamer: MethodNamer,
): { method: PomMethodModel; reused: boolean; code: string } {
  const propertyNames = group
    .map((action) => propertyNameByKey.get(JSON.stringify(action.locatorChain)))
    .filter((propName): propName is string => !!propName);

  const first = group[0]!;
  const base = assertionMethodName(propertyNames, first.matcher, !!first.negated);

  const bodyLines = group
    .map((action) => {
      const propName = propertyNameByKey.get(JSON.stringify(action.locatorChain));
      if (!propName || !action.matcher) return undefined;
      const argsCode = action.actionArgs.map(literalArgToCode).join(', ');
      return `await expect(this.${propName})${action.negated ? '.not' : ''}.${action.matcher}(${argsCode});`;
    })
    .filter((line): line is string => !!line);

  const render = (methodName: string): string =>
    [
      assertionMethodDoc(group, propertyNameByKey),
      `  async ${methodName}(): Promise<void> {`,
      `    ${bodyLines.join('\n    ')}`,
      '  }',
    ].join('\n');
  const { name, reused, code } = methodNamer.resolve(base, render, stepsSignature(group));

  return { method: { name, params: [], steps: group, isGeneric: false }, reused, code };
}

interface ClassInsertionPoints {
  propertyInsertPos: number;
  constructorBodyInsertPos: number;
  classEndInsertPos: number;
  locatorNames: string[];
}

function findClassInsertionPoints(
  source: string,
  filePath: string,
  className: string,
): ClassInsertionPoints | undefined {
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS,
  );
  let target: ts.ClassDeclaration | undefined;
  ts.forEachChild(sourceFile, (node) => {
    if (ts.isClassDeclaration(node) && node.name?.text === className) target = node;
  });
  if (!target) return undefined;

  const locatorNames: string[] = [];
  let constructorNode: ts.ConstructorDeclaration | undefined;
  for (const member of target.members) {
    if (ts.isPropertyDeclaration(member) && ts.isIdentifier(member.name))
      locatorNames.push(member.name.text);
    else if (ts.isConstructorDeclaration(member)) constructorNode = member;
  }
  if (!constructorNode?.body) return undefined;

  return {
    propertyInsertPos: constructorNode.getFullStart(),
    constructorBodyInsertPos: constructorNode.body.end - 1,
    classEndInsertPos: target.end - 1,
    locatorNames,
  };
}

function spliceIntoClass(
  source: string,
  points: ClassInsertionPoints,
  newLocatorLines: string[],
  newConstructorLines: string[],
  newMethodBlocks: string[],
): string {
  let result = source;
  if (newMethodBlocks.length > 0) {
    const insertion = `\n${newMethodBlocks.join('\n\n')}\n`;
    result =
      result.slice(0, points.classEndInsertPos) +
      insertion +
      result.slice(points.classEndInsertPos);
  }
  if (newConstructorLines.length > 0) {
    const insertion = `\n    ${newConstructorLines.join('\n    ')}\n  `;
    result =
      result.slice(0, points.constructorBodyInsertPos) +
      insertion +
      result.slice(points.constructorBodyInsertPos);
  }
  if (newLocatorLines.length > 0) {
    const insertion = `\n\n${newLocatorLines.join('\n\n')}\n\n  `;
    result =
      result.slice(0, points.propertyInsertPos) +
      insertion +
      result.slice(points.propertyInsertPos);
  }
  return result;
}

// Wraps loose class members (locator declarations, constructor statements, method blocks) in a
// throwaway class so they parse as TypeScript. collectRequiredImports needs a syntactically valid
// source to walk, and the splice path only ever has fragments to offer it.
function asScannableClassBody(
  locatorLines: string[],
  constructorLines: string[],
  methodBlocks: string[],
): string {
  return [
    'class ImportScanScratch {',
    locatorLines.join('\n'),
    '  constructor() {',
    `    ${constructorLines.join('\n    ')}`,
    '  }',
    methodBlocks.join('\n'),
    '}',
  ].join('\n');
}

// `openUrl` is undefined for a component the flow only ever reached by navigating to it: its URL
// usually carries one run's data (a product id, a `?prop=` order payload), and nothing in the
// recording calls open(), so scaffolding one would only add an unused method with a baked-in id.
function renderNewComponentFile(
  className: string,
  openUrl: string | undefined,
  locatorLines: string[],
  constructorLines: string[],
  methodBlocks: string[],
): string {
  const openMethod =
    openUrl === undefined
      ? []
      : [
          '',
          [
            openMethodDoc(openUrl),
            '  async open(): Promise<void> {',
            `    await this.goto(${JSON.stringify(openUrl)});`,
            '  }',
          ].join('\n'),
        ];

  return [
    `export class ${className} extends BaseComponent {`,
    locatorLines.join('\n\n'),
    '',
    '  constructor(page: Page) {',
    '    super(page);',
    `    ${constructorLines.join('\n    ')}`,
    '  }',
    ...openMethod,
    ...(methodBlocks.length > 0 ? ['', methodBlocks.join('\n\n')] : []),
    '}',
    '',
  ].join('\n');
}

// The names this case's previous conversion gave each component's members, keyed by content, so a
// member edited by hand since then is still recognized as the one these steps belong to.
//
// Models older than version 4 were written by a converter that reused members on name alone, so they
// can claim `view` clicks an element it does not. Nothing is read from them: content on disk decides.
async function readPriorMemberNames(caseSlug: string): Promise<Map<string, PriorMemberNames>> {
  const byClass = new Map<string, PriorMemberNames>();
  if (!(await exists(modelPath(caseSlug)))) return byClass;

  const model = await readJson<Partial<Omit<PomModel, 'modelVersion'>> & { modelVersion?: number }>(
    modelPath(caseSlug),
  );
  if ((model.modelVersion ?? 0) < 4) return byClass;

  for (const component of model.components ?? []) {
    const names: PriorMemberNames = { methods: new Map(), locators: new Map() };
    for (const method of component.methods) {
      // Navigation methods carry no recorded steps, so they have no signature to be known by.
      if (method.steps.length > 0) names.methods.set(stepsSignature(method.steps), method.name);
    }
    for (const locator of component.locators) {
      if (locator.chain) names.locators.set(chainSignature(locator.chain), locator.propertyName);
    }
    byClass.set(component.className, names);
  }
  return byClass;
}

// One locator component per *screen*, not per case. Each `page.goto(...)` segment is routed by
// component-registry.ts to the component that already owns that screen, or to a new screen-named
// one when nothing does, so two cases driving the same screen share its locators instead of each
// declaring their own copy. A case whose screens have no stable URL identity still falls back to a
// single component named after the case, which is where every conversion used to land.
//
// The page object stays one per case: it constructs whichever components its screens resolved to
// and replays their calls in recorded order.

interface OrderedCall {
  segmentIndex: number;
  call: PomComponentCall;
  paramNames: string[];
  paramCredentialRoles: (CredentialRole | undefined)[];
}

interface BuiltComponents {
  components: PomComponentModel[];
  calls: PomComponentCall[];
  callParamNames: string[][];
  callParamCredentialRoles: (CredentialRole | undefined)[][];
  files: GeneratedFile[];
  targets: ComponentTarget[];
  overlaps: OverlapReport[];
  /** `className\u0000chainSignature` of every locator this run wrote, as opposed to reused. */
  addedChains: Set<string>;
  /** False when --case-component forced everything into one case-named component. */
  reuse: boolean;
}

// Distinct locator chains a segment touches, deduplicated by structural equality and in first-seen
// order. Used both to route the segment (does a component already declare all of these?) and, once
// routed, to build that component's properties.
function distinctChains(actions: RecordedAction[]): Map<string, LocatorStep[]> {
  const chains = new Map<string, LocatorStep[]>();
  for (const action of actions) {
    if (action.locatorChain.length === 0) continue;
    const key = chainSignature(action.locatorChain);
    if (!chains.has(key)) chains.set(key, action.locatorChain);
  }
  return chains;
}

// src/pom/screens.json: URL segment -> the name the team uses for that screen. Optional; a missing
// file means every screen keeps its URL-derived name.
async function readScreenAliases(site?: string): Promise<ScreenAliases | undefined> {
  const filePath = screenAliasesPath(site);
  if (!(await exists(filePath))) return undefined;
  const raw = await readJson<unknown>(filePath);
  const valid =
    !!raw &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    Object.values(raw).every((value) => typeof value === 'string' && value.trim().length > 0);
  if (!valid) {
    throw new Error(
      `${toRepoRelative(filePath)} must be a JSON object mapping URL segments to screen names, ` +
        'e.g. { "thanks": "OrderConfirmation" }.',
    );
  }
  return raw as ScreenAliases;
}

// Holds the same per-file lock the review agents take before fixing a file (src/agents/file-lock.ts)
// for the whole read-modify-write of one generated file. Shared components are exactly the files a
// background review of the previous case may be editing while this conversion splices into them;
// without the lock one of the two writes is silently lost.
async function withFileLock<T>(filePath: string, work: () => Promise<T>): Promise<T> {
  const root = automationRoot();
  const file = toRepoRelative(filePath);
  const locks = await acquireFileLocks(root, [file], {
    waitMs: reviewLockWaitMs(),
    purpose: 'convert',
  });
  if ('blockedBy' in locks) {
    throw new Error(
      `${locks.blockedBy} is locked by another process (pid ${locks.pid}), most likely a review ` +
        'applying fixes to it. Nothing was written for it; re-run convert once that finishes.',
    );
  }
  try {
    return await work();
  } finally {
    await locks.release();
  }
}

async function buildComponentsForCase(
  caseSlug: string,
  caseTitle: string,
  segments: PageSegment[],
  reuse: boolean,
  site: string | undefined,
  warnings: string[],
): Promise<BuiltComponents> {
  const index = await scanComponentLocatorIndex(site);
  const resolved = resolveComponentTargets(
    segments.map((segment) => ({
      url: segment.url,
      chains: [...distinctChains(segment.actions).values()],
    })),
    index,
    caseTitle,
    { reuse, screenAliases: await readScreenAliases(site) },
  );

  // Read once for the case, before anything is written over it.
  const priorNames = await readPriorMemberNames(caseSlug);

  const addedChains = new Set<string>();
  const components: PomComponentModel[] = [];
  const files: GeneratedFile[] = [];
  const orderedCalls: OrderedCall[] = [];

  for (const target of resolved.targets) {
    const owned = segments
      .map((segment, segmentIndex) => ({ segment, segmentIndex }))
      .filter((entry) => resolved.targetByScreen[entry.segmentIndex] === target);

    const built = await withFileLock(componentPath(target.className, site), () =>
      buildComponent(
        target,
        owned,
        priorNames.get(target.className) ?? { methods: new Map(), locators: new Map() },
        site,
        warnings,
      ),
    );
    for (const signature of built.addedSignatures) {
      addedChains.add(`${target.className}\u0000${signature}`);
    }
    components.push(built.component);
    files.push(...built.files);
    orderedCalls.push(...built.calls);
  }

  // Components were built one at a time, but the workflow has to replay in recorded order — a
  // flow that leaves a screen and comes back interleaves calls across two components.
  orderedCalls.sort((a, b) => a.segmentIndex - b.segmentIndex);

  return {
    components,
    calls: orderedCalls.map((entry) => entry.call),
    callParamNames: orderedCalls.map((entry) => entry.paramNames),
    callParamCredentialRoles: orderedCalls.map((entry) => entry.paramCredentialRoles),
    files,
    targets: resolved.targets,
    overlaps: resolved.overlaps,
    addedChains,
    reuse,
  };
}

async function buildComponent(
  target: ComponentTarget,
  owned: { segment: PageSegment; segmentIndex: number }[],
  prior: PriorMemberNames,
  site: string | undefined,
  warnings: string[],
): Promise<{
  component: PomComponentModel;
  calls: OrderedCall[];
  files: GeneratedFile[];
  addedSignatures: string[];
}> {
  const className = target.className;
  const filePath = componentPath(className, site);
  const alreadyExists = await exists(filePath);
  // The component's own entry point — the first screen routed to it, which is not necessarily the
  // case's first screen when a flow reaches this component partway through.
  const entryUrl = target.urls[0]!;

  let existingLocatorNames = new Set<string>();
  let insertionPoints: ClassInsertionPoints | undefined;
  let existingText = '';

  if (alreadyExists) {
    existingText = await readTextFile(filePath);
    insertionPoints = findClassInsertionPoints(existingText, filePath, className);
    if (!insertionPoints) {
      throw new Error(
        `Expected an existing component class "${className}" in ${filePath}, but it could not be ` +
          'located. Resolve manually before converting again.',
      );
    }
    existingLocatorNames = new Set(insertionPoints.locatorNames);
  }

  // What each existing property actually points at, read from this class's own constructor. This is
  // what lets a re-conversion find its own locators again (numeric suffix included) and a different
  // case share them, without two elements that merely derive the same name being confused.
  const existingChainsByName = existingLocatorChainsByName(existingText, filePath, className);

  // Distinct locator chains referenced by every screen routed to this component, deduplicated by
  // structural equality before ever touching a file — the same field referenced by two different
  // method groups still yields exactly one class property.
  const chainEntries = new Map<string, { chain: LocatorStep[]; actionKind: ActionKind }>();
  for (const { segment } of owned) {
    for (const action of segment.actions) {
      if (action.locatorChain.length === 0) continue;
      const key = chainSignature(action.locatorChain);
      if (!chainEntries.has(key)) {
        chainEntries.set(key, { chain: action.locatorChain, actionKind: action.kind });
      }
    }
  }

  const usedPropertyNames = new Set(existingLocatorNames);
  const propertyNameByKey = new Map<string, string>();
  const allLocators: PomLocatorModel[] = [];
  const newLocatorLines: string[] = [];
  const newConstructorLines: string[] = [];
  const addedSignatures: string[] = [];

  for (const [key, entry] of chainEntries) {
    const baseName = locatorPropertyNameFromChain(entry.chain, entry.actionKind);
    const match = findReusableLocator(entry.chain, baseName, {
      declaredNames: existingLocatorNames,
      chainsByName: existingChainsByName,
      prior: prior.locators,
    });
    const name = match?.name ?? uniqueName(baseName, usedPropertyNames);
    if (!match) {
      usedPropertyNames.add(name);
      addedSignatures.push(key);
    }
    if (match?.byNameOnly) {
      warnings.push(
        `${className}.${name} was reused because its name matches, but its declaration could not ` +
          `be read to confirm it is the recorded element \`${chainToPlaywrightCode(entry.chain)}\`. ` +
          'Check that they are the same, or rename one.',
      );
    }
    propertyNameByKey.set(key, name);
    // strategy/args record the chain's *identifying query step*, not its last step: a chain ending
    // in a refinement would otherwise be modelled by the refinement's own arguments, making
    // getByRole('listitem').filter({ hasText: 'Cart' }) and
    // getByRole('button').filter({ hasText: 'Cart' }) indistinguishable. dedup.ts prefers `chain`
    // anyway; these two stay for models written before it existed.
    const identifying = identifyingStep(entry.chain);
    allLocators.push({
      propertyName: name,
      strategy: identifying.strategy,
      args: identifying.args,
      chain: entry.chain,
    });
    if (!match) {
      // Every locator declaration carries its own JSDoc — see doc-comments.ts. Each entry is a
      // whole block (comment + declaration), which is why the callers below join on a blank line.
      newLocatorLines.push(`${locatorDoc(name)}\n  readonly ${name}: Locator;`);
      newConstructorLines.push(`this.${name} = ${chainToPlaywrightCode(entry.chain)};`);
    }
  }

  const methods: PomMethodModel[] = [];
  const newMethodBlocks: string[] = [];
  const calls: OrderedCall[] = [];
  const componentRef = toCamelCase(className);
  const emptyCall = (
    methodName: string,
    args: LiteralArg[],
    segmentIndex: number,
  ): OrderedCall => ({
    segmentIndex,
    call: { componentRef, methodName, args },
    paramNames: [],
    paramCredentialRoles: [],
  });

  // A freshly scaffolded component always gets an open() for its own entry URL. An existing one is
  // only called through open() when that method demonstrably goes to the same place and needs no
  // arguments — LoginComponent.open(baseUrl) navigates wherever its caller says, so reusing it for
  // another screen would silently send the flow to the wrong page. Anything else navigates through
  // the inherited goto(url).
  const existingOpen = target.existing?.openMethod;
  // Only a component first reached through a goto gets an open() scaffolded (see
  // renderNewComponentFile); one first reached by navigation has none to call.
  const scaffoldsOpen = !alreadyExists && owned[0]?.segment.entry === 'goto';
  const canCallOpen =
    scaffoldsOpen ||
    (alreadyExists && !!existingOpen && !existingOpen.hasParams && existingOpen.url === entryUrl);
  // goto/title/waitForLoad come from BaseComponent. `open` is either already in the class or about
  // to be scaffolded, so a recorded "Open" button must never claim that name either way.
  const methodNamer = new MethodNamer(
    methodShapesByName(existingText, className),
    ['goto', 'title', 'waitForLoad', 'open'],
    prior.methods,
  );

  for (const { segment, segmentIndex } of owned) {
    if (segment.entry === 'navigation') {
      // Reached by the previous screen's last action; replaying that action is the navigation.
    } else if (segment.url === entryUrl && canCallOpen) {
      calls.push(emptyCall('open', [], segmentIndex));
    } else if (segment.url === entryUrl) {
      calls.push(emptyCall('goto', [{ kind: 'string', value: segment.url }], segmentIndex));
    } else {
      const base = `open${toPascalCase(pageObjectClassNameFromUrl(segment.url).replace(/Page$/, ''))}`;
      // Names drop the data part of a URL, so /product/1 and /product/2 both derive openProduct.
      const nav = methodNamer.resolve(base, (navName) =>
        [
          navigationMethodDoc(segment.url),
          `  async ${navName}(): Promise<void> {`,
          `    await this.goto(${JSON.stringify(segment.url)});`,
          '  }',
        ].join('\n'),
      );
      if (!nav.reused) {
        newMethodBlocks.push(nav.code);
        methods.push({ name: nav.name, params: [], steps: [], isGeneric: false });
      }
      calls.push(emptyCall(nav.name, [], segmentIndex));
    }

    for (const unit of groupIntoUnits(segment.actions)) {
      const built =
        unit.kind === 'assert'
          ? buildAssertionMethod(unit.actions, propertyNameByKey, methodNamer)
          : buildMethod(unit.actions, propertyNameByKey, methodNamer);

      methods.push(built.method);
      if (!built.reused) {
        newMethodBlocks.push(built.code);
      }
      calls.push({
        segmentIndex,
        call: {
          componentRef,
          methodName: built.method.name,
          args: built.method.params.map((p) => p.sampleValue),
        },
        paramNames: built.method.params.map((p) => p.name),
        paramCredentialRoles: built.method.params.map((p) => p.credentialRole),
      });
    }
  }

  // specifierFor works out where base.component.ts is from this file ('./' for the default site,
  // '../' from another site's folder) — the renderers never spell out a path themselves.
  const registry = await buildImportRegistry({ importingFilePath: filePath, site });

  const files: GeneratedFile[] = [];
  if (!alreadyExists) {
    const body = renderNewComponentFile(
      className,
      scaffoldsOpen ? entryUrl : undefined,
      newLocatorLines,
      newConstructorLines,
      newMethodBlocks,
    );
    const content = `${renderImportBlock(collectRequiredImports(body, registry))}\n\n${body}`;
    const status = await writeTextFileIfChanged(filePath, await formatSource(filePath, content));
    files.push({ filePath, status });
  } else if (
    newLocatorLines.length > 0 ||
    newConstructorLines.length > 0 ||
    newMethodBlocks.length > 0
  ) {
    const spliced = spliceIntoClass(
      existingText,
      insertionPoints!,
      newLocatorLines,
      newConstructorLines,
      newMethodBlocks,
    );
    // Only the newly spliced members are scanned: whatever the file already imported for its
    // existing members is already there, and ensureImports adds solely what is still missing.
    const added = collectRequiredImports(
      asScannableClassBody(newLocatorLines, newConstructorLines, newMethodBlocks),
      registry,
    );
    const updated = ensureImports(spliced, added);
    const status = await writeTextFileIfChanged(filePath, await formatSource(filePath, updated));
    files.push({ filePath, status });
  } else {
    files.push({ filePath, status: 'unchanged' });
  }

  const component: PomComponentModel = {
    className,
    filePath,
    isNew: !alreadyExists,
    sourceUrl: entryUrl,
    locators: allLocators,
    methods,
    reason: target.reason,
  };

  return { component, calls, files, addedSignatures };
}

// Component fields the page-object file already declares — typically added after generation by
// dedup-guardian extracting shared UI. The workflow body is rebuilt from the recording on every
// convert, so a delegation added by hand cannot survive; reading the fields back lets the drop be
// *reported* rather than happening silently. (Carrying the field forward without its calls isn't
// an option: an unreferenced private member fails the repo's `noUnusedLocals`.)
async function existingComponentFields(
  filePath: string,
  className: string,
): Promise<Map<string, string>> {
  const fields = new Map<string, string>();
  if (!(await exists(filePath))) return fields;

  const sourceFile = ts.createSourceFile(
    filePath,
    await readTextFile(filePath),
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS,
  );
  ts.forEachChild(sourceFile, (node) => {
    if (!ts.isClassDeclaration(node) || node.name?.text !== className) return;
    for (const member of node.members) {
      if (!ts.isPropertyDeclaration(member) || !ts.isIdentifier(member.name)) continue;
      const typeNode = member.type;
      if (!typeNode || !ts.isTypeReferenceNode(typeNode) || !ts.isIdentifier(typeNode.typeName)) {
        continue;
      }
      fields.set(member.name.text, typeNode.typeName.text);
    }
  });
  return fields;
}

async function writePageObjectFile(
  components: PomComponentModel[],
  page: PomPageModel,
  callParamNames: string[][],
  caseTitle: string,
  site: string | undefined,
  warnings: string[],
): Promise<GeneratedFile> {
  const filePath = page.filePath;
  const registry = await buildImportRegistry({
    importingFilePath: filePath,
    extraSymbols: components.map((c) => ({ symbol: c.className, filePath: c.filePath })),
    site,
  });

  // `resolveComponentClassForRef` consults the components built this run first, then every
  // component on disk, and throws rather than letting an unresolved ref render as
  // `private readonly x: undefined; ... new undefined(page)` — a field with no import, which is
  // exactly the failure this rewrite exists to make impossible. The disk lookup is restricted to
  // `*Component` symbols because the registry also carries page-object classes, and a future
  // FooPage/FooComponent pair must never resolve to the page.
  const inRun = new Map(components.map((c) => [toCamelCase(c.className), c.className] as const));
  const resolveComponentClassForRef = (ref: string): string => {
    const fromRun = inRun.get(ref);
    if (fromRun) return fromRun;
    const fromDisk = [...registry.keys()].find(
      (symbol) => symbol.endsWith('Component') && toCamelCase(symbol) === ref,
    );
    if (fromDisk) return fromDisk;
    throw new Error(
      `Page object ${page.className} calls "${ref}.…", but no component resolves to that ` +
        `reference (looked in this run's generated components and src/pom/components/). Rename ` +
        'the reference or generate the missing component, then re-run convert.',
    );
  };

  const uniqueRefs = [...new Set(page.calls.map((c) => c.componentRef))];
  const classForRef = new Map(
    uniqueRefs.map((ref) => [ref, resolveComponentClassForRef(ref)] as const),
  );

  // Regeneration rebuilds the workflow from the recording, so a delegation added to this page
  // object after it was last generated is about to be lost. Say so — the same reasoning as
  // warnDroppedStatements, applied to hand-added component collaborators.
  for (const [ref, className] of await existingComponentFields(filePath, page.className)) {
    if (classForRef.has(ref)) continue;
    warnings.push(
      `${page.className} previously delegated to ${className} via \`this.${ref}\`, but the ` +
        're-recorded flow never calls it — that field and its import were dropped when the page ' +
        'object was regenerated. Re-apply the delegation by hand if the flow still needs it.',
    );
  }

  const fields = uniqueRefs.map((ref) => `  private readonly ${ref}: ${classForRef.get(ref)};`);
  const constructorLines = uniqueRefs.map(
    (ref) => `this.${ref} = new ${classForRef.get(ref)}(page);`,
  );

  const callLines = page.calls.map((call, i) => {
    const paramNames = callParamNames[i] ?? [];
    // Calls without forwarded workflow params (e.g. a goto(url) fallback) render their recorded
    // literal args directly instead of an empty arg list.
    const args =
      paramNames.length > 0 ? paramNames.join(', ') : call.args.map(literalArgToCode).join(', ');
    return `await this.${call.componentRef}.${call.methodName}(${args});`;
  });

  const signatureParams = page.params.map((p) => `${p.name}: ${p.type}`).join(', ');

  // The page object extends nothing. It owns no locators and keeps no `page` handle of its own —
  // only the component(s) it delegates to. That is what makes the dependency one-way: there is
  // nothing here for a component to need back, so a component never imports a page object.
  const body = [
    `export class ${page.className} {`,
    fields.join('\n'),
    '',
    '  constructor(page: Page) {',
    `    ${constructorLines.join('\n    ')}`,
    '  }',
    '',
    componentWorkflowDoc(
      caseTitle,
      uniqueRefs.map((ref) => classForRef.get(ref)).filter((name): name is string => !!name),
    ),
    `  async ${page.workflowMethodName}(${signatureParams}): Promise<void> {`,
    `    ${callLines.join('\n    ')}`,
    '  }',
    '}',
    '',
  ].join('\n');

  const content = `${renderImportBlock(collectRequiredImports(body, registry))}\n\n${body}`;
  const status = await writeTextFileIfChanged(filePath, await formatSource(filePath, content));
  return { filePath, status };
}

interface SpecCredentialParams {
  username?: string;
  password?: string;
  // Further password fields recorded with the same value as `password` (a sign-up form's
  // "confirm" / "repeat your password" box). The spec passes testCredentials.password to them too.
  passwordRepeats?: string[];
}

const PASSWORD_REPEAT_WORDS = /confirm|repeat|retype|reenter|again|verify|verification/i;

// Case titles that name a sign-up: "Register", "Signs Up", "Sign-up", "Create an account", "New
// Account". The same intent src/flaky/scan.ts's FT-002 looks for.
// A sign-up that is supposed to be rejected because the account exists keeps its recorded email.
// Recognised by the case title, or by a recorded assertion on the site's "already registered"
// message. The message pattern needs the word after "already": EventHub's register page also shows
// "Already have an account?", which every sign-up recording may assert.
const EXISTING_ACCOUNT_TITLE = /already|existing|exists|duplicate|taken|in[\s_-]*use/i;
const EXISTING_ACCOUNT_MESSAGE =
  /already\s+(been\s+)?(registered|exists?|in\s+use|taken)|account\s+exists|email\s+exists/i;

const SIGN_UP_TITLE =
  /regist|signs?[\s_-]*up|creat\w*[\s_-]*(an?[\s_-]*)?account|new[\s_-]*account/i;

// A recorded fill/type/selectOption whose field name reads as a password (`password`, `pass`,
// `confirmPassword`, ...) is what a generated spec's `testCredentials` constant gets built from.
// When exactly one password-shaped field pairs with exactly one username/email-shaped field, both
// are captured for `writeSpecFile` to embed verbatim. Any less clear-cut shape — a password field
// with no obvious username pairing, or more than one candidate for either role — is refused rather
// than guessed: the caller must resolve it by hand instead of the wrong field's value landing in
// tests/.
function resolveCredentialParams(
  caseTitle: string,
  caseSlug: string,
  params: PomMethodParam[],
): SpecCredentialParams {
  const usernameParams = params.filter((p) => p.credentialRole === 'username');
  const allPasswordParams = params.filter((p) => p.credentialRole === 'password');
  if (allPasswordParams.length === 0) return {};

  // Several password fields typed with one identical value are one secret entered twice (password
  // + confirmation), not competing candidates. Keep the field that isn't the confirmation as the
  // password; the rest become repeats.
  //
  // Differing values are a confirmation deliberately typed wrong (a "passwords do not match" case)
  // only when the shape is unambiguous: exactly one field that isn't named as a confirmation, every
  // other one named as one (confirm/repeat/retype...). That field is the password; a confirmation
  // holding the same value is a repeat, one holding another value keeps its recorded literal.
  // Anything else with differing values (old/new password) still falls through to the refusal.
  let passwordParams = allPasswordParams;
  let passwordRepeats: string[] = [];
  const recordedValues = new Set(allPasswordParams.map((p) => literalStringValue(p)));
  if (allPasswordParams.length > 1 && recordedValues.size === 1 && !recordedValues.has(undefined)) {
    const primary =
      allPasswordParams.find((p) => !PASSWORD_REPEAT_WORDS.test(p.name)) ?? allPasswordParams[0]!;
    passwordParams = [primary];
    passwordRepeats = allPasswordParams.filter((p) => p !== primary).map((p) => p.name);
  } else if (allPasswordParams.length > 1) {
    const primaries = allPasswordParams.filter((p) => !PASSWORD_REPEAT_WORDS.test(p.name));
    const primary = primaries[0];
    const primaryValue = literalStringValue(primary);
    if (primaries.length === 1 && primary && primaryValue !== undefined) {
      passwordParams = [primary];
      passwordRepeats = allPasswordParams
        .filter((p) => p !== primary && literalStringValue(p) === primaryValue)
        .map((p) => p.name);
    }
  }

  if (passwordParams.length !== 1 || usernameParams.length !== 1) {
    throw new Error(
      `Recorded flow for "${caseTitle}" fills what looks like a password field ` +
        `(${passwordParams.map((p) => p.name).join(', ')}) but the generator could not pair it ` +
        `with exactly one username/email field to build a testCredentials constant from ` +
        `(found ${usernameParams.length} username-like field(s) and ${passwordParams.length} ` +
        `password-like field(s)). Refusing to guess which field is the login password for ` +
        `tests/${caseSlug}/. Resolve by hand: rename the ambiguous field(s) so exactly one of ` +
        'each role remains, then re-run convert.',
    );
  }

  return {
    username: usernameParams[0]!.name,
    password: passwordParams[0]!.name,
    ...(passwordRepeats.length > 0 ? { passwordRepeats } : {}),
  };
}

function literalStringValue(param: PomMethodParam | undefined): string | undefined {
  return param && param.sampleValue.kind === 'string' ? param.sampleValue.value : undefined;
}

// The one place the mandatory-login rule is enforced. Every authenticated spec this framework
// generates logs in through LoginPage before its recorded flow, with no login selectors of its own
// — so a change to the login form touches LoginPage (and the LoginComponent behind it) only, never
// the generated tests. The spec then constructs the page object for the case actually under test.
async function writeSpecFile(
  caseSlug: string,
  caseTitle: string,
  page: PomPageModel,
  site: string | undefined,
  authenticated: boolean,
  credentialParams: SpecCredentialParams,
  recordedCredentials: TestCredentials | undefined,
  needsExistingAccount: boolean,
  notes: string[],
): Promise<GeneratedFile> {
  const filePath = specPath(caseSlug);

  // A recorded login fill (an email/password typed into the form itself, captured by
  // resolveCredentialParams above) wins over the credentials used to headlessly authenticate the
  // recording session — the two are never both present in practice (an authenticated recording
  // never sees a login form), but the field the user actually typed into is the more specific
  // signal if they somehow are.
  const flowUsername = literalStringValue(
    page.params.find((p) => p.name === credentialParams.username),
  );
  const flowPassword = literalStringValue(
    page.params.find((p) => p.name === credentialParams.password),
  );
  const literalCredentials: TestCredentials | undefined =
    flowUsername !== undefined && flowPassword !== undefined
      ? { username: flowUsername, password: flowPassword }
      : authenticated
        ? recordedCredentials
        : undefined;

  if (authenticated && !literalCredentials) {
    notes.push(
      'Login: the spec takes its account from the testCredentials fixture (QA_USER/QA_PASSWORD or ' +
        'local.config.json at run time), because only `npm run flow` knows which account recorded ' +
        'the case.',
    );
  }

  // Credential-shaped params reference the `testCredentials` constant built below, never a second
  // copy of the value; every other param keeps its recorded sample value verbatim.
  const callArgs = page.params
    .map((p) => {
      if (p.name === credentialParams.username) return 'testCredentials.username';
      if (p.name === credentialParams.password) return 'testCredentials.password';
      if (credentialParams.passwordRepeats?.includes(p.name)) return 'testCredentials.password';
      return literalArgToCode(p.sampleValue);
    })
    .join(', ');
  const todoLines = page.needsOutcomeTodo
    ? [
        '    // TODO(pom-architect): Expected outcome unclear — the recorded flow ended without a',
        '    // captured redirect, heading, or success/error message. Confirm what success should look',
        '    // like before adding an outcome assertion here.',
      ]
    : [];

  // Unauthenticated specs are tagged so the public suite can be selected with `--grep
  // @unauthenticated` (and the authenticated suite with `--grep-invert`). The tag goes on the test
  // title rather than the describe title because Playwright matches --grep against the combined
  // "describe > test" title. Nothing here adds @smoke: smoke classification is a deliberate human
  // call (see PLAYBOOK.md), not a property of a successful recording.
  const baseTitle = testTitleForCase(caseTitle);
  // A site's specs are tagged with its name for the same reason: `--grep @eventhub` runs just those.
  const testTitle = [
    baseTitle,
    ...(site ? [`@${site}`] : []),
    ...(authenticated ? [] : ['@unauthenticated']),
  ].join(' ');

  // testCredentials is a local constant built from the exact value captured above whenever one is
  // known; otherwise (see the note above) it falls back to destructuring the runtime fixture.
  // `testBaseUrl` is destructured only when the login block uses it — an unused fixture binding
  // would trip noUnusedLocals and no-unused-vars.
  //
  // `page` is unconditional: every spec constructs its own case page object from it. Nothing is
  // registered per case in the fixtures any more, so there is exactly one way to obtain a page
  // object and no second, drifting copy of it.
  const needsCredentials = authenticated || credentialParams.password !== undefined;
  const usesCredentialsFixture = needsCredentials && !literalCredentials;
  const fixtureProps = [
    'page',
    ...(authenticated ? ['testBaseUrl'] : []),
    ...(usesCredentialsFixture ? ['testCredentials'] : []),
  ];

  // A sign-up can only succeed once per email, so a recorded sign-up registers a fresh address each
  // run (see uniqueEmail). Only for an email typed into the recorded flow of a public case, and
  // only when the flow is clearly a sign-up: it confirmed the password, or the case title says so.
  // A logged-out *login* case fills an email too, and must keep using the account it recorded, and
  // so must a sign-up that is meant to fail because the email is already registered.
  const isSignUp =
    !authenticated &&
    flowUsername !== undefined &&
    flowUsername.includes('@') &&
    ((credentialParams.passwordRepeats?.length ?? 0) > 0 || SIGN_UP_TITLE.test(caseTitle));
  const signsUpWithRecordedEmail = isSignUp && !needsExistingAccount;
  if (isSignUp && needsExistingAccount) {
    notes.push(
      `Sign-up: the spec registers ${JSON.stringify(flowUsername)} as recorded, because the case ` +
        'expects that email to be registered already. That account has to exist on the site the ' +
        'spec runs against.',
    );
  }
  if (signsUpWithRecordedEmail) {
    notes.push(
      `Sign-up: the spec registers uniqueEmail(${JSON.stringify(flowUsername)}) — a new address ` +
        'each run — because the recorded one can only be registered once.',
    );
  }
  const usernameCode = signsUpWithRecordedEmail
    ? `uniqueEmail(${JSON.stringify(flowUsername)})`
    : JSON.stringify(literalCredentials?.username);

  // JSON.stringify escapes quotes/backslashes safely, the same way caseTitle is rendered below —
  // string-literal generation, not string concatenation.
  const credentialsLines = literalCredentials
    ? [
        '',
        'const testCredentials = {',
        `  username: ${usernameCode},`,
        `  password: ${JSON.stringify(literalCredentials.password)},`,
        '} as const;',
      ]
    : [];

  const loginLines = authenticated
    ? [
        '    const loginPage = new LoginPage(page);',
        '    await loginPage.open(testBaseUrl);',
        '    await loginPage.login(testCredentials.username, testCredentials.password);',
        // The flow below opens a URL first, which would cancel a login still in progress.
        ...(site ? ['    await loginPage.waitForDashboard();'] : []),
        '',
      ]
    : [];

  // The spec talks to exactly one page object of its own, constructed from the `page` fixture. A
  // case whose page object *is* LoginPage reuses the const the login block already declared rather
  // than shadowing it with an identical second instance.
  const reusesLoginConst = authenticated && page.className === 'LoginPage';
  const pageObjectVar = reusesLoginConst
    ? 'loginPage'
    : uniqueName(toCamelCase(page.className), new Set(authenticated ? ['loginPage'] : []));
  const pageObjectLines = reusesLoginConst
    ? []
    : [`    const ${pageObjectVar} = new ${page.className}(page);`];

  // Points testBaseUrl/testCredentials at this spec's site, so one run can mix sites.
  const siteLines = site ? ['', `test.use({ site: ${JSON.stringify(site)} });`] : [];

  const body = [
    ...credentialsLines,
    ...siteLines,
    '',
    `test.describe(${JSON.stringify(caseTitle)}, () => {`,
    `  test(${JSON.stringify(testTitle)}, async ({ ${fixtureProps.join(', ')} }) => {`,
    ...loginLines,
    ...pageObjectLines,
    `    await ${pageObjectVar}.${page.workflowMethodName}(${callArgs});`,
    ...todoLines,
    '  });',
    '});',
    '',
  ].join('\n');

  // `test` resolves to the components fixture, never to '@playwright/test' — the override is the
  // one place that rule is expressed, and import-guardian.md check 4 enforces it downstream.
  // Both page-object imports follow from the rendered text rather than from a flag: the case page
  // object because `new XPage(page)` above names it, and LoginPage because the login block does —
  // an unauthenticated spec renders no login block, so the scan finds no LoginPage identifier and
  // emits no import for it. The case page object is passed as an extraSymbol because this same run
  // may have written it moments ago.
  const registry = await buildImportRegistry({
    importingFilePath: filePath,
    extraSymbols: [{ symbol: page.className, filePath: page.filePath }],
    overrides: [
      { symbol: 'test', specifier: specifierFor(filePath, componentsFixturePath()) },
      // Imported only when the body calls it (a sign-up spec), like every other symbol here.
      { symbol: 'uniqueEmail', specifier: specifierFor(filePath, testDataUtilsPath()) },
    ],
    site,
  });
  const content = `${renderImportBlock(collectRequiredImports(body, registry))}\n${body}`;

  const status = await writeTextFileIfChanged(filePath, await formatSource(filePath, content));
  return { filePath, status };
}

async function formatSource(filePath: string, source: string): Promise<string> {
  const config = await prettier.resolveConfig(filePath);
  try {
    return await prettier.format(source, { ...config, filepath: filePath });
  } catch (error) {
    // Prettier's own message shows the offending line but not which generated file it was in, and
    // the file is never written when formatting fails, so there is nothing on disk to search.
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not format generated file ${filePath}:\n${reason}`, { cause: error });
  }
}
