import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { runWithSystemContext, runWithTenantContext } from '@/lib/audit-context'

const registerSchema = z.object({
  token: z.string().min(1, 'Push token is required'),
  platform: z.enum(['ios', 'android', 'web']),
  deviceName: z.string().optional(),
})

// Register a device for push notifications
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession()
    if (!session?.user) {
      return NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    }

    const body = await req.json()
    const validated = registerSchema.safeParse(body)

    if (!validated.success) {
      return NextResponse.json(
        { error: await translateError('Invalid request'), details: validated.error.flatten() },
        { status: 400 }
      )
    }

    const { token, platform, deviceName } = validated.data
    // hospitalId is a Better Auth additionalField not reflected in the inferred
    // session type, so narrow through unknown.
    const su = session.user as unknown as { id: string; hospitalId: string }
    if (typeof su.hospitalId !== 'string' || !su.hospitalId) {
      return NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    }

    // Push tokens are globally unique, so check whether this token already
    // exists before writing. A token registered by another clinic must never
    // be reassigned (cross-tenant device takeover).
    const existing = await runWithSystemContext({ reason: 'capability-lookup' }, () =>
      prisma.pushDevice.findUnique({
        where: { token },
        select: { id: true, hospitalId: true },
      })
    )
    if (existing && existing.hospitalId !== su.hospitalId) {
      return NextResponse.json(
        { error: await translateError('This device token is already registered') },
        { status: 409 }
      )
    }

    await runWithTenantContext(su.hospitalId, async () => {
      if (existing) {
        await prisma.pushDevice.update({
          where: { id: existing.id },
          data: {
            platform,
            deviceName: deviceName || null,
            userId: su.id,
            isActive: true,
            updatedAt: new Date(),
          },
        })
      } else {
        await prisma.pushDevice.create({
          data: {
            token,
            platform,
            deviceName: deviceName || null,
            userId: su.id,
            hospitalId: su.hospitalId,
            isActive: true,
          },
        })
      }
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    logger.error({ err: error }, 'Device registration error:')
    return NextResponse.json(
      { error: await translateError('Failed to register device') },
      { status: 500 }
    )
  }
}

// Unregister device (on logout)
export async function DELETE(req: NextRequest) {
  try {
    const session = await getServerSession()
    if (!session?.user) {
      return NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    }

    const { searchParams } = new URL(req.url)
    const token = searchParams.get('token')

    if (!token) {
      return NextResponse.json(
        { error: await translateError('Token is required') },
        { status: 400 }
      )
    }

    const su = session.user as unknown as { id: string; hospitalId?: string }
    if (typeof su.hospitalId !== 'string' || !su.hospitalId) {
      return NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    }

    await runWithTenantContext(su.hospitalId, () =>
      prisma.pushDevice.updateMany({
        where: {
          token,
          userId: su.id,
        },
        data: {
          isActive: false,
        },
      })
    )

    return NextResponse.json({ success: true })
  } catch (error) {
    logger.error({ err: error }, 'Device unregister error:')
    return NextResponse.json(
      { error: await translateError('Failed to unregister device') },
      { status: 500 }
    )
  }
}
