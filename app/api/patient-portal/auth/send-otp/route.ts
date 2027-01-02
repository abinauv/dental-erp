import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { generateOTP, hashOTP, typedPhone } from '@/lib/patient-auth'
import { smsService } from '@/lib/services/sms.service'
import { logger } from '@/lib/logger'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { translateError } from '@/lib/i18n/api-messages'

/**
 * POST: Send OTP to patient's phone for portal login.
 * Body: { phone, hospitalSlug }
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { phone?: unknown; hospitalSlug?: unknown }
    const typed = typedPhone(body.phone)
    const hospitalSlug = typeof body.hospitalSlug === 'string' ? body.hospitalSlug : ''

    if (!typed || !hospitalSlug) {
      return NextResponse.json(
        { error: await translateError('Phone number and clinic identifier are required') },
        { status: 400 }
      )
    }

    // Count every request from an address, whatever the answer.
    const WINDOW = 10 * 60 * 1000
    const tooMany = async () =>
      NextResponse.json(
        { error: await translateError('Too many OTP requests. Please try again in 10 minutes.') },
        { status: 429 }
      )
    if (!(await checkRateLimit(`otp-send-ip:${getClientIp(req)}`, 20, WINDOW)).allowed) {
      return tooMany()
    }

    // Find hospital
    const hospital = await prisma.hospital.findUnique({
      where: { slug: hospitalSlug },
      select: { id: true, name: true, patientPortalEnabled: true, isActive: true },
    })

    if (!hospital?.isActive) {
      return NextResponse.json({ error: await translateError('Clinic not found') }, { status: 404 })
    }

    if (!hospital.patientPortalEnabled) {
      return NextResponse.json(
        { error: await translateError('Patient portal is not enabled for this clinic') },
        { status: 403 }
      )
    }

    // Check patient exists at this hospital
    const patient = await prisma.patient.findFirst({
      where: { hospitalId: hospital.id, phone: typed, isActive: true },
      orderBy: { createdAt: 'asc' },
      select: { id: true, phone: true },
    })

    // The same answer whether or not the number belongs to a patient: who is
    // a patient here is nobody else's business.
    const sent = () =>
      NextResponse.json({
        success: true,
        message: 'If this number is registered with the clinic, a code is on its way to it',
      })
    if (!patient) {
      // As many requests per number as for a patient, and then the same refusal.
      const asked = `otp-send:${hospital.id}:${typed.replace(/\D/g, '')}`
      return (await checkRateLimit(asked, 5, WINDOW)).allowed ? sent() : tooMany()
    }

    // The number as the clinic has it, from here on.
    const phone = patient.phone
    const byPhone = await checkRateLimit(
      `otp-send:${hospital.id}:${phone.replace(/\D/g, '')}`,
      5,
      WINDOW
    )
    if (!byPhone.allowed) return tooMany()

    const otp = generateOTP()
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000) // 5 minutes

    const { id: otpId } = await prisma.patientOTP.create({
      select: { id: true },
      data: {
        hospitalId: hospital.id,
        phone,
        otp: hashOTP(otp, hospital.id, phone),
        expiresAt,
      },
    })

    // Deliver the code over SMS. OTPs are transactional, so they bypass the
    // marketing DND/consent checks (no patientId passed) and the 9 AM–9 PM
    // window. If no gateway is configured or the send fails, we fall back to
    // logging in non-production so local testing still works.
    const message = `Your ${hospital.name} verification code is ${otp}. It is valid for 5 minutes. Do not share it with anyone.`
    let delivered = false
    try {
      await smsService.sendSMS({
        hospitalId: hospital.id,
        phone,
        message,
        // The SMS log must not hold a live login code.
        logMessage: message.replace(otp, '••••••'),
        transactional: true,
      })
      delivered = true
    } catch (smsErr) {
      logger.error({ err: smsErr }, '[Patient Portal OTP] SMS delivery failed:')
      if (process.env.NODE_ENV !== 'production') {
        logger.info({ phone, otp }, '[Patient Portal OTP] SMS not sent; dev-only code')
      }
    }

    // In production we must not claim success if nothing was sent, and a code
    // nobody received must not stay usable.
    if (!delivered && process.env.NODE_ENV === 'production') {
      await prisma.patientOTP.deleteMany({ where: { id: otpId } })
      return NextResponse.json(
        {
          error: await translateError(
            'Could not send the verification code right now. Please try again shortly.'
          ),
        },
        { status: 502 }
      )
    }

    // Expose the OTP only outside production, to support local/dev testing.
    return process.env.NODE_ENV === 'production'
      ? sent()
      : NextResponse.json({ success: true, message: 'OTP sent to your phone number', otp })
  } catch (err: unknown) {
    logger.error({ err }, 'Send OTP error:')
    return NextResponse.json({ error: await translateError('Failed to send OTP') }, { status: 500 })
  }
}
