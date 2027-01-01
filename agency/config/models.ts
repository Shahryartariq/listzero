/** Agent files say opus, sonnet or haiku, and this says which model that is today. Every model name and price
 * is here and nowhere else. Prices are US dollars for a million tokens, from
 * https://platform.claude.com/docs/en/about-claude/pricing (31 December 2026). */
export const MODELS = {
  opus: "claude-opus-5-6",
  sonnet: "claude-sonnet-5-6",
  haiku: "claude-haiku-5-5",
} as const;

export type ModelName = keyof typeof MODELS;

export interface Price {
  input: number;
  cacheWrite: number;
  cacheWriteHour: number;
  cacheRead: number;
  output: number;
}

const PRICES: Record<string, Price> = {
  [MODELS.opus]: { input: 4, cacheWrite: 5, cacheWriteHour: 8, cacheRead: 0.2, output: 20 },
  [MODELS.sonnet]: { input: 2, cacheWrite: 2.5, cacheWriteHour: 4, cacheRead: 0.1, output: 10 },
  // Haiku costs more for a prompt over 100,000 tokens. The higher price is used, so a bill is never a surprise.
  [MODELS.haiku]: { input: 0.5, cacheWrite: 0.625, cacheWriteHour: 1, cacheRead: 0.05, output: 2.5 },
};

export interface Usage {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWriteHour: number;
  output: number;
}

/** A model we have no price for counts as the dearest one, so the budget errs on the safe side. */
export function costOf(model: string, usage: Usage): number {
  const price = Object.entries(PRICES).find(([name]) => model.startsWith(name))?.[1] ?? PRICES[MODELS.opus]!;
  return (
    (usage.input * price.input +
      usage.cacheRead * price.cacheRead +
      usage.cacheWrite * price.cacheWrite +
      usage.cacheWriteHour * price.cacheWriteHour +
      usage.output * price.output) /
    1_000_000
  );
}
