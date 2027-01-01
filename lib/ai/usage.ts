/**
 * What the clinic has used of its monthly AI budget (Settings → AI).
 *
 * lib/ai/provider writes an AIUsage row for every call to the AI provider and
 * checks the budget before the next one. The month is the clinic's own.
 */
import { prisma } from '@/lib/prisma'
import { clinicDateTime, clinicNow } from '@/lib/clinic-time'
import { logger } from '@/lib/logger'
import { AIUnavailableError, type AISettings } from './settings'
import { usdRate } from './pricing'

export const AI_BUDGET_REACHED = 'AI_BUDGET_REACHED'

/** The moment the clinic's current month began. */
export function monthStart(timeZone: string | null | undefined, at: Date = new Date()): Date {
  return clinicDateTime(`${clinicNow(timeZone, at).date.slice(0, 7)}-01`, '00:00', timeZone)
}

export interface MonthlySpend {
  currency: string
  /** In the clinic's currency; null when there is no exchange rate for it. */
  spent: number | null
  spentUsd: number
}

export async function getMonthlySpend(hospitalId: string): Promise<MonthlySpend> {
  const hospital = await prisma.hospital.findUnique({
    where: { id: hospitalId },
    select: { currency: true, timezone: true },
  })
  const currency = hospital?.currency || 'INR'
  const sum = await prisma.aIUsage.aggregate({
    _sum: { costUsd: true },
    where: { hospitalId, createdAt: { gte: monthStart(hospital?.timezone) } },
  })
  const spentUsd = Number(sum._sum.costUsd ?? 0)
  const rate = usdRate(currency)
  return { currency, spentUsd, spent: rate === null ? null : spentUsd * rate }
}

/** Throws once the month's estimated cost has reached the clinic's budget. */
export async function assertWithinBudget(hospitalId: string, settings: AISettings): Promise<void> {
  const { spent } = await getMonthlySpend(hospitalId)
  if (spent === null || spent < settings.monthlyBudget) return
  throw new AIUnavailableError(
    'This month’s AI budget is used up. An admin can raise it under Settings → AI.',
    AI_BUDGET_REACHED,
    429
  )
}

export interface UsageRecord {
  hospitalId: string
  userId?: string
  task: string
  provider: string
  model: string
  inputTokens: number
  outputTokens: number
  costUsd: number | null
}

/** Saves what a call used. Never fails the call it reports on. */
export async function recordUsage(record: UsageRecord): Promise<void> {
  try {
    await prisma.aIUsage.create({
      data: { ...record, userId: record.userId ?? null, model: record.model.slice(0, 191) },
    })
  } catch (err) {
    logger.error({ err }, 'AI usage could not be recorded')
  }
}
