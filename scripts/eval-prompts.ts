/**
 * Prompt eval: is v3 really better than v2, or does it only feel better?
 *
 *   pnpm eval:prompts --prompt triage --versions v1,v2,v3,v4
 *
 *   --set eval|explore     eval (default) = the scoring set; explore = for trying things out
 *   --provider mock        run offline; the default is LLM_PROVIDER from .env
 *   --model <id>           try another model of the same provider
 *   --min-category <pct>   exit code 1 if a version's category accuracy is lower (a CI gate later)
 *   EVAL_DELAY_MS=4000     slow down for strict free-tier limits (default 250)
 *
 * Calls TriageService directly (no HTTP, auth or rate limit) and writes
 * evals/triage/reports/<timestamp>.md. Needs Postgres and Redis, like the app.
 */
import 'reflect-metadata';
import { args } from './eval/args'; // must stay above AppModule: it sets the env
import { NestFactory } from '@nestjs/core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { AppModule } from '../src/app.module';
import { LLM_PROVIDER, type LlmProvider } from '../src/llm/llm-provider.interface';
import { TriageService } from '../src/triage/triage.service';
import { fieldAccuracy, renderReport, summaryTable } from './eval/report';
import { runEval } from './eval/run';
import { loadCases } from './eval/score';

const TRIAGE_DIR = join(__dirname, '..', 'evals', 'triage');

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['warn', 'error'] });
  try {
    const triage = app.get(TriageService);
    const llm = app.get<LlmProvider>(LLM_PROVIDER);
    const known = triage.versions().map((v) => v.version);
    const versions = args.versions ?? known;
    const unknown = versions.filter((v) => !known.includes(v));
    if (unknown.length > 0) throw new Error(`unknown version ${unknown} (have: ${known})`);

    const cases = loadCases(join(TRIAGE_DIR, `${args.set}.jsonl`));
    console.log(`${versions} × ${cases.length} emails on ${llm.name} / ${llm.model}`);
    const started = new Date();
    const results = await runEval(triage, cases, versions, {
      delayMs: Number(process.env.EVAL_DELAY_MS ?? 250),
      onRow: (_, row) =>
        process.stdout.write(row.callError ? 'E' : Object.keys(row.wrong).length ? 'x' : '.'),
    });

    const file = join(TRIAGE_DIR, 'reports', `${started.toISOString().replace(/[:.]/g, '-')}.md`);
    const details = [
      `Model: ${llm.name} / ${llm.model}`,
      `Set: ${args.set}.jsonl (${cases.length} emails)`,
      `Started: ${started.toISOString()}`,
    ];
    mkdirSync(join(TRIAGE_DIR, 'reports'), { recursive: true });
    writeFileSync(file, renderReport(results, 'Triage prompt eval', details));
    console.log(`\n\n${summaryTable(results)}\n\nreport: ${relative(process.cwd(), file)}`);

    // Always exit 0 for now, unless a threshold was asked for.
    const tooLow = results.filter(
      (r) => fieldAccuracy(r.rows, 'category') * 100 < args.minCategory,
    );
    if (tooLow.length > 0) {
      console.error(`category below ${args.minCategory}%: ${tooLow.map((r) => r.version)}`);
      process.exitCode = 1;
    }
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exitCode = 1; // the eval itself could not run
});
