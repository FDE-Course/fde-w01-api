/**
 * Extraction reliability eval — `pnpm eval:extract`
 *
 * For every METHOD × every invoice in evals/invoices/, call ExtractService
 * DIRECTLY (no HTTP: no auth, no rate-limit guard, no cache) and compare with
 * the expected JSON. Prints a table and writes evals/report.md.
 *
 *   LLM_PROVIDER=mock pnpm eval:extract     # offline, free (the mock always returns ONE invoice)
 *   pnpm eval:extract                       # whatever .env selects (Gemini in class)
 *   EVAL_DELAY_MS=4000 pnpm eval:extract    # slower, for strict free-tier RPM limits
 */
import 'reflect-metadata';
import { UnprocessableEntityException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { AppModule } from '../src/app.module';
import { ExtractService } from '../src/extract/extract.service';
import type { Invoice } from '../src/extract/invoice.schema';
import { EXTRACT_METHODS, LLM_PROVIDER, type LlmProvider } from '../src/llm/llm-provider.interface';

const DATA_DIR = join(__dirname, '..', 'evals', 'invoices');
const REPORT = process.env.EVAL_REPORT ?? join(__dirname, '..', 'evals', 'report.md');
const DELAY_MS = Number(process.env.EVAL_DELAY_MS ?? 250); // sequential + small delay = polite to RPM limits

const TEXT_FIELDS = ['invoiceNumber', 'vendorName', 'invoiceDate', 'currency'] as const;
const MONEY_FIELDS = ['subtotal', 'tax', 'total'] as const;
const FIELD_COUNT = TEXT_FIELDS.length + MONEY_FIELDS.length;

interface Case {
  name: string;
  text: string;
  expected: Invoice;
}
interface Tally {
  runs: number;
  valid: number;
  repaired: number;
  fieldsOk: number;
  latencyMs: number;
  costUsd: number;
  unsupported: number;
  failed: number;
  misses: string[];
}

/** Scalar fields: exact match (trimmed, case-insensitive); money: within 0.01. */
function score(got: Invoice, want: Invoice): { ok: number; missed: string[] } {
  const missed: string[] = [];
  for (const f of TEXT_FIELDS) {
    if (got[f].trim().toLowerCase() !== want[f].trim().toLowerCase()) missed.push(f);
  }
  for (const f of MONEY_FIELDS) if (Math.abs(got[f] - want[f]) >= 0.01) missed.push(f);
  return { ok: FIELD_COUNT - missed.length, missed };
}

function loadCases(): Case[] {
  return readdirSync(DATA_DIR)
    .filter((f) => f.endsWith('.txt'))
    .sort()
    .map((f) => {
      const name = f.replace(/\.txt$/, '');
      return {
        name,
        text: readFileSync(join(DATA_DIR, f), 'utf8'),
        expected: JSON.parse(readFileSync(join(DATA_DIR, `${name}.json`), 'utf8')) as Invoice,
      };
    });
}

const pct = (n: number, d: number) => (d === 0 ? '—' : `${Math.round((100 * n) / d)}%`);

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const extract = app.get(ExtractService);
  const llm = app.get<LlmProvider>(LLM_PROVIDER);
  const cases = loadCases();
  const results = new Map<string, Tally>();

  for (const method of EXTRACT_METHODS) {
    const t: Tally = {
      runs: 0,
      valid: 0,
      repaired: 0,
      fieldsOk: 0,
      latencyMs: 0,
      costUsd: 0,
      unsupported: 0,
      failed: 0,
      misses: [],
    };
    results.set(method, t);
    for (const c of cases) {
      if (process.stdout.isTTY) process.stdout.write(`\r${method.padEnd(11)} ${c.name.padEnd(28)}`);
      try {
        const { body } = await extract.extract(c.text, method, { useCache: false });
        t.runs++;
        t.latencyMs += body.latencyMs;
        t.costUsd += body.costUsd ?? 0;
        if (body.repaired) t.repaired++;
        if (body.valid && body.data) {
          t.valid++;
          const { ok, missed } = score(body.data, c.expected);
          t.fieldsOk += ok;
          if (missed.length) t.misses.push(`${c.name}: ${missed.join(', ')}`);
        } else {
          t.misses.push(`${c.name}: INVALID — ${body.errors.slice(0, 2).join('; ')}`);
        }
      } catch (err) {
        if (err instanceof UnprocessableEntityException) t.unsupported++;
        else t.failed++;
        if (!(err instanceof UnprocessableEntityException))
          t.misses.push(`${c.name}: ERROR — ${(err as Error).message}`);
      }
      await sleep(DELAY_MS);
    }
  }
  if (process.stdout.isTTY) process.stdout.write('\r'.padEnd(45) + '\r');

  const header =
    '| method | runs | valid % | repaired % | field accuracy % | avg latency | total cost (USD) | unsupported | errors |';
  const rows = [...results].map(
    ([m, t]) =>
      `| ${m} | ${t.runs} | ${pct(t.valid, t.runs)} | ${pct(t.repaired, t.runs)} | ${pct(t.fieldsOk, t.runs * FIELD_COUNT)} | ${t.runs ? Math.round(t.latencyMs / t.runs) : 0} ms | ${t.costUsd.toFixed(6)} | ${t.unsupported} | ${t.failed} |`,
  );
  const table = [
    header,
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...rows,
  ].join('\n');
  console.log(
    `\nProvider: ${llm.name} (${llm.model}) — ${cases.length} invoices × ${EXTRACT_METHODS.length} methods\n\n${table}\n`,
  );

  const details = [...results]
    .map(
      ([m, t]) =>
        `### ${m}\n\n${t.misses.length ? t.misses.map((x) => `- ${x}`).join('\n') : '- all fields matched'}`,
    )
    .join('\n\n');
  writeFileSync(
    REPORT,
    `# Extraction eval report\n\n- Provider: **${llm.name}** (\`${llm.model}\`)\n- Dataset: ${cases.length} synthetic invoices (\`evals/invoices/\`) × ${EXTRACT_METHODS.length} methods\n- Generated: ${new Date().toISOString()}\n\n` +
      `${table}\n\n**Field accuracy** = share of the ${FIELD_COUNT} scalar fields (${[...TEXT_FIELDS, ...MONEY_FIELDS].join(', ')}) that match the expected JSON — text exact (trimmed, case-insensitive), money within 0.01. Invalid outputs score 0.\n\n## Misses\n\n${details}\n`,
  );
  console.log(`report written to ${REPORT}`);
  await app.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
