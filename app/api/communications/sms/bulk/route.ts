import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { smsService } from '@/lib/services/sms.service'
import { findMissingLink } from '@/lib/services/message-links'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

const bulkSMSSchema = z.object({
  recipients: z
    .array(
      z.object({
        phone: z.string().min(10),
        message: z.string().min(1).max(500),
        patientId: z.string().optional(),
      })
    )
    .min(1)
    .max(100),
  templateId: z.string().optional(),
})

// POST /api/communications/sms/bulk - Send bulk SMS
export async function POST(req: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'RECEPTIONIST'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const body = await req.json()
    const data = bulkSMSSchema.parse(body)

    const missing = await findMissingLink(
      hospitalId,
      data.recipients.map((r) => r.patientId),
      data.templateId
    )
    if (missing) {
      return NextResponse.json({ error: await translateError(missing) }, { status: 404 })
    }

    const results = await smsService.sendBulkSMS(
      data.recipients.map((r) => ({
        phone: r.phone,
        message: r.message,
        patientId: r.patientId,
        templateId: data.templateId,
        hospitalId,
      }))
    )

    const successCount = results.filter((r) => r.success).length
    const failedCount = results.length - successCount

    return NextResponse.json(
      {
        success: failedCount === 0,
        totalRecipients: results.length,
        successCount,
        failedCount,
        results,
      },
      { status: failedCount > 0 ? 207 : 200 }
    )
  } catch (error: unknown) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: await translateError('Invalid request'), details: error.issues },
        { status: 400 }
      )
    }

    logger.error({ err: error }, 'Bulk SMS send error:')
    return NextResponse.json(
      { error: await translateError('Failed to send bulk SMS') },
      { status: 500 }
    )
  }
}
