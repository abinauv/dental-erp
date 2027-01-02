import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import prisma from '@/lib/prisma'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { listLimit } from '@/lib/list-limit'

const submitResponseSchema = z.object({
  patientId: z.string().optional(),
  answers: z.record(z.string(), z.any()),
  rating: z.number().min(1).max(5).optional(),
})

// POST /api/communications/surveys/[id]/responses - Submit survey response
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'DOCTOR', 'RECEPTIONIST'])

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params
    const body = await req.json()
    const data = submitResponseSchema.parse(body)

    // Check if survey exists and is active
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

    // patientId has no foreign key, so check it's one of this clinic's patients.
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
        surveyId: id,
        patientId: data.patientId,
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
      { error: await translateError('Failed to submit response') },
      { status: 500 }
    )
  }
}

// GET /api/communications/surveys/[id]/responses - Get survey responses
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'DOCTOR'])

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params

    const survey = await prisma.survey.findFirst({
      where: { id, hospitalId },
      select: { id: true, isAnonymous: true },
    })
    if (!survey) {
      return NextResponse.json({ error: await translateError('Survey not found') }, { status: 404 })
    }

    const searchParams = req.nextUrl.searchParams
    const limit = listLimit(searchParams, 100)

    const responses = await prisma.surveyResponse.findMany({
      where: {
        surveyId: id,
      },
      omit: { ipAddress: true, userAgent: true },
      orderBy: {
        createdAt: 'desc',
      },
      take: limit,
    })

    // Parse answers
    const parsedResponses = responses.map((r) => ({
      ...r,
      // Anonymous means to the clinic too
      patientId: survey.isAnonymous ? null : r.patientId,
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
      { error: await translateError('Failed to get responses') },
      { status: 500 }
    )
  }
}
