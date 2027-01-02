import { NextRequest, NextResponse } from 'next/server'
import { cookies, headers } from 'next/headers'
import { SignJWT, jwtVerify } from 'jose'
import { createHmac, randomInt, timingSafeEqual } from 'crypto'
import { prisma } from './prisma'
import { auditUserAgent, beginAuditActor } from './audit-context'
import { clientAddress } from './trusted-proxies'

const COOKIE_NAME = 'patient-portal-token'
// What a token is for. Staff and patient tokens are both signed by this server,
// and one must never be taken for the other.
const PATIENT_AUDIENCE = 'patient-portal'

// Patient session tokens and OTP hashes are keyed with NEXTAUTH_SECRET. The
// development fallback must never be used in production, where anyone who
// read this file could forge a patient session with it. Resolved on use, not
// at import, because `next build` runs in production mode without secrets.
function secret(): string {
  const value = process.env.NEXTAUTH_SECRET
  if (value) return value
  if (process.env.NODE_ENV === 'production') throw new Error('NEXTAUTH_SECRET is not set')
  return 'patient-portal-secret'
}

function jwtSecret(): Uint8Array {
  return new TextEncoder().encode(secret())
}

interface PatientTokenPayload {
  patientId: string
  hospitalId: string
  phone: string
}

/**
 * A phone number someone typed, or null when it isn't one. Look the patient up
 * with it, and use the patient's own stored number for everything after that
 * (limits, the code, the SMS): the database treats several spellings of a number
 * as the same, and each of them must count as one phone.
 */
export function typedPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const phone = value.normalize('NFKC').trim()
  return /^(?=(?:\D*\d){5})[+(]?[\d(][\d\s()./-]{3,24}$/.test(phone) ? phone : null
}

/**
 * Generate a 6-digit OTP from a cryptographic source. Math.random() is
 * predictable once a few outputs are known, e.g. codes sent to your own phone.
 */
export function generateOTP(): string {
  return String(randomInt(100000, 1000000))
}

/**
 * What PatientOTP stores instead of the code. A 6-digit code has only a million
 * values, so a plain hash would fall to brute force from a database dump;
 * keying it with the server secret means a dump alone can't recover a live
 * code. Bound to the clinic and phone it was sent to.
 */
export function hashOTP(otp: string, hospitalId: string, phone: string): string {
  return createHmac('sha256', secret()).update(`${hospitalId}:${phone}:${otp}`).digest('hex')
}

/** Constant-time check of a submitted code against a stored hashOTP value. */
export function otpMatches(
  otp: string,
  storedHash: string,
  hospitalId: string,
  phone: string
): boolean {
  const expected = Buffer.from(hashOTP(otp, hospitalId, phone))
  const stored = Buffer.from(storedHash)
  return expected.length === stored.length && timingSafeEqual(expected, stored)
}

/**
 * Create a JWT for authenticated patient
 */
export async function createPatientToken(payload: PatientTokenPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setAudience(PATIENT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(jwtSecret())
}

/**
 * Verify and decode patient JWT
 */
async function verifyPatientToken(token: string): Promise<PatientTokenPayload | null> {
  try {
    const { payload } = await jwtVerify(token, jwtSecret(), { algorithms: ['HS256'] })
    // Tokens from before 3.4.0 name no audience, and lapse within a week.
    if (payload.aud !== undefined && payload.aud !== PATIENT_AUDIENCE) return null
    const { patientId, hospitalId, phone } = payload
    // A missing id would otherwise match any patient: Prisma leaves an
    // undefined filter out.
    if (typeof patientId !== 'string' || !patientId) return null
    if (typeof hospitalId !== 'string' || !hospitalId) return null
    return { patientId, hospitalId, phone: typeof phone === 'string' ? phone : '' }
  } catch {
    return null
  }
}

/**
 * Get authenticated patient from request cookies.
 * Returns patient context or null.
 */
export async function getAuthenticatedPatient(req?: NextRequest) {
  // Changes this request makes are logged as made through the patient portal
  // (lib/audit-log). It must start before the first await to reach the route.
  const actor = beginAuditActor()
  let token: string | undefined

  if (req) {
    token = req.cookies.get(COOKIE_NAME)?.value
  } else {
    const cookieStore = await cookies()
    token = cookieStore.get(COOKIE_NAME)?.value
  }

  if (!token) return null

  const payload = await verifyPatientToken(token)
  if (!payload) return null

  // Verify patient still exists and is active
  const patient = await prisma.patient.findFirst({
    where: {
      id: payload.patientId,
      hospitalId: payload.hospitalId,
      isActive: true,
      // Switching the portal off, or closing the clinic, ends the sessions too.
      hospital: { isActive: true, patientPortalEnabled: true },
    },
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

  if (!patient) return null
  // Signed in with a number that is no longer this patient's.
  if (payload.phone && payload.phone !== patient.phone) return null

  const requestHeaders = req?.headers ?? (await headers())
  Object.assign(actor, {
    hospitalId: patient.hospitalId,
    source: 'patient-portal',
    ipAddress: clientAddress(requestHeaders) ?? undefined,
    userAgent: auditUserAgent(requestHeaders.get('user-agent')),
  })
  return patient
}

/**
 * Require authenticated patient — returns error response or patient context
 */
export async function requirePatientAuth(req?: NextRequest) {
  const patient = await getAuthenticatedPatient(req)

  if (!patient) {
    return {
      error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
      patient: null,
    }
  }

  return { error: null, patient }
}

// Secure wherever the app is served over https. A clinic that runs on plain http
// in its own network needs the cookie without the flag, or the browser drops it.
function cookieSecure(): boolean {
  const address = process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL || ''
  return address ? address.startsWith('https:') : process.env.NODE_ENV === 'production'
}

/**
 * Set patient auth cookie on response
 */
export function setPatientCookie(response: NextResponse, token: string) {
  response.cookies.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: cookieSecure(),
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60, // 7 days
    path: '/',
  })
  return response
}

/**
 * Clear patient auth cookie
 */
export function clearPatientCookie(response: NextResponse) {
  response.cookies.set(COOKIE_NAME, '', {
    httpOnly: true,
    secure: cookieSecure(),
    sameSite: 'lax',
    maxAge: 0,
    path: '/',
  })
  return response
}

export { COOKIE_NAME }
