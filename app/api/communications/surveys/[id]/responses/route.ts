import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { checkRateLimit } from '@/lib/rate-limit'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

// Survey access is limited to authenticated clinic staff: there is no public
// survey-link flow in the codebase. patientId is optional (anonymous surveys),
// but a supplied patientId is never trusted on its own — it must resolve to a
// patient in the caller's clinic.
const submitResponseSchema = z.object({
  patientId: z.string().min(1).optional(),
  answers: z.record(z.string(), z.any()),
  rating: z.number().int().min(1).max(5).optional(),
})

const RESPONSE_RATE_LIMIT = 120
const RESPONSE_RATE_WINDOW_MS = 60_000

async function rateLimitResponse(hospitalId: string, userId: string | undefined) {
  return checkRateLimit(
    `survey-responses:${hospitalId}:${userId ?? 'unknown'}`,
    RESPONSE_RATE_LIMIT,
    RESPONSE_RATE_WINDOW_MS
  )
}

// POST /api/communications/surveys/[id]/responses - Submit survey response
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { error, hospitalId, user } = await requireAuthAndRole()
    if (error || !hospitalId) {
      return (
        error ||
        NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
      )
    }

    const limit = await rateLimitResponse(hospitalId, user?.id)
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

    const { id } = await params
    let body: unknown
    try {
      body = await req.json()
    } catch {
      return NextResponse.json(
        { error: await translateError('Invalid JSON body') },
        { status: 400 }
      )
    }

    const parsed = submitResponseSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: await translateError(parsed.error.issues[0]?.message || 'Invalid request body') },
        { status: 400 }
      )
    }
    const data = parsed.data

    // Scope the survey to the caller's clinic (cross-tenant survey ids 404).
    const survey = await prisma.survey.findFirst({
      where: { id, hospitalId },
    })

    if (!survey) {
      return NextResponse.json({ error: await translateError('Survey not found') }, { status: 404 })
    }

    if (!survey.isActive) {
      return NextResponse.json(
        { error: await translateError('Survey is not active') },
        { status: 400 }
      )
    }

    // Check if survey is still valid
    if (survey.validUntil && new Date() > survey.validUntil) {
      return NextResponse.json(
        { error: await translateError('Survey has expired') },
        { status: 400 }
      )
    }

    // If a patientId is supplied it must exist and belong to the caller's
    // clinic. This rejects forged/cross-tenant patientIds. For anonymous
    // surveys the link is not persisted even when a valid patient is supplied.
    let patientId: string | null = null
    if (data.patientId) {
      const patient = await prisma.patient.findFirst({
        where: { id: data.patientId, hospitalId },
        select: { id: true },
      })
      if (!patient) {
        return NextResponse.json(
          { error: await translateError('Patient not found') },
          { status: 404 }
        )
      }
      patientId = survey.isAnonymous ? null : patient.id
    }

    // Determine sentiment based on rating
    let sentiment: string | undefined
    if (data.rating) {
      if (data.rating >= 4) sentiment = 'positive'
      else if (data.rating === 3) sentiment = 'neutral'
      else sentiment = 'negative'
    }

    // Get IP and user agent for tracking
    const ipAddress =
      req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip') || 'unknown'
    const userAgent = req.headers.get('user-agent') || 'unknown'

    // Create response
    const response = await prisma.surveyResponse.create({
      data: {
        hospitalId,
        surveyId: id,
        patientId,
        answers: JSON.stringify(data.answers),
        rating: data.rating,
        sentiment,
        isComplete: true,
        ipAddress,
        userAgent,
      },
    })

    return NextResponse.json({
      success: true,
      data: response,
      message: 'Thank you for your feedback!',
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Submit survey response error:')
    return NextResponse.json(
      { error: await translateError(error.message || 'Failed to submit response') },
      { status: 500 }
    )
  }
}

// GET /api/communications/surveys/[id]/responses - Get survey responses
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { error, hospitalId, user } = await requireAuthAndRole()
    if (error || !hospitalId) {
      return (
        error ||
        NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
      )
    }

    const limit = await rateLimitResponse(hospitalId, user?.id)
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

    const { id } = await params

    // Verify the survey belongs to the caller's clinic before reading responses.
    const survey = await prisma.survey.findFirst({
      where: { id, hospitalId },
      select: { id: true },
    })
    if (!survey) {
      return NextResponse.json({ error: await translateError('Survey not found') }, { status: 404 })
    }

    const searchParams = req.nextUrl.searchParams
    const parsedLimit = searchParams.get('limit') ? parseInt(searchParams.get('limit')!) : 100
    const take = Number.isNaN(parsedLimit) ? 100 : Math.min(Math.max(parsedLimit, 1), 500)

    const responses = await prisma.surveyResponse.findMany({
      where: {
        hospitalId,
        surveyId: survey.id,
      },
      orderBy: {
        createdAt: 'desc',
      },
      take,
    })

    // Parse answers
    const parsedResponses = responses.map((r) => ({
      ...r,
      answers: JSON.parse(r.answers),
    }))

    // Calculate statistics
    const totalResponses = responses.length
    const avgRating =
      responses.filter((r) => r.rating).length > 0
        ? responses.reduce((sum, r) => sum + (r.rating || 0), 0) /
          responses.filter((r) => r.rating).length
        : 0

    const sentimentCounts = {
      positive: responses.filter((r) => r.sentiment === 'positive').length,
      neutral: responses.filter((r) => r.sentiment === 'neutral').length,
      negative: responses.filter((r) => r.sentiment === 'negative').length,
    }

    return NextResponse.json({
      success: true,
      data: parsedResponses,
      statistics: {
        totalResponses,
        avgRating: Math.round(avgRating * 10) / 10,
        sentimentCounts,
      },
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Get survey responses error:')
    return NextResponse.json(
      { error: await translateError(error.message || 'Failed to get responses') },
      { status: 500 }
    )
  }
}
