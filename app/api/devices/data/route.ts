import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { verifyDeviceApiKey } from '@/lib/device-auth'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

/**
 * POST /api/devices/data — Receive sensor data from a device
 *
 * The device sends its own key (`Authorization: Bearer derp_…`, issued on the
 * Devices page). Signed-in admins and doctors can also record a reading.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { deviceId, data, eventType } = body

    if (!deviceId || !data) {
      return NextResponse.json(
        { error: await translateError('deviceId and data are required') },
        { status: 400 }
      )
    }

    const bearer = request.headers.get('authorization')?.match(/^Bearer (derp_.+)$/)?.[1]
    if (bearer) {
      const device = await prisma.device.findUnique({
        where: { id: String(deviceId) },
        select: { apiKeyHash: true },
      })
      // The same answer for an unknown device and a wrong key, so a caller
      // can't find out which device ids exist.
      if (!device || !verifyDeviceApiKey(bearer, device.apiKeyHash)) {
        return NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
      }
    } else {
      const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'DOCTOR'])
      if (error) return error
      const device = await prisma.device.findFirst({
        where: { id: String(deviceId), hospitalId: hospitalId! },
        select: { id: true },
      })
      if (!device) {
        return NextResponse.json(
          { error: await translateError('Device not found') },
          { status: 404 }
        )
      }
    }

    // Record data log
    const log = await prisma.deviceDataLog.create({
      data: {
        deviceId,
        data,
        eventType: eventType || 'READING',
      },
    })

    // Update device last ping and status
    await prisma.device.update({
      where: { id: deviceId },
      data: {
        lastPingAt: new Date(),
        status: eventType === 'ERROR' ? 'ERROR' : 'ONLINE',
      },
    })

    return NextResponse.json({ id: log.id, recorded: true }, { status: 201 })
  } catch (err) {
    logger.error({ err }, 'Device data ingestion error:')
    return NextResponse.json(
      { error: await translateError('Failed to record device data') },
      { status: 500 }
    )
  }
}

/**
 * GET /api/devices/data — Retrieve data logs for a device
 */
export async function GET(request: NextRequest) {
  try {
    const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'DOCTOR'])
    if (error) return error

    const { searchParams } = new URL(request.url)
    const deviceId = searchParams.get('deviceId')
    const limit = parseInt(searchParams.get('limit') || '50')
    const eventType = searchParams.get('eventType')

    if (!deviceId) {
      return NextResponse.json(
        { error: await translateError('deviceId is required') },
        { status: 400 }
      )
    }

    // Verify device belongs to this hospital
    const device = await prisma.device.findFirst({
      where: { id: deviceId, hospitalId: hospitalId! },
    })
    if (!device) {
      return NextResponse.json({ error: await translateError('Device not found') }, { status: 404 })
    }

    const where: Record<string, unknown> = { deviceId }
    if (eventType) where.eventType = eventType

    const logs = await prisma.deviceDataLog.findMany({
      where,
      orderBy: { timestamp: 'desc' },
      take: Math.min(limit, 200),
    })

    return NextResponse.json({ logs, total: logs.length })
  } catch (err) {
    logger.error({ err }, 'Device data fetch error:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch device data') },
      { status: 500 }
    )
  }
}
