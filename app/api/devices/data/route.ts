import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { hashDeviceApiKey } from '@/lib/device-auth'
import type { Prisma } from '@/lib/generated/prisma/client'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { listLimit } from '@/lib/list-limit'

/** Who is sending a reading, and which devices they may send one for. */
async function readingSender(
  request: NextRequest
): Promise<{ error: NextResponse } | { mayWriteTo: Prisma.DeviceWhereInput }> {
  const key = request.headers.get('authorization')?.match(/^Bearer (derp_.+)$/)?.[1]
  if (!key) {
    const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'DOCTOR'])
    return error ? { error } : { mayWriteTo: { hospitalId: hospitalId! } }
  }
  const device = await prisma.device.findUnique({
    where: { apiKeyHash: hashDeviceApiKey(key) },
    select: { id: true },
  })
  if (!device) {
    return {
      error: NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 }),
    }
  }
  return { mayWriteTo: { id: device.id } }
}

/**
 * POST /api/devices/data — Receive sensor data from a device
 *
 * The device sends its own key (`Authorization: Bearer derp_…`, issued on the
 * Devices page). Signed-in admins and doctors can also record a reading.
 */
export async function POST(request: NextRequest) {
  try {
    const sender = await readingSender(request)
    if ('error' in sender) return sender.error

    const body = await request.json()
    const { deviceId, data, eventType } = body

    if (!deviceId || !data) {
      return NextResponse.json(
        { error: await translateError('deviceId and data are required') },
        { status: 400 }
      )
    }

    const device = await prisma.device.findFirst({
      where: { AND: [{ id: String(deviceId) }, sender.mayWriteTo] },
      select: { id: true },
    })
    if (!device) {
      return NextResponse.json({ error: await translateError('Device not found') }, { status: 404 })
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
    const limit = listLimit(searchParams, 50)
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
