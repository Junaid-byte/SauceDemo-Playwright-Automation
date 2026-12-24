import path from 'node:path';
import { listFiles, readJson, writeJson } from './file-utils';
import { chainSignature, scanComponentLocatorIndex, type ComponentIndexEntry } from './locator-ast';
import { stepsSignature } from './member-identity';
import { dedupReportPath, modelsDir, toRepoRelative } from './paths';
import type { DedupFinding, DedupReport, PomLocatorModel, PomModel } from './types';

export interface RunDedupParams {
  modelPath: string;
  force?: boolean;
}

export interface RunDedupResult {
  report: DedupReport;
  reportPath: string;
}

// runDedup only ever detects — it writes a report and throws on blocking findings, and has no code
// path that edits a file. Info-severity findings (the same locator declared by two per-case
// components) don't fail the gate, so on their own they would land in the report and nothing would
// consume them. review-queue.ts's runDedupWithReview is what hands surviving findings to
// dedup-guardian (via .automation/reviews/), so call that from entry points rather than this.

export class DeduplicationError extends Error {
  readonly findings: DedupFinding[];
  readonly reportPath: string;

  constructor(findings: DedupFinding[], reportPath: string) {
    super(`Deduplication found ${findings.length} blocking issue(s); see ${reportPath}`);
    this.name = 'DeduplicationError';
    this.findings = findings;
    this.reportPath = reportPath;
  }
}

// The converter's own within-run locator/method merging (converter.ts) is the first line of
// defense against duplication. This module is the last-resort safety net: it catches drift
// between separate `convert` and `dedup` CLI invocations, and overlap the converter's
// single-file scan couldn't see (a second component independently duplicating a locator
// another component already owns).
export async function runDedup(params: RunDedupParams): Promise<RunDedupResult> {
  const model = await readJson<PomModel>(params.modelPath);
  const index = await scanComponentLocatorIndex(model.site);

  const findings: DedupFinding[] = [
    ...findWithinModelLocatorDuplicates(model),
    ...findAgainstDiskLocatorDuplicates(model, index),
    ...findDuplicateMethodBodies(model),
    ...(await findComponentCollisions(model, params.modelPath)),
  ];

  const report: DedupReport = {
    caseSlug: model.caseSlug,
    modelPath: params.modelPath,
    generatedAt: new Date().toISOString(),
    findings,
    forced: !!params.force,
  };

  const reportPath = dedupReportPath(model.caseSlug);
  await writeJson(reportPath, report);

  const blocking = findings.filter((finding) => finding.severity === 'blocking');
  if (blocking.length > 0 && !params.force) throw new DeduplicationError(blocking, reportPath);

  return { report, reportPath };
}

// A locator's identity is its whole chain, the same one the converter reuses locators by. Comparing
// anything less makes unrelated elements look alike (`getByRole('listitem').filter(...)` and
// `getByRole('button').filter(...)` end in the same step) or, when refined chains are skipped to
// avoid that, hides every duplicate that uses `.nth()` or `.filter()`. `chain` is absent from models
// written before modelVersion 3, which fall back to the identifying step recorded alongside it.
function locatorIdentity(locator: PomLocatorModel): string {
  return chainSignature(locator.chain ?? [{ strategy: locator.strategy, args: locator.args }]);
}

function findWithinModelLocatorDuplicates(model: PomModel): DedupFinding[] {
  const findings: DedupFinding[] = [];
  const seen = new Map<string, { className: string; propertyName: string; filePath: string }>();
  for (const component of model.components) {
    for (const locator of component.locators) {
      const key = locatorIdentity(locator);
      const prior = seen.get(key);
      if (prior && prior.filePath !== component.filePath) {
        findings.push({
          kind: 'duplicate-locator',
          severity: 'blocking',
          description: `Locator ${locator.strategy}(${JSON.stringify(locator.args)}) is defined as both ${prior.className}.${prior.propertyName} and ${component.className}.${locator.propertyName}.`,
          filePaths: [prior.filePath, component.filePath],
          suggestedResolution: `Reuse ${prior.className}.${prior.propertyName} instead of redeclaring it on ${component.className}, or confirm these are genuinely different elements.`,
        });
      } else if (!prior) {
        seen.set(key, {
          className: component.className,
          propertyName: locator.propertyName,
          filePath: component.filePath,
        });
      }
    }
  }
  return findings;
}

