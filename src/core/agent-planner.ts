import fs from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import { exists, listFiles, readTextFile } from './file-utils';
import { agentsDir, skillsDir } from './paths';
import type { AgentKind, AgentName, AgentSummary } from './types';

// Discovers whatever .claude/agents/*.md and .claude/skills/*/SKILL.md files actually exist —
// never a hardcoded agent list, so this stays correct as agents/skills are added or removed.
// No live LLM/API calls happen here or anywhere downstream of it: this is purely local file
// discovery and markdown parsing, used to attach descriptive metadata to pipeline run reports.
export async function discoverAgents(): Promise<AgentSummary[]> {
  const agentFiles = await listFiles(agentsDir(), '.md');
  const skillFiles = await listSkillFiles();
  const [agents, skills] = await Promise.all([
    Promise.all(agentFiles.map((filePath) => summarizeFile(filePath, 'agent'))),
    Promise.all(skillFiles.map((filePath) => summarizeFile(filePath, 'skill'))),
  ]);
  return [...agents, ...skills];
}

export async function getAgentByName(name: AgentName): Promise<AgentSummary | undefined> {
  const agents = await discoverAgents();
  return agents.find((agent) => agent.name === name);
}

async function listSkillFiles(): Promise<string[]> {
  let entries: Dirent[];
  try {
    entries = await fs.readdir(skillsDir(), { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillFile = path.join(skillsDir(), entry.name, 'SKILL.md');
    if (await exists(skillFile)) files.push(skillFile);
  }
  return files;
}

async function summarizeFile(filePath: string, kind: AgentKind): Promise<AgentSummary> {
  const content = await readTextFile(filePath);
  const { fields, tools, body } = parseFrontmatter(content);
  return {
    name: fields.name ?? path.basename(filePath, path.extname(filePath)),
    kind,
    filePath,
    description: fields.description ?? '',
    tools,
    responsibilities: extractResponsibilities(body),
  };
}

interface ParsedFrontmatter {
  fields: Record<string, string>;
  tools: string[];
  body: string;
}

// Handles the flat `key: value` + one `tools:` block-list shape used by every agent/skill file
// in this repo today — a hand-rolled parser rather than a new js-yaml/gray-matter dependency
// for three small, known files.
function parseFrontmatter(content: string): ParsedFrontmatter {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(content);
  if (!match) return { fields: {}, tools: [], body: content };

  const frontmatterBlock = match[1] ?? '';
  const body = match[2] ?? '';
  const fields: Record<string, string> = {};
  const tools: string[] = [];
  let currentListKey: string | undefined;

  for (const line of frontmatterBlock.split(/\r?\n/)) {
    const listItemMatch = /^\s*-\s+(.+)$/.exec(line);
    if (listItemMatch && currentListKey === 'tools') {
      tools.push(listItemMatch[1]!.trim());
      continue;
    }
    const kvMatch = /^([\w-]+):\s*(.*)$/.exec(line);
    if (kvMatch) {
      const key = kvMatch[1]!;
      const value = kvMatch[2]!.trim();
      if (value) {
        fields[key] = value;
        currentListKey = undefined;
      } else {
        currentListKey = key;
      }
    }
  }

  return { fields, tools, body };
}

const PRIORITY_HEADINGS = ['Responsibilities', 'Rules', 'Steps', 'Conventions'];

function extractResponsibilities(body: string): string[] {
  const lines = body.split(/\r?\n/);
  for (const heading of PRIORITY_HEADINGS) {
    const bullets = extractBulletsUnderHeading(lines, heading);
    if (bullets.length > 0) return bullets;
  }
  return extractFirstBulletList(lines);
}

function extractBulletsUnderHeading(lines: string[], heading: string): string[] {
  const headingIndex = lines.findIndex((line) =>
    new RegExp(`^##\\s+${heading}\\b`).test(line.trim()),
  );
  if (headingIndex === -1) return [];
  return collectBullets(lines.slice(headingIndex + 1), (line) => /^##\s+/.test(line.trim()));
}

function extractFirstBulletList(lines: string[]): string[] {
  const firstBulletIndex = lines.findIndex((line) => /^\s*-\s+\S/.test(line));
  if (firstBulletIndex === -1) return [];
  return collectBullets(lines.slice(firstBulletIndex), (line) => line.trim().length === 0);
}

// Joins line-wrapped continuation text back onto the preceding bullet — markdown prose in these
// files is commonly hard-wrapped at ~100 chars, which would otherwise truncate each bullet
// mid-sentence.
function collectBullets(lines: string[], stopAt: (line: string) => boolean): string[] {
  const bullets: string[] = [];
  for (const line of lines) {
    if (stopAt(line)) break;
    const bulletMatch = /^\s*-\s+(.+)$/.exec(line);
    if (bulletMatch) {
      bullets.push(bulletMatch[1]!.trim());
      continue;
    }
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      if (bullets.length > 0) break;
      continue;
    }
    const last = bullets[bullets.length - 1];
    if (last !== undefined) bullets[bullets.length - 1] = `${last} ${trimmed}`;
  }
  return bullets;
}
