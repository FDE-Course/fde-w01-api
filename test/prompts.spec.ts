import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPrompts, PROMPTS_DIR } from '../src/prompts/prompt-registry';

/** Writes prompts/demo/<version>.md files into a temp folder. */
function promptsDir(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'prompts-'));
  mkdirSync(join(dir, 'demo'));
  for (const [version, text] of Object.entries(files)) {
    writeFileSync(join(dir, 'demo', `${version}.md`), text);
  }
  return dir;
}

const file = (version: string, body: string, output = 'json_object') =>
  `---\nversion: ${version}\ndescription: demo\ntemperature: 0\noutput: ${output}\nschema: TriageResult\n---\n${body}`;
const BODY = '# system\nBe brief.\n\n# user\nHello {{name}}\n';

describe('prompt registry', () => {
  it('loads the real prompt files', () => {
    const triage = loadPrompts(PROMPTS_DIR).get('triage')!;
    expect(triage[0].version).toBe('v1');
    for (const prompt of triage) {
      expect(prompt.messages({ email: 'MY EMAIL' }).at(-1)?.content).toContain('MY EMAIL');
    }
  });

  it('sorts versions as numbers: v2 before v10', () => {
    const dir = promptsDir({ v10: file('v10', BODY), v2: file('v2', BODY) });
    const versions = loadPrompts(dir).get('demo')!;
    expect(versions.map((p) => p.version)).toEqual(['v2', 'v10']);
  });

  it('fills {{variables}}, once, and throws when one is missing', () => {
    const [prompt] = loadPrompts(promptsDir({ v1: file('v1', BODY) })).get('demo')!;
    expect(prompt.messages({ name: "$& {{name}} it's me" })).toEqual([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: "Hello $& {{name}} it's me" }, // customer text stays untouched
    ]);
    expect(() => prompt.messages({})).toThrow('{{name}} was not provided');
  });

  it('examples become alternating messages between system and user', () => {
    const body =
      '# system\nS\n\n# examples\n\n## user\nQ1\n\n## assistant\nA1\n\n## user\nQ2\n\n## assistant\nA2\n\n# user\n{{q}}';
    const [prompt] = loadPrompts(promptsDir({ v1: file('v1', body) })).get('demo')!;
    const messages = prompt.messages({ q: 'Q3' });
    expect(messages.map((m) => m.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
    ]);
    expect(messages.map((m) => m.content)).toEqual(['S', 'Q1', 'A1', 'Q2', 'A2', 'Q3']);
  });

  it.each([
    ['bad front matter', file('v1', BODY, 'yaml_please'), /output/],
    ['no front matter', BODY, /front matter/],
    ['version differs from the file name', file('v2', BODY), /does not match the file name/],
    ['missing user section', file('v1', '# system\nS\n'), /sections must be/],
    [
      'an example without an answer',
      file('v1', '# system\nS\n# examples\n## user\nQ\n# user\nQ'),
      /must alternate/,
    ],
  ])('%s → error with the file path', (_, text, reason) => {
    const dir = promptsDir({ v1: text });
    expect(() => loadPrompts(dir)).toThrow(join(dir, 'demo', 'v1.md'));
    expect(() => loadPrompts(dir)).toThrow(reason);
  });
});
