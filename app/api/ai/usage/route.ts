/**
 * GET /api/ai/usage
 *
 * Returns AI usage statistics for the authenticated hospital.
 * Admin-only.  Includes all-time totals, this-month totals, a top-10 skill
 * breakdown for the current month, and how much of the budget is used. Costs
 * are estimates, in the clinic's currency; null when there is no exchange rate
 * for it (lib/ai/pricing.ts).
 */

import { NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { prisma } from '@/lib/prisma'
import { getAISettings } from '@/lib/ai/settings'
import { usdRate } from '@/lib/ai/pricing'
import { getMonthlySpend, monthStart as startOfMonth } from '@/lib/ai/usage'

export async function GET() {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN'])
  if (error) return error

  const hid = hospitalId!
  const hospital = await prisma.hospital.findUnique({
    where: { id: hid },
    select: { timezone: true },
  })
  const monthStart = startOfMonth(hospital?.timezone)

  // ---------------------------------------------------------------
  // Parallel fetches
  // ---------------------------------------------------------------
  const [
    totalConvos,
    totalExecs,
    totalInsights,
    monthConvos,
    monthExecs,
    usageAgg,
    monthUsageAgg,
    recentExecs,
    spend,
    settings,
  ] = await Promise.all([
    prisma.aIConversation.count({ where: { hospitalId: hid } }),
    prisma.aISkillExecution.count({ where: { hospitalId: hid } }),
    prisma.aIInsight.count({ where: { hospitalId: hid } }),
    prisma.aIConversation.count({ where: { hospitalId: hid, createdAt: { gte: monthStart } } }),
    prisma.aISkillExecution.count({ where: { hospitalId: hid, createdAt: { gte: monthStart } } }),
    prisma.aIUsage.aggregate({
      _sum: { costUsd: true, inputTokens: true, outputTokens: true },
      where: { hospitalId: hid },
    }),
    prisma.aIUsage.aggregate({
      _sum: { inputTokens: true, outputTokens: true },
      where: { hospitalId: hid, createdAt: { gte: monthStart } },
    }),
    // Fetch this-month executions for in-memory skill grouping
    prisma.aISkillExecution.findMany({
      where: { hospitalId: hid, createdAt: { gte: monthStart } },
      select: { skill: true, cost: true },
    }),
    getMonthlySpend(hid),
    getAISettings(hid),
  ])

  const tokens = (agg: { _sum: { inputTokens: number | null; outputTokens: number | null } }) =>
    (agg._sum.inputTokens ?? 0) + (agg._sum.outputTokens ?? 0)
  const rate = usdRate(spend.currency)

  // ---------------------------------------------------------------
  // Skill breakdown (grouped in JS to avoid groupBy quirks)
  // ---------------------------------------------------------------
  const skillMap = new Map<string, { executions: number; cost: number }>()
  for (const exec of recentExecs) {
    const prev = skillMap.get(exec.skill) || { executions: 0, cost: 0 }
    skillMap.set(exec.skill, {
      executions: prev.executions + 1,
      cost: prev.cost + Number(exec.cost || 0),
    })
  }
  const skillBreakdown = [...skillMap.entries()]
    .map(([skill, data]) => ({ skill, ...data }))
    .sort((a, b) => b.executions - a.executions)
    .slice(0, 10)

  return NextResponse.json({
    allTime: {
      conversations: totalConvos,
      executions: totalExecs,
      insights: totalInsights,
      tokens: tokens(usageAgg),
      cost: rate === null ? null : Number(usageAgg._sum.costUsd ?? 0) * rate,
    },
    thisMonth: {
      conversations: monthConvos,
      executions: monthExecs,
      tokens: tokens(monthUsageAgg),
      cost: spend.spent,
    },
    budget: settings.monthlyBudget,
    skillBreakdown,
  })
}
