import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { checkRateLimit } from '@/lib/rate-limit'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

const ALLOWED_EVENT_TYPES = ['READING', 'ALERT', 'STATUS_CHANGE', 'ERROR'] as const
type DeviceEventType = (typeof ALLOWED_EVENT_TYPES)[number]

// 600 submissions per minute per user per clinic (multiple devices may share
// one integration account).
const DEVICE_DATA_RATE_LIMIT = 600
const DEVICE_DATA_RATE_WINDOW_MS = 60_000

/**
 * POST /api/devices/data — Receive sensor data for a registered device.
 *
 * Authentication: clinic staff session (or mobile bearer token) via
 * requireAuthAndRole(). There is no anonymous ingestion path. The device must
 * belong to the caller's hospital, which both verifies device identity against
 * the clinic's inventory and prevents cross-tenant writes.
 *
 * Ingestion records the data log and refreshes Device.lastPingAt only. It
 * deliberately does NOT touch Device.status: status is owned by
 * /api/devices/status (ADMIN only) so that a sensor payload cannot force a
 * device (ours or another clinic's) ONLINE/OFFLINE/ERROR.
 */
export async function POST(request: NextRequest) {
  try {
    const { error, hospitalId, user } = await requireAuthAndRole()
    if (error || !hospitalId) {
      return (
        error ||
        NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
      )
    }

    const limit = await checkRateLimit(
      `device-data:${hospitalId}:${user?.id ?? 'unknown'}`,
      DEVICE_DATA_RATE_LIMIT,
      DEVICE_DATA_RATE_WINDOW_MS
    )
    if (!limit.allowed) {
      return NextResponse.json(
        { error: await translateError('Too many requests. Please try again later.') },
        {
          status: 429,
          headers: {
            'Retry-After': String(Math.max(1, Math.ceil(limit.retryAfterMs / 1000))),
          },
        }
      )
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json(
        { error: await translateError('Invalid JSON body') },
        { status: 400 }
      )
    }

    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return NextResponse.json(
        { error: await translateError('Invalid request body') },
        { status: 400 }
      )
    }

    const { deviceId, data, eventType } = body as Record<string, unknown>

    if (typeof deviceId !== 'string' || deviceId.trim().length === 0) {
      return NextResponse.json(
        { error: await translateError('deviceId is required') },
        { status: 400 }
      )
    }

    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      return NextResponse.json(
        { error: await translateError('data must be a JSON object') },
        { status: 400 }
      )
    }

    if (
      eventType !== undefined &&
      eventType !== null &&
      (typeof eventType !== 'string' ||
        !ALLOWED_EVENT_TYPES.includes(eventType as DeviceEventType))
    ) {
      return NextResponse.json(
        { error: await translateError('Invalid eventType') },
        { status: 400 }
      )
    }

    // Verify the device exists AND is owned by the caller's hospital.
    const device = await prisma.device.findFirst({
      where: { id: deviceId.trim(), hospitalId },
      select: { id: true },
    })
    if (!device) {
      return NextResponse.json(
        { error: await translateError('Device not found') },
        { status: 404 }
      )
    }

    const log = await prisma.deviceDataLog.create({
      data: {
        hospitalId,
        deviceId: device.id,
        data: data as any,
        eventType: typeof eventType === 'string' ? eventType : 'READING',
      },
    })

    // Heartbeat only — never let ingested data change Device.status.
    await prisma.device.update({
      where: { id: device.id },
      data: { lastPingAt: new Date() },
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
 * GET /api/devices/data — Retrieve data logs for a device.
 *
 * Auth: ADMIN or DOCTOR. The device lookup is scoped by hospitalId so a caller
 * cannot read logs for a device owned by another clinic.
 */
export async function GET(request: NextRequest) {
  try {
    const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'DOCTOR'])
    if (error || !hospitalId) {
      return (
        error ||
        NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
      )
    }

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
      return NextResponse.json(
        { error: await translateError('Device not found') },
        { status: 404 }
      )
    }

    const where: Record<string, unknown> = { deviceId, hospitalId }
    if (eventType) where.eventType = eventType

    const take = Number.isNaN(limit) ? 50 : Math.min(Math.max(limit, 1), 200)
    const logs = await prisma.deviceDataLog.findMany({
      where,
      orderBy: { timestamp: 'desc' },
      take,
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
