import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { ChatMessage, ExtractMethod } from '../llm/llm-provider.interface';
import {
  fillPlaceholders,
  METHOD_FOR_OUTPUT,
  parsePromptFile,
  type FrontMatter,
} from './prompt-file';

/** <repo>/prompts — same relative path from src/prompts and dist/prompts. */
export const PROMPTS_DIR = join(__dirname, '..', '..', 'prompts');

export interface Prompt extends FrontMatter {
  name: string;
  method: ExtractMethod; // `output`, translated for llm.extract()
  messages(vars: Record<string, string>): ChatMessage[];
}

/**
 * PROMPTS AS CODE: every prompt is a versioned file, prompts/<name>/<version>.md.
 *
 * NEVER EDIT A VERSION IN PLACE once it has been used. Add v5 instead:
 *  - comparisons: "v4 scored 90%" means nothing if v4 is a different text today;
 *  - rollbacks: going back is one env change (TRIAGE_PROMPT_VERSION=v3).
 * llm_calls stores the version of every call, so old answers stay explainable.
 *
 * Files are read ONCE, at boot: restart the server after adding a version.
 */
@Injectable()
export class PromptRegistry implements OnModuleInit {
  private readonly logger = new Logger(PromptRegistry.name);
  private prompts = new Map<string, Prompt[]>();

  onModuleInit(): void {
    this.load(PROMPTS_DIR); // throws → the app refuses to boot
  }

  /** Tests load small fixture prompts instead, so they don't break when prompts/ changes. */
  load(dir: string): void {
    this.prompts = loadPrompts(dir);
    for (const [name, all] of this.prompts) {
      this.logger.log(`prompt "${name}": ${all.map((p) => p.version).join(', ')}`);
    }
  }

  /** All versions, in order (v2 before v10). Unknown name → empty list. */
  list(name: string): Prompt[] {
    return this.prompts.get(name) ?? [];
  }

  /** undefined = no such version; the caller decides whether that is a 400 or a bug. */
  find(name: string, version: string): Prompt | undefined {
    return this.list(name).find((p) => p.version === version);
  }

  get(name: string, version: string): Prompt {
    const prompt = this.find(name, version);
    if (prompt) return prompt;
    const known = this.list(name).map((p) => p.version);
    throw new Error(`no prompt ${name}/${version} (available: ${known.join(', ') || 'none'})`);
  }
}

/** Reads prompts/<name>/<version>.md. Any invalid file throws, with its path. */
export function loadPrompts(dir: string): Map<string, Prompt[]> {
  const prompts = new Map<string, Prompt[]>();
  for (const folder of readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    const files = readdirSync(join(dir, folder.name)).filter((f) => f.endsWith('.md'));
    const versions = files.map((f) => loadPrompt(folder.name, join(dir, folder.name, f)));
    versions.sort((a, b) => Number(a.version.slice(1)) - Number(b.version.slice(1)));
    prompts.set(folder.name, versions);
  }
  return prompts;
}

function loadPrompt(name: string, path: string): Prompt {
  try {
    const { meta, messages } = parsePromptFile(readFileSync(path, 'utf8'));
    if (meta.version !== basename(path, '.md')) {
      throw new Error(`version "${meta.version}" does not match the file name`);
    }
    return {
      ...meta,
      name,
      method: METHOD_FOR_OUTPUT[meta.output],
      messages: (vars) =>
        messages.map((m) => ({ ...m, content: fillPlaceholders(m.content, vars) })),
    };
  } catch (err) {
    throw new Error(`Invalid prompt file ${path}: ${(err as Error).message}`, { cause: err });
  }
}
