import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import prisma from '@/lib/prisma'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { POLICY_KEYS } from '@/lib/password-policy.server'

// Only what is enforced. Earlier versions saved more here (password expiry, session
// time, sign-in attempts, two-factor, address lists), and nothing ever read it. Those
// rows stay in the database and are neither shown nor changed.
const securitySettingsSchema = z.object({
  passwordMinLength: z.number().int().min(6).max(32).optional(),
  passwordRequireUppercase: z.boolean().optional(),
  passwordRequireLowercase: z.boolean().optional(),
  passwordRequireNumbers: z.boolean().optional(),
  passwordRequireSpecialChars: z.boolean().optional(),
})

// GET /api/settings/security - Get security settings
export async function GET(req: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const settings = await prisma.setting.findMany({
      where: {
        hospitalId,
        category: 'security',
        key: { in: POLICY_KEYS },
      },
    })

    const securityConfig: any = {}
    settings.forEach((setting) => {
      try {
        securityConfig[setting.key] = JSON.parse(setting.value)
      } catch {
        securityConfig[setting.key] = setting.value
      }
    })

    return NextResponse.json({
      success: true,
      data: securityConfig,
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Get security settings error:')
    return NextResponse.json(
      { error: await translateError('Failed to get security settings') },
      { status: 500 }
    )
  }
}

// POST /api/settings/security - Update security settings
export async function POST(req: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const body = await req.json()
    const data = securitySettingsSchema.parse(body)

    const updatePromises = Object.entries(data).map(([key, value]) => {
      return prisma.setting.upsert({
        where: {
          hospitalId_key: { key, hospitalId },
        },
        create: {
          key: key,
          value: JSON.stringify(value),
          category: 'security',
          description: `Security setting: ${key}`,
          hospitalId,
        },
        update: {
          value: JSON.stringify(value),
        },
      })
    })

    await Promise.all(updatePromises)

    return NextResponse.json({
      success: true,
      message: 'Security settings updated successfully',
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Update security settings error:')
    return NextResponse.json(
      { error: await translateError('Failed to update security settings') },
      { status: 500 }
    )
  }
}
