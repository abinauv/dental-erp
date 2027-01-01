import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { createDeviceApiKey, withoutKeyHash } from '@/lib/device-auth'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

/**
 * POST /api/devices/register — Register a new IoT device
 *
 * The answer holds the device's API key. Only its hash is stored, so this is
 * the one time it can be read.
 */
export async function POST(request: NextRequest) {
  try {
    const { error, hospitalId } = await requireAuthAndRole(['ADMIN'])
    if (error) return error

    const body = await request.json()
    const { name, type, serialNumber, location, ipAddress, firmwareVersion, metadata } = body

    if (!name || !type) {
      return NextResponse.json(
        { error: await translateError('Name and type are required') },
        { status: 400 }
      )
    }

    const validTypes = [
      'DENTAL_CHAIR',
      'PULSE_OXIMETER',
      'BP_MONITOR',
      'AUTOCLAVE',
      'XRAY',
      'COMPRESSOR',
      'SENSOR',
      'OTHER',
    ]
    if (!validTypes.includes(type)) {
      return NextResponse.json(
        {
          error: await translateError('Invalid device type. Must be one of: {valid}', {
            valid: validTypes.join(', '),
          }),
        },
        { status: 400 }
      )
    }

    // Check for duplicate serial number in this hospital
    if (serialNumber) {
      const existing = await prisma.device.findFirst({
        where: { hospitalId: hospitalId!, serialNumber },
      })
      if (existing) {
        return NextResponse.json(
          { error: await translateError('A device with this serial number already exists') },
          { status: 409 }
        )
      }
    }

    const { apiKey, apiKeyHash } = createDeviceApiKey()
    const device = await prisma.device.create({
      data: {
        hospitalId: hospitalId!,
        apiKeyHash,
        name,
        type,
        serialNumber: serialNumber || null,
        location: location || null,
        ipAddress: ipAddress || null,
        firmwareVersion: firmwareVersion || null,
        metadata: metadata || null,
        status: 'OFFLINE',
      },
    })

    return NextResponse.json({ ...withoutKeyHash(device), apiKey }, { status: 201 })
  } catch (err) {
    logger.error({ err }, 'Device registration error:')
    return NextResponse.json(
      { error: await translateError('Failed to register device') },
      { status: 500 }
    )
  }
}
