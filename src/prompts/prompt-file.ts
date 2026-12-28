import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { ChatMessage, ExtractMethod } from '../llm/llm-provider.interface';

/** The settings at the top of a prompt file. A typo here should stop the boot. */
const FrontMatter = z.strictObject({
  version: z.string().regex(/^v\d+$/, 'must look like v1, v2, ...'),
  description: z.string().min(1),
  model: z.string().min(1).optional(), // absent → LLM_MODEL
  temperature: z.number().min(0).max(2),
  output: z.enum(['json_object', 'json_schema', 'tool_call']),
  schema: z.enum(['TriageResult']), // the output schemas prompts may ask for
});
export type FrontMatter = z.infer<typeof FrontMatter>;

/** Prompt files use the API's name (json_object); our /extract methods say json_mode. */
export const METHOD_FOR_OUTPUT: Record<FrontMatter['output'], ExtractMethod> = {
  json_object: 'json_mode',
  json_schema: 'json_schema',
  tool_call: 'tool_call',
};

/** Splits a prompt file into its settings and its messages. Throws if it is malformed. */
export function parsePromptFile(source: string): { meta: FrontMatter; messages: ChatMessage[] } {
  const file = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source.replace(/\r\n/g, '\n'));
  if (!file) throw new Error('front matter between two --- lines is missing');
  const meta = FrontMatter.safeParse(parseYaml(file[1]));
  if (!meta.success) throw new Error(z.prettifyError(meta.error));

  const sections = splitByHeading(file[2], /^# (system|examples|user)$/m);
  const names = sections.map((s) => s.name).join(', ');
  if (names !== 'system, user' && names !== 'system, examples, user') {
    throw new Error(`sections must be: system, (examples,) user. Found: ${names || 'none'}`);
  }
  const messages = sections.flatMap(({ name, text }): ChatMessage[] =>
    name === 'examples' ? parseExamples(text) : [{ role: name as 'system' | 'user', content: text }],
  );
  if (messages.some((m) => m.content === '')) throw new Error('a section is empty');
  return { meta: meta.data, messages };
}

/**
 * FEW-SHOT EXAMPLES are fake conversation turns: "when you saw this, you
 * answered that". They must alternate user → assistant, like a real chat.
 */
function parseExamples(text: string): ChatMessage[] {
  const turns = splitByHeading(text, /^## (user|assistant)$/m);
  const alternating = turns.every((t, i) => t.name === (i % 2 === 0 ? 'user' : 'assistant'));
  if (turns.length === 0 || turns.length % 2 !== 0 || !alternating) {
    throw new Error('# examples must alternate "## user" and "## assistant" blocks');
  }
  return turns.map((t) => ({ role: t.name as 'user' | 'assistant', content: t.text }));
}

/** split() with a capture group returns [before, name, text, name, text, ...]. */
function splitByHeading(text: string, heading: RegExp) {
  const parts = text.split(heading);
  if (parts[0].trim() !== '') throw new Error('found text before the first heading');
  const sections: { name: string; text: string }[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    sections.push({ name: parts[i], text: parts[i + 1].trim() });
  }
  return sections;
}

/**
 * Fills the {{name}} placeholders. One pass over the TEMPLATE only, so a
 * customer who types "{{email}}" in their email doesn't trigger a second replacement.
 */
export function fillPlaceholders(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    if (!Object.hasOwn(vars, name)) throw new Error(`prompt variable {{${name}}} was not provided`);
    return vars[name];
  });
}
