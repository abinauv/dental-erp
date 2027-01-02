import { randomInt } from 'crypto'
import { NextResponse } from 'next/server'
import { headers } from 'next/headers'
import { jwtVerify } from 'jose'
import { auth } from './auth'
import { prisma } from './prisma'
import { translateError } from './i18n/api-messages'
import { auditUserAgent, beginAuditActor } from './audit-context'
import { clientAddress } from './trusted-proxies'

// Someone whose password was set by an admin or an import must choose their
// own before using the app. The web app sends them to /change-password; the
// API answers this until they have.
export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED'
/** What a mobile app's token is for; the patient portal's tokens say otherwise. */
export const MOBILE_AUDIENCE = 'mobile'
async function passwordChangeRequired() {
  return NextResponse.json(
    {
      error: await translateError('Choose a new password before continuing.'),
      code: PASSWORD_CHANGE_REQUIRED,
    },
    { status: 403 }
  )
}

/**
 * Verify a mobile Bearer token (JWT signed with NEXTAUTH_SECRET via jose).
 * Returns the decoded user payload, PASSWORD_CHANGE_REQUIRED, or null.
 */
async function verifyMobileToken(): Promise<any | null> {
  try {
    const headersList = await headers()
    const authHeader = headersList.get('authorization')
    if (!authHeader?.startsWith('Bearer ')) return null

    const token = authHeader.slice(7)
    const secret = new TextEncoder().encode(process.env.NEXTAUTH_SECRET!)
    const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] })
    // Tokens from before 3.4.0 name no audience, and lapse within hours.
    if (payload.aud !== undefined && payload.aud !== MOBILE_AUDIENCE) return null
    if (typeof payload.sub !== 'string' || !payload.sub) return null

    // The token only says who this is. What they may do comes from the
    // database on every request, so a change of role, a move or a deactivation
    // counts straight away instead of when the token expires.
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        email: true,
        name: true,
        role: true,
        hospitalId: true,
        isHospitalAdmin: true,
        isActive: true,
        mustChangePassword: true,
        hospital: { select: { isActive: true } },
      },
    })
    if (!user?.isActive || !user.hospital?.isActive) return null
    if (user.mustChangePassword) return PASSWORD_CHANGE_REQUIRED

    return {
      id: payload.sub,
      email: user.email,
      name: user.name,
      role: user.role,
      staffId: typeof payload.staffId === 'string' ? payload.staffId : undefined,
      hospitalId: user.hospitalId,
      isHospitalAdmin: user.isHospitalAdmin,
    }
  } catch {
    return null
  }
}

/**
 * Get authenticated user's hospital context for API routes.
 * Supports both NextAuth session cookies (web) and Bearer tokens (mobile).
 */
export async function getAuthenticatedHospital() {
  // Changes this request makes are logged as this user's (lib/audit-log). It
  // must start before the first await to reach the calling route.
  const actor = beginAuditActor()
  const requestHeaders = await headers()
  actor.ipAddress = clientAddress(requestHeaders) ?? undefined
  actor.userAgent = auditUserAgent(requestHeaders.get('user-agent'))

  // Try the Better Auth web session first (cookie).
  const session = await auth.api.getSession({ headers: requestHeaders })

  if (session?.user) {
    const u = session.user as typeof session.user & {
      role: string
      staffId?: string
      hospitalId: string
      isHospitalAdmin: boolean
    }
    // Read from the database, not the session: the session cookie caches the
    // user for minutes, and a change of role, a deactivation or a new password
    // must count at once.
    const current = await prisma.user.findUnique({
      where: { id: u.id },
      select: {
        role: true,
        hospitalId: true,
        isHospitalAdmin: true,
        isActive: true,
        mustChangePassword: true,
        hospital: { select: { isActive: true } },
      },
    })
    if (!current?.isActive || !current.hospital?.isActive) {
      return {
        error: NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 }),
        user: null,
        hospitalId: null,
      }
    }
    if (current.mustChangePassword) {
      return { error: await passwordChangeRequired(), user: null, hospitalId: null }
    }
    Object.assign(actor, { userId: u.id, hospitalId: current.hospitalId, source: 'web' })
    return {
      error: null,
      // Keep the exact shape the rest of the app and the mobile path produce.
      user: {
        id: u.id,
        email: u.email,
        name: u.name,
        role: current.role,
        staffId: u.staffId,
        hospitalId: current.hospitalId,
        isHospitalAdmin: current.isHospitalAdmin,
      },
      hospitalId: current.hospitalId,
    }
  }

  // Fallback: try mobile Bearer token
  const mobileUser = await verifyMobileToken()
  if (mobileUser === PASSWORD_CHANGE_REQUIRED) {
    return { error: await passwordChangeRequired(), user: null, hospitalId: null }
  }
  if (mobileUser) {
    Object.assign(actor, {
      userId: mobileUser.id,
      hospitalId: mobileUser.hospitalId,
      source: 'mobile',
    })
    return {
      error: null,
      user: mobileUser,
      hospitalId: mobileUser.hospitalId,
    }
  }

  return {
    error: NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 }),
    user: null,
    hospitalId: null,
  }
}

