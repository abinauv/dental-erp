import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { withoutSecretMembers } from '@/lib/clinic-settings'

const text = z.string().trim().max(500)
// The page sends switches as booleans; older saves hold them as strings.
const flag = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')])

const smsSchema = z.object({
  gateway: z.enum(['MSG91', 'TEXTLOCAL', 'FAST2SMS', 'TWILIO']).default('MSG91'),
  // Left out or blank: keep the one that's saved.
  apiKey: z.string().max(2000).optional(),
  senderId: text.default(''),
  route: text.default('4'),
  enabled: flag.default(true),
})

const emailSchema = z.object({
  smtp_host: text.default(''),
  smtp_port: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim() || '587')
    .refine((v) => /^\d{1,5}$/.test(v) && Number(v) >= 1 && Number(v) <= 65535)
    .default('587'),
  smtp_secure: flag.default(false),
  smtp_user: text.default(''),
  smtp_password: z.string().max(2000).optional(),
  from_name: text.default(''),
  from_email: text.default(''),
  replyTo: text.default(''),
  enabled: flag.default(true),
})

const reviewsSchema = z.object({
  // It is sent to patients, so only a web address.
  google_review_url: z.union([z.literal(''), z.url({ protocol: /^https?$/ }).max(500)]).default(''),
  auto_review_requests: flag.default(false),
  review_request_delay_hours: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim() || '2')
    .default('2'),
})

// GET - Retrieve SMS and email settings. Passwords and keys are never sent:
// `smtp_password_set` / `apiKey_set` say whether one is saved.
export async function GET(request: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const rows = await prisma.setting.findMany({
      where: { hospitalId, category: { in: ['sms', 'email', 'reviews'] } },
      select: { key: true, value: true },
    })
    const values = new Map(rows.map((row) => [row.key, row.value]))

    // The form as it was last saved, or the single settings where there is none.
    const form = (key: string, prefix: string): Record<string, unknown> => {
      const saved = values.get(key)
      if (saved) {
        try {
          return withoutSecretMembers(key, JSON.parse(saved))
        } catch {
          // Unreadable: fall back to the single settings.
        }
      }
      const single: Record<string, string> = {}
      for (const [name, value] of values) {
        if (!name.startsWith(prefix)) continue
        single[name.slice(prefix.length).replace('.', '_')] = value
      }
      return withoutSecretMembers(key, single)
    }

    let reviews: unknown = {}
    try {
      reviews = JSON.parse(values.get('reviews_settings') ?? '{}')
    } catch {
      // Unreadable: shown as not set.
    }

    return NextResponse.json({
      sms: { ...form('sms_settings', 'sms.'), apiKey_set: !!values.get('sms.apiKey') },
      email: {
        ...form('email_settings', 'email.'),
        smtp_password_set: !!values.get('email.smtp.password'),
      },
      reviews,
    })
  } catch (error) {
    logger.error({ err: error }, 'Error fetching communication settings:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch communication settings') },
      { status: 500 }
    )
  }
}

// POST - Save SMS or email settings
export async function POST(request: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const body = await request.json()
    const { type, settings } = body

    if (!type || !settings) {
      return NextResponse.json(
        { error: await translateError('Type and settings are required') },
        { status: 400 }
      )
    }

    if (type !== 'sms' && type !== 'email' && type !== 'reviews') {
      return NextResponse.json(
        { error: await translateError("Type must be 'sms', 'email', or 'reviews'") },
        { status: 400 }
      )
    }

    const schema = { sms: smsSchema, email: emailSchema, reviews: reviewsSchema }[
      type as 'sms' | 'email' | 'reviews'
    ]
    const parsed = schema.safeParse(settings)
    if (!parsed.success) {
      return NextResponse.json(
        { error: await translateError('Invalid settings'), details: parsed.error.flatten() },
        { status: 400 }
      )
    }

    const saved = new Map(
      (
        await prisma.setting.findMany({
          where: { hospitalId, category: type },
          select: { key: true, value: true },
        })
      ).map((row) => [row.key, row.value])
    )

    const single: { key: string; value: string }[] = []
    if (type === 'sms') {
      const sms = parsed.data as z.infer<typeof smsSchema>
      single.push(
        { key: 'sms.gateway', value: sms.gateway },
        { key: 'sms.senderId', value: sms.senderId },
        { key: 'sms.route', value: sms.route || '4' },
        { key: 'sms.enabled', value: String(sms.enabled) }
      )
      if (sms.apiKey) single.push({ key: 'sms.apiKey', value: sms.apiKey })
    } else if (type === 'email') {
      const email = parsed.data as z.infer<typeof emailSchema>
      // A saved password is only ever used with the server and account it was
      // entered for.
      const moved =
        (saved.get('email.smtp.host') ?? '').toLowerCase() !== email.smtp_host.toLowerCase() ||
        (saved.get('email.smtp.user') ?? '') !== email.smtp_user
      if (!email.smtp_password && moved && saved.get('email.smtp.password') && email.smtp_host) {
        return NextResponse.json(
          {
            error: await translateError(
              'Enter the SMTP password again when you change the mail server or the username.'
            ),
            code: 'SMTP_PASSWORD_REQUIRED',
          },
          { status: 400 }
        )
      }
      single.push(
        { key: 'email.smtp.host', value: email.smtp_host },
        { key: 'email.smtp.port', value: email.smtp_port },
        { key: 'email.smtp.secure', value: String(email.smtp_secure) },
        { key: 'email.smtp.user', value: email.smtp_user },
        { key: 'email.from.name', value: email.from_name },
        { key: 'email.from.email', value: email.from_email },
        { key: 'email.replyTo', value: email.replyTo },
        { key: 'email.enabled', value: String(email.enabled) }
      )
      if (email.smtp_password) {
        single.push({ key: 'email.smtp.password', value: email.smtp_password })
      } else if (!email.smtp_host) {
        // The server was cleared, so its password goes too.
        single.push({ key: 'email.smtp.password', value: '' })
      }
    } else {
      const reviews = parsed.data as z.infer<typeof reviewsSchema>
      single.push(
        { key: 'google_review_url', value: reviews.google_review_url },
        { key: 'auto_review_requests', value: String(reviews.auto_review_requests) },
        { key: 'review_request_delay_hours', value: reviews.review_request_delay_hours }
      )
    }

    // The form as a whole, for the page to show again, without its secrets;
    // the single settings are what the app sends with.
    const settingKey = `${type}_settings`
    const form = JSON.stringify(withoutSecretMembers(settingKey, parsed.data))
    await prisma.$transaction([
      prisma.setting.upsert({
        where: { hospitalId_key: { key: settingKey, hospitalId } },
        update: { value: form, type: 'json', category: type },
        create: {
          key: settingKey,
          value: form,
          type: 'json',
          category: type,
          description: `${type.toUpperCase()} configuration settings`,
          hospitalId,
        },
      }),
      ...single.map(({ key, value }) =>
        prisma.setting.upsert({
          where: { hospitalId_key: { key, hospitalId } },
          update: { value },
          create: { key, value, category: type, type: 'string', hospitalId },
        })
      ),
    ])

    return NextResponse.json({
      success: true,
      message: `${type.toUpperCase()} settings saved successfully`,
    })
  } catch (error) {
    logger.error({ err: error }, 'Error saving communication settings:')
    return NextResponse.json(
      { error: await translateError('Failed to save communication settings') },
      { status: 500 }
    )
  }
}
