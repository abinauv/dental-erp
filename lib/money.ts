import { Prisma } from '@/lib/generated/prisma/client'

/** The most an amount column holds. */
const MAX = 99_999_999.99

/**
 * An amount of money from a request: a number, or a number written as text, with
 * at most two decimals. Null when it isn't one, or isn't above 0 (`zero` also
 * allows 0). A Decimal, because adding to a text joins the digits instead.
 */
export function moneyFrom(value: unknown, options: { zero?: boolean } = {}): Prisma.Decimal | null {
  const text = typeof value === 'string' ? value.trim() : value
  if (typeof text === 'string' ? !/^\d{1,8}(\.\d{1,2})?$/.test(text) : typeof text !== 'number') {
    return null
  }
  const number = Number(text)
  if (!Number.isFinite(number) || number < 0 || number > MAX) return null
  // 0.1 + 0.2 is meant as 0.3; 10.005 isn't an amount.
  const cents = Math.round(number * 100)
  if (Math.abs(number * 100 - cents) > 1e-4) return null
  if (cents === 0 && !options.zero) return null
  return new Prisma.Decimal(cents).div(100)
}
