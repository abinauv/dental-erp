import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { createPatientToken, setPatientCookie, otpMatches, typedPhone } from '@/lib/patient-auth'
import { logger } from '@/lib/logger'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { translateError } from '@/lib/i18n/api-messages'
import { recordSignIn } from '@/lib/audit-log'
import { clientAddress } from '@/lib/trusted-proxies'

/**
 * POST: Verify OTP and return JWT in httpOnly cookie.
 * Body: { phone, otp, hospitalSlug }
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>
    const typed = typedPhone(body.phone)
    const otp = typeof body.otp === 'string' || typeof body.otp === 'number' ? `${body.otp}` : ''
    const hospitalSlug = typeof body.hospitalSlug === 'string' ? body.hospitalSlug : ''

    if (!typed || !otp || !hospitalSlug) {
      return NextResponse.json(
        { error: await translateError('Phone, OTP, and clinic identifier are required') },
        { status: 400 }
      )
    }

    // Cap total verify attempts per phone/IP (the per-OTP attempts counter below
    // only bounds guesses against one OTP; this bounds cycling through OTPs).
    const WINDOW = 10 * 60 * 1000
    const tooMany = async () =>
      NextResponse.json(
        { error: await translateError('Too many attempts. Please try again later.') },
        { status: 429 }
      )
    if (!(await checkRateLimit(`otp-verify-ip:${getClientIp(req)}`, 30, WINDOW)).allowed) {
      return tooMany()
    }

    // Find hospital
    const hospital = await prisma.hospital.findUnique({
      where: { slug: hospitalSlug },
      select: { id: true, isActive: true, patientPortalEnabled: true },
    })

    if (!hospital?.isActive || !hospital.patientPortalEnabled) {
      return NextResponse.json({ error: await translateError('Clinic not found') }, { status: 404 })
    }

    // The patient, and from here on the number as the clinic has it.
    const patient = await prisma.patient.findFirst({
      where: { hospitalId: hospital.id, phone: typed, isActive: true },
      orderBy: { createdAt: 'asc' },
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
    const phone = patient?.phone ?? typed
    const counted = `otp-verify:${hospital.id}:${phone.replace(/\D/g, '')}`
    if (!(await checkRateLimit(counted, 15, WINDOW)).allowed) return tooMany()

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

    if (!patient || !otpRecord) {
      return NextResponse.json(
        { error: await translateError('OTP expired or not found. Please request a new one.') },
        { status: 400 }
      )
    }

    // Count this attempt before looking at the code (max 3), so that attempts
    // made at the same moment are counted too.
    const attempt = await prisma.patientOTP.updateMany({
      where: { id: otpRecord.id, verified: false, attempts: { lt: 3 } },
      data: { attempts: { increment: 1 } },
    })
    if (attempt.count === 0) {
      return NextResponse.json(
        { error: await translateError('Too many failed attempts. Please request a new OTP.') },
        { status: 429 }
      )
    }

    // Verify OTP
    if (!otpMatches(otp, otpRecord.otp, hospital.id, phone)) {
      return NextResponse.json(
        { error: await translateError('Invalid OTP. Please try again.') },
        { status: 400 }
      )
    }

    // Mark OTP as verified: a code works once.
    const used = await prisma.patientOTP.updateMany({
      where: { id: otpRecord.id, verified: false },
      data: { verified: true },
    })
    if (used.count === 0) return tooMany()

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
  } catch (err: unknown) {
    logger.error({ err }, 'Verify OTP error:')
    return NextResponse.json(
      { error: await translateError('Verification failed') },
      { status: 500 }
    )
  }
}
