import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { createPatientToken, setPatientCookie, otpMatches } from '@/lib/patient-auth'
import { logger } from '@/lib/logger'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { translateError } from '@/lib/i18n/api-messages'
import { recordSignIn } from '@/lib/audit-log'
import { clientAddress } from '@/lib/trusted-proxies'
import { runWithCapabilityContext } from '@/lib/audit-context'

/**
 * POST: Verify OTP and return JWT in httpOnly cookie.
 * Body: { phone, otp, hospitalSlug }
 */
export async function POST(req: NextRequest) {
  try {
    const { phone, otp, hospitalSlug } = (await req.json()) as {
      phone: string
      otp: string
      hospitalSlug: string
    }

    if (!phone || !otp || !hospitalSlug) {
      return NextResponse.json(
        { error: await translateError('Phone, OTP, and clinic identifier are required') },
        { status: 400 }
      )
    }

    // Cap total verify attempts per phone/IP (the per-OTP attempts counter below
    // only bounds guesses against one OTP; this bounds cycling through OTPs).
    const WINDOW = 10 * 60 * 1000
    const [byPhone, byIp] = await Promise.all([
      checkRateLimit(`otp-verify:${hospitalSlug}:${phone}`, 15, WINDOW),
      checkRateLimit(`otp-verify-ip:${getClientIp(req)}`, 30, WINDOW),
    ])
    if (!byPhone.allowed || !byIp.allowed) {
      return NextResponse.json(
        { error: await translateError('Too many attempts. Please try again later.') },
        { status: 429 }
      )
    }

    // Find hospital
    const hospital = await prisma.hospital.findUnique({
      where: { slug: hospitalSlug },
      select: { id: true, name: true },
    })

    if (!hospital) {
      return NextResponse.json({ error: await translateError('Clinic not found') }, { status: 404 })
    }

    return await runWithCapabilityContext(
      { capability: 'patient-otp', hospitalId: hospital.id },
      async () => {
        // Find the most recent unverified OTP for this phone
        const otpRecord = await prisma.patientOTP.findFirst({
          where: {
            hospitalId: hospital.id,
            phone,
            verified: false,
            expiresAt: { gt: new Date() },
          },
          orderBy: { createdAt: 'desc' },
        })

        if (!otpRecord) {
          return NextResponse.json(
            {
              error: await translateError('OTP expired or not found. Please request a new one.'),
            },
            { status: 400 }
          )
        }

        // Check attempts (max 3)
        if (otpRecord.attempts >= 3) {
          return NextResponse.json(
            {
              error: await translateError('Too many failed attempts. Please request a new OTP.'),
            },
            { status: 429 }
          )
        }

        // Verify OTP
        if (!otpMatches(String(otp), otpRecord.otp, hospital.id, phone)) {
          await prisma.patientOTP.update({
            where: { id: otpRecord.id },
            data: { attempts: { increment: 1 } },
          })
          return NextResponse.json(
            { error: await translateError('Invalid OTP. Please try again.') },
            { status: 400 }
          )
        }

        // Mark OTP as verified
        await prisma.patientOTP.update({
          where: { id: otpRecord.id },
          data: { verified: true },
        })

        // Find the patient
        const patient = await prisma.patient.findFirst({
          where: { hospitalId: hospital.id, phone, isActive: true },
          select: {
            id: true,
            hospitalId: true,
            patientId: true,
            firstName: true,
            lastName: true,
            phone: true,
            email: true,
          },
        })

        if (!patient) {
          return NextResponse.json(
            { error: await translateError('Patient not found') },
            { status: 404 }
          )
        }

        // Generate JWT
        const token = await createPatientToken({
          patientId: patient.id,
          hospitalId: patient.hospitalId,
          phone: patient.phone,
        })

        await recordSignIn(prisma, {
          hospitalId: patient.hospitalId,
          userId: null,
          entityType: 'Patient',
          entityId: patient.id,
          label: `${patient.firstName} ${patient.lastName} (${patient.patientId})`,
          source: 'patient-portal',
          ipAddress: clientAddress(req.headers),
          userAgent: req.headers.get('user-agent'),
        })

        const response = NextResponse.json({
          success: true,
          patient: {
            id: patient.id,
            patientId: patient.patientId,
            name: `${patient.firstName} ${patient.lastName}`,
            phone: patient.phone,
            email: patient.email,
          },
        })

        return setPatientCookie(response, token)
      }
    )
  } catch (err: unknown) {
    logger.error({ err }, 'Verify OTP error:')
    return NextResponse.json(
      { error: await translateError('Verification failed') },
      { status: 500 }
    )
  }
}
