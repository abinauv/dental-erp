import { NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { prisma } from '@/lib/prisma'
import { findSecurityUpdate } from '@/lib/services/security-updates'
import type { AdminNotice } from '@/components/layout/admin-notices'

/**
 * GET /api/notices — What an admin should know about this installation: shown on
 * the dashboard (components/layout/admin-notices).
 */
export async function GET() {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN'])
  if (error) return error

  const [update, gateway] = await Promise.all([
    findSecurityUpdate(),
    prisma.paymentGatewayConfig.findUnique({
      where: { hospitalId: hospitalId! },
      select: { provider: true, isEnabled: true, webhookSecret: true },
    }),
  ])

  const notices: AdminNotice[] = []
  if (update) notices.push({ type: 'security-update', ...update })
  if (gateway?.isEnabled && gateway.provider === 'RAZORPAY' && !gateway.webhookSecret) {
    notices.push({ type: 'razorpay-webhook-secret' })
  }
  return NextResponse.json({ notices })
}
