import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileLockHolder } from '../agents/file-lock';
import { runnerAlive } from '../core/review-state';
import { chainSignature } from '../core/locator-ast';
import {
  chainOfExpression,
  hashContent,
  locatorChainsInSource,
  rewriteInitializer,
} from './pom-source';
import type { HealEvent, PersistStatus, ReportedEvent } from './types';

// Applies verified repairs to POM files — after the run, in the reporter's single process, so two
// workers can never edit one file and no review agent is mid-edit on it. For each repaired property:
//
//   persistence allowed?  -> otherwise SKIPPED (CI / report mode / test runs)
//   inside the POM roots? -> otherwise NOT_PERSISTABLE (specs and other files are never written)
//   one replacement only? -> otherwise CONFLICT (two workers healed it differently)
//   file unchanged?       -> otherwise CONFLICT (edited since the heal read it)
//   no active review?     -> otherwise PENDING (a review agent is editing this file)
//   not a duplicate?      -> otherwise DEDUP (dedup-guardian decides about shared locators)
//   back up, rewrite only that initializer, re-read and confirm the new chain, type-check;
//   any failure restores the backup -> ROLLED_BACK.

export interface PersistOptions {
  rootDir: string;
  pomRoots: string[];
  backupsDir: string;
  runId: string;
  allowed: boolean;
  /** Absolute file -> type errors in it. Defaults to an incremental `tsc --noEmit`. */
  typecheck?: (files: string[]) => Promise<Map<string, string[]>>;
  /** A reason to defer writing `fileRel`, or undefined. Defaults to reviewGuard. */
  guard?: (fileRel: string) => Promise<string | undefined>;
  /** Lays out `this.x = <expr>;` at `indent` (Prettier in production). */
  format?: (statement: string, indent: string, filePath: string) => Promise<string>;
}

function under(file: string, roots: string[]): boolean {
  const norm = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  const target = norm(file);
  return roots.some((root) => target.startsWith(norm(root) + path.sep));
}

async function listTsFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  let entries: import('node:fs').Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listTsFiles(full)));
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

function withUpdate(event: HealEvent, status: PersistStatus, detail: string): ReportedEvent {
  return { ...event, pomUpdate: { status, detail } };
}

export async function persistRepairs(events: HealEvent[], options: PersistOptions): Promise<ReportedEvent[]> {
  const results = new Map<HealEvent, ReportedEvent>();
  const groups = new Map<string, HealEvent[]>();

  for (const event of events) {
    if (event.status === 'HEALED_IN_MEMORY') {
      results.set(
        event,
        withUpdate(
          event,
          'NOT_PERSISTABLE',
          event.declaration?.persistable === false
            ? (event.declaration.reason ?? 'not a writable declaration')
            : !event.declaration
              ? 'the locator is not a POM property declaration'
              : 'POM updates are disabled for this run (CI or report mode)',
        ),
      );
    } else if (event.status !== 'HEALED') {
      results.set(event, withUpdate(event, 'SKIPPED', 'nothing verified to write'));
    } else if (!options.allowed || !event.persist || !event.declaration || !event.replacement) {
      results.set(event, withUpdate(event, 'SKIPPED', 'POM updates are disabled for this run'));
    } else {
      const d = event.declaration;
      const key = `${d.file}#${d.className}.${d.property}`;
      groups.set(key, [...(groups.get(key) ?? []), event]);
    }
  }

  const guard = options.guard ?? ((file: string) => reviewGuard(options.rootDir, file));
  const working = new Map<string, { original: string; source: string; groups: HealEvent[][] }>();
  const decide = (group: HealEvent[], status: PersistStatus, detail: string) => {
    for (const event of group) results.set(event, withUpdate(event, status, detail));
  };

  // Every locator chain already declared under the POM roots, for the duplicate check.
  // Keyed by folder as well, because each site's components have their own: another site declaring
  // the same locator is not a duplicate.
  const declared = new Map<string, { file: string; member: string }>();
  const declaredKey = (file: string, signature: string) =>
    `${path.posix.dirname(file)}\u0000${signature}`;
  for (const root of options.pomRoots) {
    for (const file of await listTsFiles(root)) {
      const source = await fs.readFile(file, 'utf-8');
      const rel = path.relative(options.rootDir, file).split(path.sep).join('/');
      for (const [member, chain] of locatorChainsInSource(source, file)) {
        declared.set(declaredKey(rel, chainSignature(chain)), { file: rel, member });
      }
    }
  }

  for (const group of groups.values()) {
    const event = group[0]!;
    const d = event.declaration!;
    const expression = event.replacement!.expression;
    const abs = path.resolve(options.rootDir, d.file);

    if (group.some((e) => e.replacement!.expression !== expression)) {
      decide(group, 'CONFLICT', 'different runs healed this locator to different replacements');
      continue;
    }
    if (!under(abs, options.pomRoots)) {
      decide(group, 'NOT_PERSISTABLE', 'only POM files under src/pom are ever written');
      continue;
    }
    let entry = working.get(abs);
    if (!entry) {
      let original: string;
      try {
        original = await fs.readFile(abs, 'utf-8');
      } catch {
        decide(group, 'CONFLICT', 'the POM file could not be read');
        continue;
      }
      entry = { original, source: original, groups: [] };
      working.set(abs, entry);
    }
    if (hashContent(entry.original) !== d.fileHash) {
      decide(group, 'CONFLICT', 'the file changed after the heal read it; heal it again on the next run');
      continue;
    }
    const deferred = await guard(d.file);
    if (deferred) {
      decide(group, 'PENDING', deferred);
      continue;
    }
    const chain = chainOfExpression(expression);
    if (!chain) {
      decide(group, 'NOT_PERSISTABLE', 'the replacement is not a page-rooted locator chain');
      continue;
    }
    const existing = declared.get(declaredKey(d.file, chainSignature(chain)));
    if (existing && existing.member !== `${d.className}.${d.property}`) {
      decide(
        group,
        'DEDUP',
        `${existing.member} (${existing.file}) already declares this locator; dedup-guardian decides whether to reuse it`,
      );
      continue;
    }
    const rewritten = await rewriteInitializer(
      entry.source,
      abs,
      { className: d.className, property: d.property, expectedPrinted: d.printed },
      expression,
      options.format ? (statement, indent) => options.format!(statement, indent, abs) : undefined,
    );
    if (!rewritten) {
      decide(group, 'CONFLICT', 'the declaration no longer matches the locator that was healed');
      continue;
    }
    const readBack = locatorChainsInSource(rewritten.source, abs).get(`${d.className}.${d.property}`);
    if (!readBack || chainSignature(readBack) !== chainSignature(chain)) {
      decide(group, 'ROLLED_BACK', 'the rewritten declaration did not read back as the verified locator');
      continue;
    }
    entry.source = rewritten.source;
    entry.groups.push(group);
    decide(group, 'PERSISTED', `${d.file}:${rewritten.line}`);
    declared.set(declaredKey(d.file, chainSignature(chain)), { file: d.file, member: `${d.className}.${d.property}` });
  }

  // Write, then type-check; restore any file whose check fails.
  const written: string[] = [];
  for (const [abs, entry] of working) {
    if (entry.source === entry.original) continue;
    const backup = path.join(options.backupsDir, options.runId, path.relative(options.rootDir, abs));
    await fs.mkdir(path.dirname(backup), { recursive: true });
    await fs.writeFile(backup, entry.original, 'utf-8');
    await fs.writeFile(abs, entry.source, 'utf-8');
    written.push(abs);
  }
  if (written.length > 0) {
    const typecheck = options.typecheck ?? ((files) => typecheckFiles(options.rootDir, files));
    let errors: Map<string, string[]>;
    try {
      errors = await typecheck(written);
    } catch (error) {
      errors = new Map(written.map((f) => [f, [`type check could not run: ${String(error)}`]]));
    }
    for (const abs of written) {
      const problems = errors.get(abs);
      if (!problems || problems.length === 0) continue;
      const entry = working.get(abs)!;
      await fs.writeFile(abs, entry.original, 'utf-8');
      for (const group of entry.groups) {
        decide(group, 'ROLLED_BACK', `restored from backup: ${problems[0]}`);
      }
    }
  }

  return events.map((event) => results.get(event)!);
}

