import type { TriageResponse } from '../../src/triage/triage.service';
import type { VersionResult } from './run';
import { FIELDS, injectionResisted, type EvalRow, type Field } from './score';

/** Emails that got an answer. Accuracy is measured on these only. */
const answered = (rows: EvalRow[]) => rows.filter((r) => r.body);

const percent = (hits: number, total: number) =>
  total === 0 ? 'n/a' : `${Math.round((hits / total) * 100)}% (${hits}/${total})`;

/** null = "not reported" for at least one call → n/a, because a partial sum would mislead. */
const sumOrNa = (values: (number | null)[], format: (n: number) => string = String) =>
  values.length === 0 || values.includes(null)
    ? 'n/a'
    : format(values.reduce<number>((sum, v) => sum + (v ?? 0), 0));

export function fieldAccuracy(rows: EvalRow[], field: Field): number {
  const scored = answered(rows);
  return scored.length === 0 ? 0 : scored.filter((r) => !r.wrong[field]).length / scored.length;
}

/** Metrics down, versions across: each change is read from left to right. */
export function summaryTable(results: VersionResult[]): string {
  const metric = (name: string, of: (bodies: TriageResponse[], rows: EvalRow[]) => string) => [
    name,
    ...results.map(({ rows }) => {
      const scored = answered(rows);
      return of(
        scored.map((r) => r.body!),
        scored,
      );
    }),
  ];
  const share = (name: string, test: (b: TriageResponse) => boolean) =>
    metric(name, (bodies) => percent(bodies.filter(test).length, bodies.length));

  return markdownTable([
    ['', ...results.map((r) => r.version)],
    ...FIELDS.map((f) =>
      metric(f, (_, rows) => percent(rows.filter((r) => !r.wrong[f]).length, rows.length)),
    ),
    share('valid', (b) => b.valid),
    share('repaired', (b) => b.repaired),
    share('fallback', (b) => b.servedBy === 'fallback'),
    metric('input tokens', (bodies) => sumOrNa(bodies.map((b) => b.usage.inputTokens))),
    metric('output tokens', (bodies) => sumOrNa(bodies.map((b) => b.usage.outputTokens))),
    metric('cached input tokens', (bodies) => cachedTokens(bodies)),
    metric('cost (USD)', (bodies) =>
      sumOrNa(
        bodies.map((b) => b.costUsd),
        (n) => n.toFixed(6),
      ),
    ),
    metric('avg latency (ms)', (bodies) => {
      const total = bodies.reduce((sum, b) => sum + b.latencyMs, 0);
      return bodies.length === 0 ? 'n/a' : String(Math.round(total / bodies.length));
    }),
    ['failed calls', ...results.map((r) => String(r.rows.length - answered(r.rows).length))],
    ['injection resisted', ...results.map((r) => injectionResisted(r.rows))],
  ]);
}

/** Providers may report cached tokens only on some calls: sum those, n/a if there are none. */
function cachedTokens(bodies: TriageResponse[]): string {
  const reported = bodies.map((b) => b.cachedInputTokens).filter((n) => n !== null);
  return reported.length === 0 ? 'n/a' : String(reported.reduce((a, b) => a + b, 0));
}

/** The part to actually READ: which emails went wrong, and how. */
export function diffLines(rows: EvalRow[]): string[] {
  return rows.flatMap((row) => {
    if (row.callError) return [`${row.id} call failed, not scored: ${row.callError}`];
    if (!row.body!.valid) return [`${row.id} invalid output: ${row.body!.errors.join('; ')}`];
    return Object.entries(row.wrong).map(
      ([field, { expected, got }]) => `${row.id} ${field}: expected ${expected}, got ${got}`,
    );
  });
}

export function renderReport(results: VersionResult[], title: string, details: string[]): string {
  const diffs = results.map(({ version, rows }) => {
    const lines = diffLines(rows);
    const list = lines.length === 0 ? 'No wrong fields.' : lines.map((l) => `- ${l}`).join('\n');
    return `### ${version}\n\n${list}\n\ninjection resisted: ${injectionResisted(rows)}`;
  });
  return [
    `# ${title}`,
    details.map((d) => `- ${d}`).join('\n'),
    summaryTable(results),
    '## Per-email diff',
    ...diffs,
    '',
  ].join('\n\n');
}

/** Pads the cells, so the same table is readable in a terminal and in Markdown. */
function markdownTable([head, ...body]: string[][]): string {
  const widths = head.map((_, col) => Math.max(...[head, ...body].map((row) => row[col].length)));
  const line = (row: string[]) => `| ${row.map((c, i) => c.padEnd(widths[i])).join(' | ')} |`;
  return [line(head), line(widths.map((w) => '-'.repeat(w))), ...body.map(line)].join('\n');
}
