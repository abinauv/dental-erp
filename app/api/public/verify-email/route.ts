import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'

const verifySchema = z.object({
  token: z.string().min(1, 'Token is required'),
})

export async function POST(request: NextRequest) {
  try {
    const limit = await checkRateLimit(`verify-email:${getClientIp(request)}`, 20, 10 * 60 * 1000)
    if (!limit.allowed) {
      return NextResponse.json(
        { error: await translateError('Too many attempts. Please try again later.') },
        { status: 429 }
      )
    }

    const body = await request.json()
    const validated = verifySchema.safeParse(body)

    if (!validated.success) {
      return NextResponse.json({ error: await translateError('Invalid token') }, { status: 400 })
    }

    const { token } = validated.data

    // Find hospital with this verification token
    const hospital = await prisma.hospital.findFirst({
      where: {
        emailVerificationToken: token,
        emailVerificationExpiry: {
          gt: new Date(),
        },
      },
    })

    if (!hospital) {
      return NextResponse.json(
        { error: await translateError('Invalid or expired verification token') },
        { status: 400 }
      )
    }

    // Mark email as verified
    await prisma.hospital.update({
      where: { id: hospital.id },
      data: {
        emailVerificationToken: null,
        emailVerificationExpiry: null,
      },
    })

    return NextResponse.json({
      success: true,
      message: 'Email verified successfully. You can now log in.',
      hospitalSlug: hospital.slug,
    })
  } catch (error) {
    logger.error({ err: error }, 'Email verification error:')
    return NextResponse.json(
      { error: await translateError('An error occurred during verification. Please try again.') },
      { status: 500 }
    )
  }
}

// GET endpoint to check token validity
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('token')

    if (!token) {
      return NextResponse.json(
        { error: await translateError('Token is required') },
        { status: 400 }
      )
    }

    const hospital = await prisma.hospital.findFirst({
      where: {
        emailVerificationToken: token,
        emailVerificationExpiry: {
          gt: new Date(),
        },
      },
      select: {
        id: true,
        name: true,
        email: true,
      },
    })

    if (!hospital) {
      return NextResponse.json(
        { valid: false, error: await translateError('Invalid or expired token') },
        { status: 400 }
      )
    }

    return NextResponse.json({
      valid: true,
      hospitalName: hospital.name,
      email: hospital.email,
    })
  } catch (error) {
    logger.error({ err: error }, 'Token validation error:')
    return NextResponse.json(
      { error: await translateError('An error occurred. Please try again.') },
      { status: 500 }
    )
  }
}
