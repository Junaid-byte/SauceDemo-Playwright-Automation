import path from 'node:path';
import { ESLint } from 'eslint';

/**
 * ESLint's default "stylish" output with file paths relative to the repo. Stylish prints absolute
 * paths, and the VS Code terminal ends a link at a space, so they cannot be opened when the repo
 * folder's own path contains one. clickable-paths.reporter.ts does the same for Playwright.
 */
export default async function shortPaths(results, { cwd }) {
  const stylish = await new ESLint({ cwd }).loadFormatter('stylish');
  return stylish.format(
    results.map((result) => ({ ...result, filePath: path.relative(cwd, result.filePath) })),
  );
}
