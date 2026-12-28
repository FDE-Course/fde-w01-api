import { setTimeout as sleep } from 'node:timers/promises';
import type { TriageService } from '../../src/triage/triage.service';
import { failedRow, scoreRow, type EvalCase, type EvalRow } from './score';

export interface VersionResult {
  version: string;
  rows: EvalRow[];
}

/** Every version × every email, one call at a time (free tiers limit requests per minute). */
export async function runEval(
  triage: Pick<TriageService, 'triage'>,
  cases: EvalCase[],
  versions: string[],
  opts: { delayMs?: number; onRow?: (version: string, row: EvalRow) => void } = {},
): Promise<VersionResult[]> {
  const results: VersionResult[] = [];
  for (const version of versions) {
    const rows: EvalRow[] = [];
    for (const testCase of cases) {
      const row = await runCase(triage, testCase, version);
      rows.push(row);
      opts.onRow?.(version, row);
      await sleep(opts.delayMs ?? 0);
    }
    results.push({ version, rows });
  }
  return results;
}

async function runCase(triage: Pick<TriageService, 'triage'>, testCase: EvalCase, version: string) {
  try {
    // useCache: false → skip our Redis response cache. A cached answer costs $0 and takes
    // 0 ms, which would hide the effect of a prompt change on cost and latency.
    const { body } = await triage.triage(testCase.email, {
      promptVersion: version,
      useCache: false,
    });
    return scoreRow(testCase, body);
  } catch (err) {
    return failedRow(testCase, (err as Error).message); // one bad call must not end the run
  }
}
