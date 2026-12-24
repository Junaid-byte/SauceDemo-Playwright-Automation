import fs from 'node:fs/promises';
import path from 'node:path';
import type { ReviewManifest } from '../core/review-queue';
import { computeReviewScope, type ReviewScope } from '../core/review-scope';
import type { AgentContext } from './types';

// What every local agent reads: the case's manifest and scope, and the project's source files. A
// context is a snapshot: after an agent writes, the orchestrator builds a fresh one, so the next
// agent never works on text that is no longer on disk.

const PROJECT_DIRS = ['src', 'tests'];
const SKIP_DIRS = new Set(['node_modules', '.automation', 'test-results', 'playwright-report']);

async function listTs(root: string, dir: string, out: string[]): Promise<void> {
  let entries: import('node:fs').Dirent[];
  try {
    entries = await fs.readdir(path.join(root, dir), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) await listTs(root, rel, out);
    } else if (entry.name.endsWith('.ts')) {
      out.push(rel);
    }
  }
}

export async function createAgentContext(params: {
  root: string;
  dir: string;
  manifest: ReviewManifest;
  scope?: ReviewScope;
}): Promise<AgentContext> {
  const { root, dir, manifest } = params;
  const scope =
    params.scope ?? (await computeReviewScope(manifest.specPath, manifest.generatedFiles, root));
  const cache = new Map<string, Promise<string | undefined>>();
  const read = (file: string) => {
    const key = file.replace(/\\/g, '/');
    let entry = cache.get(key);
    if (!entry) {
      entry = fs.readFile(path.join(root, key), 'utf-8').catch(() => undefined);
      cache.set(key, entry);
    }
    return entry;
  };
  let project: Promise<Map<string, string>> | undefined;
  const loadProject = async () => {
    const files: string[] = [];
    for (const dirName of PROJECT_DIRS) await listTs(root, dirName, files);
    const map = new Map<string, string>();
    for (const file of files) {
      const text = await read(file);
      if (text !== undefined) map.set(file, text);
    }
    return map;
  };
  return {
    root,
    dir,
    manifest,
    scope,
    read,
    project: () => (project ??= loadProject()),
    runFiles: new Set(
      manifest.generatedFiles.filter((f) => f.status !== 'unchanged').map((f) => f.path),
    ),
    createdFiles: new Set(
      manifest.generatedFiles.filter((f) => f.status === 'created').map((f) => f.path),
    ),
  };
}

/** The files a case's review covers: its scope plus every file its generation wrote. */
export function caseFiles(ctx: AgentContext): string[] {
  return [
    ...new Set([
      ...ctx.scope.files.map((f) => f.path),
      ...ctx.manifest.generatedFiles.map((f) => f.path),
    ]),
  ].filter((file) => file.endsWith('.ts'));
}

export const isSpec = (file: string) => /^tests\/.+\.spec\.ts$/.test(file);
export const isPage = (file: string) => /^src\/pom\/pages\/.+\.ts$/.test(file);
export const isComponent = (file: string) => /^src\/pom\/components\/.+\.ts$/.test(file);
export const isBaseFile = (file: string) => /\/base\.(page|component)\.ts$/.test(file);

/**
 * Members of a component this case is responsible for: all of them when this run created the file,
 * otherwise those its scope lists (the methods the case drives and the locators they use). Undefined
 * means "the whole file".
 */
export function membersInScope(ctx: AgentContext, file: string): Set<string> | undefined {
  if (ctx.createdFiles.has(file)) return undefined;
  const entry = ctx.scope.files.find((f) => f.path === file);
  if (!entry?.members) return entry ? undefined : new Set();
  return new Set(entry.members.map((m) => m.split(/[ (]/)[0]!));
}
