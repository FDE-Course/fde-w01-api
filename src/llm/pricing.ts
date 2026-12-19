import { Logger } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ModelPrice {
  inputPerMTok: number; // USD per 1,000,000 input tokens
  outputPerMTok: number; // USD per 1,000,000 output tokens
}

/** <repo>/config/pricing.json — same relative path from src/llm and dist/llm. */
export const PRICING_FILE = join(__dirname, '..', '..', 'config', 'pricing.json');

/**
 * Price table, loaded once from a COMMITTED JSON file: prices change more
 * often than code, and a reviewer can see every price change in a diff.
 */
export function loadPricing(file = PRICING_FILE): Record<string, ModelPrice> {
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(raw).filter(([model]) => !model.startsWith('_')),
  ) as Record<string, ModelPrice>;
}

const PRICES = loadPricing();
const warned = new Set<string>();

/**
 * cost = input/1e6 × inputPrice + output/1e6 × outputPrice, rounded to 6 decimals
 * (the `numeric(12,6)` column). Unknown model → null (NOT 0: "we don't know"
 * must not look like "it was free"), and a warning once per model.
 */
export function computeCostUsd(
  model: string,
  usage: { inputTokens: number; outputTokens: number },
  prices: Record<string, ModelPrice> = PRICES,
): number | null {
  const price = prices[model];
  if (!price) {
    if (!warned.has(model)) {
      warned.add(model);
      new Logger('Pricing').warn(`no price for model "${model}" in config/pricing.json`);
    }
    return null;
  }
  const cost =
    (usage.inputTokens / 1e6) * price.inputPerMTok +
    (usage.outputTokens / 1e6) * price.outputPerMTok;
  return Math.round(cost * 1e6) / 1e6;
}
