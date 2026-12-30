import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { generateOTP, hashOTP } from '@/lib/patient-auth'
import { smsService } from '@/lib/services/sms.service'
import { logger } from '@/lib/logger'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { translateError } from '@/lib/i18n/api-messages'
import { runWithCapabilityContext } from '@/lib/audit-context'

/**
 * POST: Send OTP to patient's phone for portal login.
 * Body: { phone, hospitalSlug }
 */
export async function POST(req: NextRequest) {
  try {
    const { phone, hospitalSlug } = (await req.json()) as {
      phone: string
      hospitalSlug: string
    }

    if (!phone || !hospitalSlug) {
      return NextResponse.json(
        { error: await translateError('Phone number and clinic identifier are required') },
        { status: 400 }
      )
    }

    // Find hospital
    const hospital = await prisma.hospital.findUnique({
      where: { slug: hospitalSlug },
      select: { id: true, name: true, patientPortalEnabled: true },
    })

    if (!hospital) {
      return NextResponse.json({ error: await translateError('Clinic not found') }, { status: 404 })
    }

    if (!hospital.patientPortalEnabled) {
      return NextResponse.json(
        { error: await translateError('Patient portal is not enabled for this clinic') },
        { status: 403 }
      )
    }

    // Everything below is the verified public patient-OTP workflow for this
    // one clinic: capability context allows Patient, PatientOTP, Setting and
    // SMSLog only, pinned to hospital.id.
    return await runWithCapabilityContext(
      { capability: 'patient-otp', hospitalId: hospital.id },
      async () => {
        // Check patient exists at this hospital
        const patient = await prisma.patient.findFirst({
          where: { hospitalId: hospital.id, phone, isActive: true },
          select: { id: true, firstName: true },
        })

        if (!patient) {
          return NextResponse.json(
            { error: await translateError('No patient account found with this phone number') },
            { status: 404 }
          )
        }

        // Rate limit: max 5 OTP requests per phone (and per IP) in 10 minutes,
        // via the shared limiter.
        const WINDOW = 10 * 60 * 1000
        const [byPhone, byIp] = await Promise.all([
          checkRateLimit(`otp-send:${hospital.id}:${phone}`, 5, WINDOW),
          checkRateLimit(`otp-send-ip:${getClientIp(req)}`, 20, WINDOW),
        ])

        if (!byPhone.allowed || !byIp.allowed) {
          return NextResponse.json(
            {
              error: await translateError('Too many OTP requests. Please try again in 10 minutes.'),
            },
            { status: 429 }
          )
        }

        const otp = generateOTP()
        const expiresAt = new Date(Date.now() + 5 * 60 * 1000) // 5 minutes

        await prisma.patientOTP.create({
          data: {
            hospitalId: hospital.id,
            phone,
            otp: hashOTP(otp, hospital.id, phone),
            expiresAt,
          },
        })

        // Deliver the code over SMS. OTPs are transactional, so they bypass
        // the marketing DND/consent checks (no patientId passed) and the
        // 9 AM–9 PM window.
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

        // In production we must not claim success if nothing was sent.
        if (!delivered && process.env.NODE_ENV === 'production') {
          return NextResponse.json(
            {
              error: await translateError(
                'Could not send the verification code right now. Please try again shortly.'
              ),
            },
            { status: 502 }
          )
        }

        return NextResponse.json({
          success: true,
          message: 'OTP sent to your phone number',
          // Expose the OTP only outside production, to support local/dev testing.
          ...(process.env.NODE_ENV !== 'production' && { otp }),
        })
      }
    )
  } catch (err: unknown) {
    logger.error({ err }, 'Send OTP error:')
    return NextResponse.json({ error: await translateError('Failed to send OTP') }, { status: 500 })
  }
}
