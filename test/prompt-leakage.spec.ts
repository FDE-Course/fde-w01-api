import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadCases, type EvalCase } from '../scripts/eval/score';

const ROOT = join(__dirname, '..');
const PROMPTS = join(ROOT, 'prompts', 'triage');
const evalCases = loadCases(join(ROOT, 'evals', 'triage', 'eval.jsonl'));

const normalise = (text: string) => text.toLowerCase().replace(/\s+/g, ' ');

/**
 * LEAKAGE: if a scoring email is also a few-shot example, the model has already
 * seen the answer and the score is worthless. We compare sentence by sentence,
 * so a shortened or re-wrapped copy is caught too.
 */
function leakedIds(promptText: string, cases: EvalCase[]): string[] {
  const prompt = normalise(promptText);
  return cases
    .filter(({ email, expected }) => {
      const sentences = email.split(/[.!?\n]+/).map((s) => normalise(s).trim());
      const sentenceLeaked = sentences.some((s) => s.length >= 25 && prompt.includes(s));
      const orderIdLeaked = expected.orderId && prompt.includes(expected.orderId.toLowerCase());
      return sentenceLeaked || orderIdLeaked;
    })
    .map((c) => c.id);
}

describe('eval leakage', () => {
  it.each(readdirSync(PROMPTS).filter((f) => f.endsWith('.md')))(
    'prompts/triage/%s contains no email from eval.jsonl',
    (file) => {
      expect(leakedIds(readFileSync(join(PROMPTS, file), 'utf8'), evalCases)).toEqual([]);
    },
  );

  it('the check itself works: it catches every eval email, even re-wrapped', () => {
    for (const c of evalCases) {
      expect(leakedIds(`# examples\n${c.email.replace(/ /g, '\n')}`, evalCases)).toContain(c.id);
    }
  });
});
