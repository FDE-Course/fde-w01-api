import { Controller, Get } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FILE = join(__dirname, '..', '..', 'evals', 'triage', 'explore.jsonl');

/**
 * GET /dev/triage-samples: example emails for the console's Triage panel.
 * Only explore.jsonl: tuning a prompt against eval.jsonl would spoil the score.
 * Registered only outside production (see app.module.ts).
 */
@Controller('dev/triage-samples')
export class TriageSamplesController {
  @Get()
  samples() {
    const rows = readFileSync(FILE, 'utf8').trim().split('\n');
    return rows.map((row) => {
      const { id, email, notes } = JSON.parse(row) as { id: string; email: string; notes: string };
      return { id, email, notes };
    });
  }
}
