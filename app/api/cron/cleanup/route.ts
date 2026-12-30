/**
 * POST /api/cron/cleanup
 *
 * Data-retention cron job (Phase 6.2).
 * Deletes AI conversations and skill executions older than 90 days.
 * Removes expired AIInsight records, clinic by clinic.
 *
 * Secured via CRON_SECRET env var (Bearer token).
 * Schedule: daily at 2:00 AM IST.
 */

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { translateError } from '@/lib/i18n/api-messages'
import { runWithSystemContext } from '@/lib/audit-context'

const RETENTION_DAYS = 90

export async function POST(req: NextRequest) {
  const authHeader = req.headers.get('Authorization')
  if (!authHeader || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
  }

  const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000)
  const now = new Date()
  let conversations = 0
  let executions = 0
  let expiredInsights = 0

  const hospitals = await prisma.hospital.findMany({ select: { id: true } })
  for (const hospital of hospitals) {
    await runWithSystemContext({ reason: 'cron', hospitalId: hospital.id }, async () => {
      const [c, e, i] = await Promise.all([
        prisma.aIConversation.deleteMany({
          where: { hospitalId: hospital.id, createdAt: { lt: cutoff } },
        }),
        prisma.aISkillExecution.deleteMany({
          where: { hospitalId: hospital.id, createdAt: { lt: cutoff } },
        }),
        prisma.aIInsight.deleteMany({
          where: { hospitalId: hospital.id, expiresAt: { lt: now } },
        }),
      ])
      conversations += c.count
      executions += e.count
      expiredInsights += i.count
    })
  }

  return NextResponse.json({
    success: true,
    retentionDays: RETENTION_DAYS,
    cutoffDate: cutoff.toISOString(),
    deleted: {
      conversations,
      executions,
      expiredInsights,
    },
  })
}
