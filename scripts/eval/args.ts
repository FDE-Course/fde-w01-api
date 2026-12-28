import { parseArgs } from 'node:util';

/**
 * IMPORT THIS FILE FIRST. ConfigModule validates the env at the moment
 * AppModule is imported, so --provider and --model must be in process.env by then.
 */
export const args = readArgs();

function readArgs() {
  try {
    const { values } = parseArgs({
      options: {
        prompt: { type: 'string', default: 'triage' },
        versions: { type: 'string' },
        set: { type: 'string', default: 'eval' },
        provider: { type: 'string' },
        model: { type: 'string' },
        'min-category': { type: 'string', default: '0' },
      },
    });
    const { prompt, set, provider, model } = values;
    const minCategory = Number(values['min-category']);
    if (prompt !== 'triage') throw new Error(`no eval for prompt "${prompt}"`);
    if (set !== 'eval' && set !== 'explore') throw new Error('--set must be eval or explore');
    if (Number.isNaN(minCategory)) throw new Error('--min-category must be a number, e.g. 90');
    applyEnvOverrides(provider, model);
    return { versions: values.versions?.split(',').map((v) => v.trim()), set, minCategory };
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}

function applyEnvOverrides(provider?: string, model?: string): void {
  try {
    process.loadEnvFile('.env'); // never overwrites variables that are already set
  } catch {
    // no .env: variables come from the real environment
  }
  const configured = process.env.LLM_PROVIDER ?? 'mock';
  if (provider && provider !== 'mock' && provider !== configured) {
    // LLM_API_KEY belongs to the configured provider: don't send it to another company.
    throw new Error(`--provider ${provider}: the key in .env is for "${configured}"`);
  }
  if (provider) process.env.LLM_PROVIDER = provider;
  if (model) process.env.LLM_MODEL = model;
}
