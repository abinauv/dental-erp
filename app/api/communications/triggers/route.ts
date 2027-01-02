import { NextRequest, NextResponse } from 'next/server'
import { communicationTriggersService } from '@/lib/services/communication-triggers.service'
import { isCronRequest } from '@/lib/cron-auth'
import { enqueue } from '@/lib/queue'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

// POST /api/communications/triggers - Run communication triggers
// This endpoint should be called by a cron job (e.g., every hour)
export async function POST(req: NextRequest) {
  try {
    if (!isCronRequest(req)) {
      return NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    }

    // Run all automated communication triggers. With a queue configured this
    // hands the long send loop to the worker (durable, retried, survives a
    // restart) and returns immediately; without one it runs inline as before.
    const { queued } = await enqueue('run-communication-triggers', {})

    return NextResponse.json({
      success: true,
      message: queued
        ? 'Communication triggers queued'
        : 'Communication triggers executed successfully',
      queued,
      timestamp: new Date().toISOString(),
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Communication triggers error:')
    return NextResponse.json(
      { error: await translateError('Failed to run communication triggers') },
      { status: 500 }
    )
  }
}

// GET /api/communications/triggers - Manual trigger (for testing)
export async function GET(req: NextRequest) {
  try {
    // Only in development, and with the same secret
    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: await translateError('Manual triggers not allowed in production') },
        { status: 403 }
      )
    }
    if (!isCronRequest(req)) {
      return NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    }

    await communicationTriggersService.runAllTriggers()

    return NextResponse.json({
      success: true,
      message: 'Communication triggers executed successfully',
      timestamp: new Date().toISOString(),
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Communication triggers error:')
    return NextResponse.json(
      { error: await translateError('Failed to run communication triggers') },
      { status: 500 }
    )
  }
}
