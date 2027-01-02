import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { emailService } from '@/lib/services/email.service'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { errorForUser } from '@/lib/user-error'
import { findMissingLink } from '@/lib/services/message-links'

// Query-string filters for GET. Dates may be plain dates or full timestamps.
const historySchema = z.object({
  patientId: z.string().optional(),
  email: z.string().optional(),
  status: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
})

// An attachment carries its own content; anything else in it is refused.
const attachmentsSchema = z
  .array(
    z.strictObject({
      filename: z.string().min(1).max(200),
      content: z.string().max(10_000_000),
      contentType: z.string().max(200).optional(),
    })
  )
  .max(10)
  .optional()

const sendEmailSchema = z.object({
  to: z.string().email(),
  subject: z.string().min(1).max(500),
  body: z.string().min(1).max(500_000),
  patientId: z.string().optional(),
  templateId: z.string().optional(),
  attachments: attachmentsSchema,
  scheduledFor: z.string().datetime().optional(),
})

const sendWithTemplateSchema = z.object({
  to: z.string().email(),
  templateId: z.string(),
  variables: z.record(z.string(), z.union([z.string().max(5000), z.number(), z.boolean()])),
  attachments: attachmentsSchema,
  patientId: z.string().optional(),
})

// POST /api/communications/email - Send email
export async function POST(req: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'RECEPTIONIST'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const body = await req.json()

    // Check if it's a template-based email
    if (body.templateId && body.variables) {
      const data = sendWithTemplateSchema.parse(body)

      const missing = await findMissingLink(hospitalId, [data.patientId], data.templateId)
      if (missing) {
        return NextResponse.json({ error: await translateError(missing) }, { status: 404 })
      }

      const emailLogId = await emailService.sendWithTemplate(
        hospitalId,
        data.to,
        data.templateId,
        data.variables,
        data.attachments,
        data.patientId
      )

      return NextResponse.json({
        success: true,
        emailLogId,
        message: 'Email sent successfully',
      })
    } else {
      const data = sendEmailSchema.parse(body)

      const missing = await findMissingLink(hospitalId, [data.patientId], data.templateId)
      if (missing) {
        return NextResponse.json({ error: await translateError(missing) }, { status: 404 })
      }

      const emailLogId = await emailService.sendEmail({
        to: data.to,
        subject: data.subject,
        body: data.body,
        patientId: data.patientId,
        templateId: data.templateId,
        attachments: data.attachments,
        scheduledFor: data.scheduledFor ? new Date(data.scheduledFor) : undefined,
        hospitalId,
      })

      return NextResponse.json({
        success: true,
        emailLogId,
        message: data.scheduledFor ? 'Email scheduled successfully' : 'Email sent successfully',
      })
    }
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: await translateError('Validation failed'), details: error.issues },
        { status: 400 }
      )
    }

    logger.error({ err: error }, 'Email send error:')
    return NextResponse.json(
      { error: await translateError(errorForUser(error, 'Failed to send email')) },
      { status: 500 }
    )
  }
}

// GET /api/communications/email - Get email history
export async function GET(req: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'RECEPTIONIST'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const searchParams = req.nextUrl.searchParams
    const query = historySchema.safeParse({
      patientId: searchParams.get('patientId') || undefined,
      email: searchParams.get('email') || undefined,
      status: searchParams.get('status') || undefined,
      from: searchParams.get('from') || undefined,
      to: searchParams.get('to') || undefined,
      limit: searchParams.get('limit') || undefined,
    })
    if (!query.success) {
      return NextResponse.json(
        { error: await translateError('Invalid filters'), details: query.error.flatten() },
        { status: 400 }
      )
    }

    const history = await emailService.getEmailHistory({ ...query.data, hospitalId })

    return NextResponse.json({
      success: true,
      data: history,
      count: history.length,
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Get email history error:')
    return NextResponse.json(
      { error: await translateError('Failed to get email history') },
      { status: 500 }
    )
  }
}