/** Type errors per file, from the same incremental tsc the review agents use. */
export function typecheckFiles(rootDir: string, files: string[]): Promise<Map<string, string[]>> {
  const wanted = new Set(files.map((f) => path.resolve(f).toLowerCase()));
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [
        path.join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc'),
        '--noEmit',
        '--incremental',
        '--tsBuildInfoFile',
        '.automation/cache/tsc.tsbuildinfo',
        '-p',
        'tsconfig.json',
      ],
      { cwd: rootDir, maxBuffer: 20 * 1024 * 1024, timeout: 180_000 },
      (error, stdout) => {
        if (error && !stdout) return reject(error);
        const result = new Map<string, string[]>();
        for (const line of stdout.split(/\r?\n/)) {
          const m = /^(.+?)\((\d+),(\d+)\): error (TS\d+: .*)$/.exec(line.trim());
          if (!m) continue;
          const abs = path.resolve(rootDir, m[1]!);
          if (!wanted.has(abs.toLowerCase())) continue;
          result.set(abs, [...(result.get(abs) ?? []), `${m[1]}:${m[2]} ${m[4]}`]);
        }
        resolve(result);
      },
    );
  });
}

interface ManifestLike {
  caseSlug: string;
  status: string;
  runner?: { pid: number; startedAt: string } | null;
  stages?: { agent: string; status: string }[];
  generatedFiles?: { path: string }[];
  scope?: { files?: { path: string }[] };
}

/**
 * Defers a write while a review agent may be editing the same file: the file is locked by an agent
 * applying a fix (src/agents/file-lock.ts), or an active review with a live runner lists the file.
 * The case whose own playback is running (QA_LOCATOR_HEALER_CASE) is not in the way of itself.
 */
export async function reviewGuard(rootDir: string, fileRel: string): Promise<string | undefined> {
  const holder = await fileLockHolder(rootDir, fileRel).catch(() => undefined);
  if (holder !== undefined && holder !== process.pid) {
    return `a review agent (pid ${holder}) is editing this file; the repair is reported but not written`;
  }
  const dir = path.join(rootDir, '.automation', 'reviews');
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return undefined;
  }
  const own = process.env.QA_LOCATOR_HEALER_CASE;
  for (const name of names.filter((n) => n.endsWith('.review.json'))) {
    let m: ManifestLike;
    try {
      m = JSON.parse(await fs.readFile(path.join(dir, name), 'utf-8')) as ManifestLike;
    } catch {
      continue;
    }
    if (m.status !== 'active' || m.caseSlug === own) continue;
    // A stage left `running` by a process that died is not in the way: only a live runner is.
    if (!runnerAlive(m as unknown as Parameters<typeof runnerAlive>[0])) continue;
    const running = (m.stages ?? []).find((s) => s.status === 'running');
    const files = [...(m.generatedFiles ?? []), ...(m.scope?.files ?? [])].map((f) => f.path);
    if (files.includes(fileRel)) {
      return `the ${running?.agent ?? 'review'} agent for "${m.caseSlug}" is working on this file; the repair is reported but not written`;
    }
  }
  return undefined;
}