// One finding per locator, naming every other component that declares it. A finding per pair turned
// one element shared by eight components into seven entries.
function findAgainstDiskLocatorDuplicates(
  model: PomModel,
  index: ComponentIndexEntry[],
): DedupFinding[] {
  const findings: DedupFinding[] = [];
  // Matched by class, not by path: a model stores absolute paths, which stop matching once the
  // project folder is moved, and every component would then look like a duplicate of itself.
  const ownClasses = new Set(model.components.map((component) => component.className));
  const others = index.filter((entry) => !ownClasses.has(entry.className));
  for (const component of model.components) {
    for (const locator of component.locators) {
      const identity = locatorIdentity(locator);
      const owners = others.flatMap((entry) => {
        const propertyName = entry.chainsBySignature.get(identity);
        return propertyName ? [{ entry, propertyName }] : [];
      });
      if (owners.length === 0) continue;
      const described = owners.map(
        ({ entry, propertyName }) =>
          `${entry.className}.${propertyName} (${toRepoRelative(entry.filePath)})`,
      );
      // Informational, not blocking. Components are routed to the screen that owns them, so a
      // locator reaching here is one the converter could not place on that screen's component —
      // a genuine reuse miss worth extracting, but not one to fail a pipeline over while the
      // recording that produced it is still being reviewed.
      findings.push({
        kind: 'duplicate-locator',
        severity: 'info',
        description: `${component.className}.${locator.propertyName} is also declared as ${described.join(', ')}.`,
        filePaths: [component.filePath, ...owners.map(({ entry }) => entry.filePath)],
        suggestedResolution: `Keep this element on whichever component owns the screen and have the others delegate to it, or confirm these are genuinely different elements that happen to share a locator.`,
      });
    }
  }
  return findings;
}

function findDuplicateMethodBodies(model: PomModel): DedupFinding[] {
  const findings: DedupFinding[] = [];
  const seen = new Map<string, { className: string; methodName: string; filePath: string }>();
  for (const component of model.components) {
    for (const method of component.methods) {
      if (method.steps.length === 0) continue;
      const signature = stepsSignature(method.steps);
      const prior = seen.get(signature);
      if (prior && (prior.className !== component.className || prior.methodName !== method.name)) {
        findings.push({
          kind: 'duplicate-method-body',
          severity: 'blocking',
          description: `${component.className}.${method.name} and ${prior.className}.${prior.methodName} perform the exact same recorded steps.`,
          filePaths: [component.filePath, prior.filePath],
          suggestedResolution:
            'Remove one of the two methods and have callers share the remaining one.',
        });
      } else if (!prior) {
        seen.set(signature, {
          className: component.className,
          methodName: method.name,
          filePath: component.filePath,
        });
      }
    }
  }
  return findings;
}

async function findComponentCollisions(
  model: PomModel,
  modelFilePath: string,
): Promise<DedupFinding[]> {
  const findings: DedupFinding[] = [];
  const files = await listFiles(modelsDir(), '.model.json');
  for (const file of files) {
    if (path.resolve(file) === path.resolve(modelFilePath)) continue;
    // Read tolerantly: a model written before the dependency inversion stores its orchestrator
    // under `component`, not `page`. Skip those rather than crashing the gate — each is rewritten
    // in the new shape the next time its own case is converted.
    const other = await readJson<Partial<PomModel>>(file);
    if (other.caseSlug === model.caseSlug) continue;
    if (!other.page) continue;

    // Another site's page objects live in their own folder, so the same name there is no collision.
    if (other.page.className === model.page.className && other.site === model.site) {
      findings.push({
        kind: 'case-component-name-collision',
        severity: 'blocking',
        description: `Page object class ${model.page.className} is also produced by case "${other.caseTitle}" (${other.caseSlug}).`,
        filePaths: [model.page.filePath],
        suggestedResolution:
          "Rename one of the two case titles so they don't collide, or merge the two cases into one page object.",
      });
    }
  }
  return findings;
}
