import { createHash } from 'node:crypto';
import path from 'node:path';
import { exists, readJson, readTextFile } from './file-utils';
import { pageObjectClassNameForCase } from './naming';
import { modelPath, pageObjectPath, specPath, toRepoRelative } from './paths';
import type { PomModel } from './types';

// A conversion rebuilds a case's page object and spec from the recording, so anything added to them
// since (assertions hardened by assertion-architect, an @smoke tag) would be lost. Each conversion
// therefore stores a hash of both files in the case's model, and the next one refuses to replace a
// file that no longer matches. Components are not covered because they don't need it: conversion
// only ever adds members to an existing component.

export class EditedFilesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EditedFilesError';
  }
}

// Line endings are ignored: with core.autocrlf, git rewrites them on checkout, and that is not an edit.
function contentHash(content: string): string {
  return createHash('sha256').update(content.replace(/\r\n/g, '\n')).digest('hex');
}

// Repo-relative with forward slashes, so moving or renaming the project folder doesn't invalidate it.
function hashKey(filePath: string): string {
  return toRepoRelative(filePath).split(path.sep).join('/');
}

export async function hashGeneratedFiles(filePaths: string[]): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {};
  for (const filePath of filePaths) {
    hashes[hashKey(filePath)] = contentHash(await readTextFile(filePath));
  }
  return hashes;
}

/**
 * Throws EditedFilesError when regenerating this case would discard work, before anything is
 * written. A file that exists with no stored hash counts too. That is a hand-written file, or one
 * generated in another checkout (.automation/ is gitignored), and the two can't be told apart.
 */
export async function assertSafeToRegenerate(params: {
  caseSlug: string;
  caseTitle: string;
  /** Site name from src/pom/sites.json; omitted, the default site. */
  site?: string;
  overwrite?: boolean;
}): Promise<void> {
  if (params.overwrite) return;

  const storedModelPath = modelPath(params.caseSlug);
  const hashes = (await exists(storedModelPath))
    ? ((await readJson<Partial<PomModel>>(storedModelPath)).generatedHashes ?? {})
    : {};

  const blocked: string[] = [];
  const targets = [
    pageObjectPath(pageObjectClassNameForCase(params.caseTitle), params.site),
    specPath(params.caseSlug),
  ];
  for (const filePath of targets) {
    if (!(await exists(filePath))) continue;
    const expected = hashes[hashKey(filePath)];
    if (expected === contentHash(await readTextFile(filePath))) continue;
    const reason = expected
      ? 'edited since it was generated'
      : 'already exists, and there is no record here of it being generated';
    blocked.push(`  - ${toRepoRelative(filePath)} (${reason})`);
  }
  if (blocked.length === 0) return;

  throw new EditedFilesError(
    [
      `Not regenerating "${params.caseTitle}", because that would replace:`,
      ...blocked,
      'No files were changed. Add --overwrite to rebuild them from the recording and lose their ' +
        'current content, or use a different --case title.',
    ].join('\n'),
  );
}
