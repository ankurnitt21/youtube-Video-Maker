import fs from 'node:fs';
import path from 'node:path';

export const PROMPTS_ROOT = path.resolve(process.cwd(), 'prompts');

export type PromptVars = Record<string, string | number | boolean | undefined | null>;
export type PromptFlags = Record<string, boolean>;

export interface LoadedStagePrompt {
  systemInstruction: string;
  userPrompt: string;
  filePath: string;
}

function resolvePromptPath(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || !normalized.endsWith('.md')) {
    throw new Error(`Invalid prompt path: ${relativePath}`);
  }
  const fullPath = path.resolve(PROMPTS_ROOT, normalized);
  if (!fullPath.startsWith(PROMPTS_ROOT + path.sep)) {
    throw new Error(`Prompt path escapes prompts directory: ${relativePath}`);
  }
  return fullPath;
}

function applyConditionalsAndVars(
  template: string,
  vars: PromptVars = {},
  flags: PromptFlags = {}
): string {
  // 1. Evaluate {{#if FLAG}}...{{else}}...{{/if}} and {{#if FLAG}}...{{/if}}
  let output = template.replace(
    /\{\{#if\s+([A-Za-z0-9_]+)\s*\}\}([\s\S]*?)\{\{\/if\}\}/g,
    (_match, flagName: string, body: string) => {
      const enabled = Boolean(flags[flagName]);
      const parts = body.split(/\{\{else\}\}/);
      const chosen = enabled ? parts[0] || '' : parts[1] || '';
      return chosen.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
    }
  );

  // 2. Inject {{VAR}} placeholders using callback replacement (safe for '$' in values)
  output = output.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (fullMatch, key: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, key)) {
      const val = vars[key];
      return val === undefined || val === null ? '' : String(val);
    }
    return fullMatch;
  });

  // Normalize excessive blank lines produced when conditional blocks evaluate empty
  return output.replace(/\n{3,}/g, '\n\n').trim();
}

function extractMarkdownSection(markdown: string, heading: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const target = `## ${heading}`.toLowerCase();
  let capturing = false;
  const collected: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('## ')) {
      if (capturing) break;
      if (trimmed.toLowerCase() === target) {
        capturing = true;
        continue;
      }
    } else if (capturing) {
      collected.push(line);
    }
  }

  return collected.join('\n').trim();
}

export async function loadStagePrompt(
  relativePath: string,
  vars: PromptVars = {},
  flags: PromptFlags = {}
): Promise<LoadedStagePrompt> {
  const fullPath = resolvePromptPath(relativePath);
  let raw: string;
  try {
    raw = await fs.promises.readFile(fullPath, 'utf8');
  } catch {
    throw new Error(`Prompt file missing or unreadable: prompts/${relativePath}`);
  }

  const rawSystem = extractMarkdownSection(raw, 'System Instruction');
  const rawUser = extractMarkdownSection(raw, 'User Prompt');

  if (!rawSystem) {
    throw new Error(`Prompt file prompts/${relativePath} is missing a "## System Instruction" section.`);
  }
  if (!rawUser) {
    throw new Error(`Prompt file prompts/${relativePath} is missing a "## User Prompt" section.`);
  }

  return {
    systemInstruction: applyConditionalsAndVars(rawSystem, vars, flags),
    userPrompt: applyConditionalsAndVars(rawUser, vars, flags),
    filePath: fullPath,
  };
}

export async function loadTemplatePrompt(
  relativePath: string,
  vars: PromptVars = {},
  flags: PromptFlags = {}
): Promise<string> {
  const fullPath = resolvePromptPath(relativePath);
  let raw: string;
  try {
    raw = await fs.promises.readFile(fullPath, 'utf8');
  } catch {
    throw new Error(`Prompt file missing or unreadable: prompts/${relativePath}`);
  }

  const rawTemplate = extractMarkdownSection(raw, 'Prompt Template');
  if (!rawTemplate) {
    throw new Error(`Prompt file prompts/${relativePath} is missing a "## Prompt Template" section.`);
  }

  return applyConditionalsAndVars(rawTemplate, vars, flags);
}
