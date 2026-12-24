import fs from 'node:fs/promises';
import path from 'node:path';

export async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function ensureDir(dirPath: string): Promise<void> {
  await fs.mkdir(dirPath, { recursive: true });
}

export async function writeTextFile(filePath: string, content: string): Promise<void> {
  await ensureDir(path.dirname(filePath));
  await fs.writeFile(filePath, content, 'utf-8');
}

export async function readTextFile(filePath: string): Promise<string> {
  return fs.readFile(filePath, 'utf-8');
}

// Re-converting a case that hasn't changed must leave its generated files alone — rewriting
// byte-identical content churns mtimes, shows up as a spurious diff, and makes the pipeline's
// per-file status report lie about what it did. Line endings are not a change: with core.autocrlf,
// git checks these files out as CRLF while Prettier always renders LF.
export async function writeTextFileIfChanged(
  filePath: string,
  content: string,
): Promise<'created' | 'updated' | 'unchanged'> {
  let existing: string | undefined;
  try {
    existing = await fs.readFile(filePath, 'utf-8');
  } catch {
    existing = undefined;
  }
  if (existing === undefined) {
    await writeTextFile(filePath, content);
    return 'created';
  }
  if (existing.replace(/\r\n/g, '\n') === content.replace(/\r\n/g, '\n')) return 'unchanged';
  await writeTextFile(filePath, content);
  return 'updated';
}

export async function writeJson<T>(filePath: string, data: T): Promise<void> {
  await writeTextFile(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

export async function readJson<T>(filePath: string): Promise<T> {
  return JSON.parse(await readTextFile(filePath)) as T;
}

export async function listFiles(dirPath: string, extension?: string): Promise<string[]> {
  let entries: string[];
  try {
    entries = await fs.readdir(dirPath);
  } catch {
    return [];
  }
  return entries
    .filter((entry) => !extension || entry.endsWith(extension))
    .map((entry) => path.join(dirPath, entry));
}

export async function latestByMtime(filePaths: string[]): Promise<string | undefined> {
  if (filePaths.length === 0) return undefined;
  const stats = await Promise.all(filePaths.map((filePath) => fs.stat(filePath)));
  let latestIndex = 0;
  for (let i = 1; i < stats.length; i += 1) {
    const current = stats[i];
    const latest = stats[latestIndex];
    if (current && latest && current.mtimeMs > latest.mtimeMs) latestIndex = i;
  }
  return filePaths[latestIndex];
}

export async function removeFile(filePath: string): Promise<void> {
  try {
    await fs.unlink(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}
