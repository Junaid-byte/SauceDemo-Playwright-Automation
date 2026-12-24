import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { toKebabCase } from './naming';

let cachedRoot: string | undefined;

function findRepoRoot(startDir: string): string {
  let dir = startDir;
  for (;;) {
    const hasPackageJson = existsSync(path.join(dir, 'package.json'));
    const hasPlaywrightConfig = existsSync(path.join(dir, 'playwright.config.ts'));
    if (hasPackageJson && hasPlaywrightConfig) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error(
        `Could not locate repo root (package.json + playwright.config.ts) above ${startDir}`,
      );
    }
    dir = parent;
  }
}

export function automationRoot(): string {
  if (!cachedRoot) {
    cachedRoot = findRepoRoot(path.dirname(fileURLToPath(import.meta.url)));
  }
  return cachedRoot;
}

export function resolveFromRepoRoot(...segments: string[]): string {
  return path.join(automationRoot(), ...segments);
}

export function toRepoRelative(absolutePath: string): string {
  return path.relative(automationRoot(), absolutePath);
}

// ---------- existing framework locations ----------

export function srcDir(): string {
  return resolveFromRepoRoot('src');
}

// `site` is a name from src/pom/sites.json; omitted, it is the default site, whose files sit directly
// in these folders (see sites.ts).
export function pomPagesDir(site?: string): string {
  return resolveFromRepoRoot('src', 'pom', 'pages', ...(site ? [site] : []));
}

export function pomComponentsDir(site?: string): string {
  return resolveFromRepoRoot('src', 'pom', 'components', ...(site ? [site] : []));
}

export function baseComponentPath(): string {
  return path.join(pomComponentsDir(), 'base.component.ts');
}

export function sitesPath(): string {
  return path.join(srcDir(), 'pom', 'sites.json');
}

export function fixturesDir(): string {
  return resolveFromRepoRoot('src', 'fixtures');
}

export function pagesFixturePath(): string {
  return path.join(fixturesDir(), 'pages.fixture.ts');
}

export function componentsFixturePath(): string {
  return path.join(fixturesDir(), 'components.fixture.ts');
}

export function testDataUtilsPath(): string {
  return path.join(srcDir(), 'utils', 'test-data.ts');
}

export function testsDir(): string {
  return resolveFromRepoRoot('tests');
}

// Keyed by class name, not by the case that generated it — a page in particular isn't always 1:1
// with one case (LoginPage is shared by every authenticated spec's mandatory login block), so the
// file name has to be derived from the class identity, never from a generating case's slug.
export function pageObjectPath(className: string, site?: string): string {
  const kebabName = toKebabCase(className.replace(/Page$/, ''));
  return path.join(pomPagesDir(site), `${kebabName}.page.ts`);
}

export function componentPath(className: string, site?: string): string {
  const kebabName = toKebabCase(className.replace(/Component$/, ''));
  return path.join(pomComponentsDir(site), `${kebabName}.component.ts`);
}

// Committed, unlike .automation/: which URL segment means which screen is a property of the
// application under test, shared by everyone who records against it. Another site has its own file,
// e.g. screens.eventhub.json.
export function screenAliasesPath(site?: string): string {
  return path.join(srcDir(), 'pom', site ? `screens.${site}.json` : 'screens.json');
}

export function specPath(caseSlug: string): string {
  return path.join(testsDir(), caseSlug, `${caseSlug}.spec.ts`);
}

// ---------- generated-artifact locations ----------

export function automationDataRoot(): string {
  return resolveFromRepoRoot('.automation');
}

export function rawRecordingsDir(): string {
  return path.join(automationDataRoot(), 'recordings');
}

export function modelsDir(): string {
  return path.join(automationDataRoot(), 'models');
}

export function dedupReportsDir(): string {
  return path.join(automationDataRoot(), 'reports', 'dedup');
}

export function recordingFileName(caseSlug: string, recordedAt: Date): string {
  const stamp = recordedAt.toISOString().replace(/[:.]/g, '-');
  return `${caseSlug}.${stamp}.spec.ts`;
}

export function recordingPath(caseSlug: string, recordedAt: Date): string {
  return path.join(rawRecordingsDir(), recordingFileName(caseSlug, recordedAt));
}

export function modelPath(caseSlug: string): string {
  return path.join(modelsDir(), `${caseSlug}.model.json`);
}

export function dedupReportPath(caseSlug: string): string {
  return path.join(dedupReportsDir(), `${caseSlug}.dedup-report.json`);
}

// One manifest per case, written by convert/flow/dedup and advanced by the local review
// (src/agents/run-local-review.ts); `npm run review -- --status` reads the same directory.
export function reviewsDir(): string {
  return path.join(automationDataRoot(), 'reviews');
}

export function reviewManifestPath(caseSlug: string, dir = reviewsDir()): string {
  return path.join(dir, `${caseSlug}.review.json`);
}

// Forward slashes regardless of OS: these paths are stored in the review manifests and compared as
// strings, where a Windows backslash would be one more thing to normalize.
export function toRepoRelativePosix(absolutePath: string): string {
  return toRepoRelative(absolutePath).split(path.sep).join('/');
}

// ---------- local credentials / auth session ----------

export function localConfigPath(): string {
  return resolveFromRepoRoot('local.config.json');
}

export function authStateDir(): string {
  return resolveFromRepoRoot('.auth');
}

// One file per (environment, user) so switching --user can never load another profile's session.
export function authStatePath(environment: string, userProfile: string): string {
  return path.join(authStateDir(), `${environment}.${userProfile}.json`);
}

// ---------- agent/skill playbook locations ----------

export function agentsDir(): string {
  return resolveFromRepoRoot('.claude', 'agents');
}

export function skillsDir(): string {
  return resolveFromRepoRoot('.claude', 'skills');
}
