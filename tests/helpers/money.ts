import { Prisma } from '@/lib/generated/prisma/client'

const AMOUNTS = ['totalAmount', 'paidAmount', 'balanceAmount', 'amount', 'refundAmount']

/** A row as Prisma returns it: its amounts are decimals, not numbers. */
export function asRow(row: Record<string, unknown>): any {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      AMOUNTS.includes(key) && typeof value === 'number' ? new Prisma.Decimal(value) : value,
    ])
  )
}
