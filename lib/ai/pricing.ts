/**
 * What AI calls cost, for the usage figures and the monthly budget.
 *
 * Estimates: list prices in US dollars per million tokens, without discounts
 * for cached input. OpenRouter reports the actual cost of each call, which is
 * used instead when it's there. A model that isn't listed has no known price:
 * its tokens are counted, its cost isn't, and the budget can't include it.
 * AI_PRICE_INPUT and AI_PRICE_OUTPUT (dollars per million tokens) fill that gap.
 */

// Checked on 2027-01-01:
//   Claude  https://platform.claude.com/docs/en/about-claude/pricing
//   Gemini  https://aistudio.google.com/docs/pricing
//   OpenAI  https://developers.openai.com/api/docs/pricing
//   others  https://openrouter.ai/api/v1/models
const PRICES: Record<string, readonly [input: number, output: number]> = {
  'claude-opus-5.6': [4, 20],
  'claude-opus-5.5': [4, 20],
  'claude-opus-4.5': [5, 25],
  'claude-sonnet-5.6': [2, 10],
  'claude-sonnet-5.5': [2, 10],
  'claude-haiku-5.5': [0.1, 0.5],
  'gemini-3.5-flash-lite': [0.3, 2.5],
  'gemini-2.5-flash-lite': [0.1, 0.4],
  'gemini-helium': [1.5, 7.5],
  'gemini-4-carbon': [4, 20],
  'gemini-4-neon': [3, 15],
  'gpt-6-luna': [0.1, 0.5],
  'gpt-6.1-terra': [1, 5],
  'gpt-6.2-sol': [2, 10],
  'gpt-6.3-astra': [8, 40],
}

/** `anthropic.claude-opus-5-5`, `anthropic/claude-opus-5.5` … → `claude-opus-5.5` */
function canonical(model: string): string {
  const bare = model
    .toLowerCase()
    .replace(/^.*\//, '')
    .replace(/^.*\banthropic\./, '')
  return bare.startsWith('claude-') ? bare.replace(/-(\d+)-(\d+)$/, '-$1.$2') : bare
}

function envPrice(): readonly [number, number] | null {
  const [input, output] = [process.env.AI_PRICE_INPUT, process.env.AI_PRICE_OUTPUT].map((v) =>
    v?.trim() ? Number(v) : NaN
  )
  return input >= 0 && output >= 0 ? [input, output] : null
}

/** The cost in US dollars, or null when the model's price isn't known. */
export function costInUsd(
  model: string,
  usage: { promptTokens: number; completionTokens: number }
): number | null {
  const price = envPrice() ?? PRICES[canonical(model)]
  if (!price) return null
  return (usage.promptTokens * price[0] + usage.completionTokens * price[1]) / 1_000_000
}

// How much one US dollar is in other currencies: European Central Bank
// reference rates of 2026-12-31, and the fixed rates of the Gulf currencies.
// Good enough for a spending cap; AI_USD_RATE overrides it.
const USD_RATES: Record<string, number> = {
  USD: 1,
  EUR: 0.945,
  GBP: 0.787,
  INR: 93.53,
  AED: 3.6725,
  AUD: 1.543,
  BRL: 5.718,
  CAD: 1.443,
  CHF: 0.87,
  CNY: 6.667,
  CZK: 23.15,
  DKK: 7.063,
  HKD: 7.843,
  HUF: 344.3,
  IDR: 18522,
  ILS: 3.378,
  JPY: 162.6,
  KRW: 1328,
  MXN: 20.03,
  MYR: 4.18,
  NOK: 10.01,
  NZD: 1.873,
  PHP: 64.27,
  PLN: 4.201,
  QAR: 3.64,
  RON: 5.053,
  SAR: 3.75,
  SEK: 10.61,
  SGD: 1.303,
  THB: 34.09,
  TRY: 51.84,
  ZAR: 18.08,
}

/** Units of `currency` per US dollar, or null when there is no rate for it. */
export function usdRate(currency: string): number | null {
  const override = Number(process.env.AI_USD_RATE)
  if (override > 0) return override
  return USD_RATES[currency.toUpperCase()] ?? null
}
