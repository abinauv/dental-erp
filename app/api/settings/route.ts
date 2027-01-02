import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import prisma from '@/lib/prisma'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { isReservedSetting, settingForResponse } from '@/lib/clinic-settings'

const updateSettingSchema = z.object({
  key: z.string().min(1).max(191),
  value: z.string().max(65_000),
  category: z.string().max(191).optional(),
  description: z.string().max(191).optional(),
})
const bulkSettingsSchema = z.array(updateSettingSchema).max(200)

// Mail, SMS, review and security settings have their own routes, which check
// what they're given (and never show a saved password).
async function reservedSetting() {
  return NextResponse.json(
    { error: await translateError('This setting is changed on its own settings page.') },
    { status: 400 }
  )
}

// GET /api/settings - Get all settings or by category
export async function GET(req: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const searchParams = req.nextUrl.searchParams
    const category = searchParams.get('category')

    const where: any = { hospitalId }
    if (category) where.category = category

    const settings = (
      await prisma.setting.findMany({
        where,
        orderBy: [{ category: 'asc' }, { key: 'asc' }],
      })
    ).map(settingForResponse)

    // Group by category
    const grouped = settings.reduce(
      (acc, setting) => {
        if (!acc[setting.category]) {
          acc[setting.category] = []
        }
        acc[setting.category].push(setting)
        return acc
      },
      {} as Record<string, typeof settings>
    )

    return NextResponse.json({
      success: true,
      data: settings,
      grouped,
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Get settings error:')
    return NextResponse.json(
      { error: await translateError(error.message || 'Failed to get settings') },
      { status: 500 }
    )
  }
}

// POST /api/settings - Create or update a setting
export async function POST(req: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const body = await req.json()
    const data = updateSettingSchema.parse(body)
    if (isReservedSetting(data.key, data.category)) return reservedSetting()

    // Upsert setting
    const setting = await prisma.setting.upsert({
      where: { hospitalId_key: { key: data.key, hospitalId } },
      create: {
        key: data.key,
        value: data.value,
        category: data.category || 'general',
        description: data.description,
        hospitalId,
      },
      update: {
        value: data.value,
        category: data.category,
        description: data.description,
      },
    })

    return NextResponse.json({
      success: true,
      data: setting,
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Update setting error:')
    return NextResponse.json(
      { error: await translateError(error.message || 'Failed to update setting') },
      { status: 500 }
    )
  }
}

// PUT /api/settings - Bulk update settings
export async function PUT(req: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const body = await req.json()
    const { settings } = body

    if (!Array.isArray(settings)) {
      return NextResponse.json(
        { error: await translateError('Settings must be an array') },
        { status: 400 }
      )
    }

    const parsed = bulkSettingsSchema.safeParse(settings)
    if (!parsed.success) {
      return NextResponse.json(
        { error: await translateError('Invalid settings'), details: parsed.error.flatten() },
        { status: 400 }
      )
    }
    if (parsed.data.some((s) => isReservedSetting(s.key, s.category))) return reservedSetting()

    // Bulk upsert
    const results = await Promise.all(
      parsed.data.map((setting) =>
        prisma.setting.upsert({
          where: { hospitalId_key: { key: setting.key, hospitalId } },
          create: {
            key: setting.key,
            value: setting.value,
            category: setting.category || 'general',
            description: setting.description,
            hospitalId,
          },
          update: {
            value: setting.value,
            category: setting.category,
            description: setting.description,
          },
        })
      )
    )

    return NextResponse.json({
      success: true,
      data: results,
      count: results.length,
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Bulk update settings error:')
    return NextResponse.json(
      { error: await translateError(error.message || 'Failed to update settings') },
      { status: 500 }
    )
  }
}
