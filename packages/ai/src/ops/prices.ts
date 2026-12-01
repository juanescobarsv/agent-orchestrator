import type { LlmUsage } from "../llm/types";

export const PRICE_TABLE_DATE = "2026-11-29";

interface ModelPrice {
  input: number;
  output: number;
  cached: number;
}

const PRICES_USD_PER_MTOK: Record<"haiku" | "sonnet", ModelPrice> = {
  haiku: { input: 1, output: 5, cached: 0.1 },
  sonnet: { input: 3, output: 15, cached: 0.3 },
};

export function costUsd(model: string, usage: LlmUsage): number {
  const lower = model.toLowerCase();
  const family = (["haiku", "sonnet"] as const).find((f) => lower.includes(f));
  if (!family) throw new Error(`no list price for model "${model}"`);
  const p = PRICES_USD_PER_MTOK[family];
  return (
    (usage.inputTokens * p.input + usage.outputTokens * p.output + usage.cachedTokens * p.cached) /
    1_000_000
  );
}