/**
 * Check if the user has one of the required roles.
 * Returns a 403 response if not authorized.
 */
export function requireRole(userRole: string, allowedRoles: string[]) {
  if (!allowedRoles.includes(userRole)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  return null
}

/**
 * Combined auth check: verifies authentication and role access.
 * Use in API route handlers for consistent auth + role checking.
 */
export async function requireAuthAndRole(allowedRoles?: string[]) {
  const { error, user, hospitalId } = await getAuthenticatedHospital()

  if (error || !user || !hospitalId) {
    return {
      error:
        error ||
        NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 }),
      user: null,
      hospitalId: null,
      session: null,
    }
  }

  if (allowedRoles) {
    // As requireRole, with the message in the requester's language.
    if (requireRole(user.role, allowedRoles)) {
      return {
        error: NextResponse.json({ error: await translateError('Forbidden') }, { status: 403 }),
        user: null,
        hospitalId: null,
        session: null,
      }
    }
  }

  return { error: null, user, hospitalId, session: { user } }
}

/**
 * Plan limits configuration
 */
export const PLAN_LIMITS = {
  FREE: {
    patientLimit: 100,
    staffLimit: 3,
    storageLimitMb: 500,
  },
  PROFESSIONAL: {
    patientLimit: -1, // Unlimited
    staffLimit: -1,
    storageLimitMb: -1,
  },
  ENTERPRISE: {
    patientLimit: -1,
    staffLimit: -1,
    storageLimitMb: -1,
  },
  SELF_HOSTED: {
    patientLimit: -1,
    staffLimit: -1,
    storageLimitMb: -1,
  },
}

/**
 * Get hospital with plan limits
 */
export async function getHospitalWithLimits(hospitalId: string) {
  return prisma.hospital.findUnique({
    where: { id: hospitalId },
    select: {
      id: true,
      name: true,
      slug: true,
      plan: true,
      patientLimit: true,
      staffLimit: true,
      storageLimitMb: true,
      isActive: true,
      onboardingCompleted: true,
    },
  })
}

/**
 * Check if hospital has reached patient limit
 */
export async function checkPatientLimit(
  hospitalId: string
): Promise<{ allowed: boolean; current: number; max: number }> {
  const hospital = await getHospitalWithLimits(hospitalId)

  if (!hospital) {
    return { allowed: false, current: 0, max: 0 }
  }

  // -1 means unlimited
  if (hospital.patientLimit === -1) {
    return { allowed: true, current: 0, max: -1 }
  }

  const currentPatients = await prisma.patient.count({
    where: { hospitalId },
  })

  return {
    allowed: currentPatients < hospital.patientLimit,
    current: currentPatients,
    max: hospital.patientLimit,
  }
}

/**
 * Check if hospital has reached staff limit
 */
export async function checkStaffLimit(
  hospitalId: string
): Promise<{ allowed: boolean; current: number; max: number }> {
  const hospital = await getHospitalWithLimits(hospitalId)

  if (!hospital) {
    return { allowed: false, current: 0, max: 0 }
  }

  // -1 means unlimited
  if (hospital.staffLimit === -1) {
    return { allowed: true, current: 0, max: -1 }
  }

  const currentStaff = await prisma.user.count({
    where: { hospitalId, isActive: true },
  })

  return {
    allowed: currentStaff < hospital.staffLimit,
    current: currentStaff,
    max: hospital.staffLimit,
  }
}

/**
 * Generate a unique slug from hospital name
 */
export async function generateUniqueSlug(name: string): Promise<string> {
  const baseSlug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

  let slug = baseSlug
  let counter = 1

  while (await prisma.hospital.findUnique({ where: { slug } })) {
    slug = `${baseSlug}-${counter}`
    counter++
  }

  return slug
}

/**
 * Generate a random token for email verification or staff invites.
 * Uses the CSPRNG: Math.random() is predictable, and these tokens grant
 * access.
 */
export function generateToken(length = 32): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  let token = ''
  for (let i = 0; i < length; i++) {
    token += chars.charAt(randomInt(chars.length))
  }
  return token
}
