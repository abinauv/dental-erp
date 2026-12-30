import { randomInt } from 'crypto'
import { NextResponse } from 'next/server'
import { headers } from 'next/headers'
import { jwtVerify } from 'jose'
import { auth } from './auth'
import { prisma } from './prisma'
import { translateError } from './i18n/api-messages'
import {
  auditUserAgent,
  beginAuditActor,
  establishExecutionContext,
  runWithSystemContext,
  runWithTenantContext,
} from './audit-context'
import { clientAddress } from './trusted-proxies'

// Someone whose password was set by an admin or an import must choose their
// own before using the app. The web app sends them to /change-password; the
// API answers this until they have.
export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED'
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

    // A JWT can't be revoked, so check on every request that the user and the
    // clinic are still active. Deactivating staff then cuts off mobile access
    // straight away instead of when the token expires.
    const user = await runWithSystemContext({ reason: 'mobile-token' }, () =>
      prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          isActive: true,
          mustChangePassword: true,
          hospitalId: true,
          hospital: { select: { isActive: true } },
        },
      })
    )
    if (
      !user?.isActive ||
      !user.hospital?.isActive ||
      typeof user.hospitalId !== 'string' ||
      !user.hospitalId
    ) {
      return null
    }
    // The clinic comes from the database row, never from the (possibly stale)
    // JWT claim; a token issued before a clinic change must not reach another.
    if (payload.hospitalId !== user.hospitalId) return null
    if (user.mustChangePassword) return PASSWORD_CHANGE_REQUIRED

    return {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
      role: payload.role,
      staffId: payload.staffId,
      hospitalId: user.hospitalId,
      isHospitalAdmin: payload.isHospitalAdmin,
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

  // Try the Better Auth web session first (cookie). Better Auth reads the
  // global User/auth tables, so it runs in the explicit auth context.
  const session = await runWithSystemContext({ reason: 'auth' }, () =>
    auth.api.getSession({ headers: requestHeaders })
  )

  if (session?.user) {
    const u = session.user as typeof session.user & {
      role: string
      staffId?: string
      hospitalId: string
      isHospitalAdmin: boolean
    }
    if (typeof u.hospitalId !== 'string' || !u.hospitalId) {
      return {
        error: NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 }),
        user: null,
        hospitalId: null,
      }
    }
    Object.assign(actor, { userId: u.id, hospitalId: u.hospitalId, source: 'web' })
    establishExecutionContext({ kind: 'tenant', hospitalId: u.hospitalId })
    // Read from the database, not the session: the session cookie caches the
    // user for minutes, and this changes when they set their password.
    const flags = await prisma.user.findUnique({
      where: { id: u.id },
      select: { mustChangePassword: true },
    })
    if (flags?.mustChangePassword) {
      return { error: await passwordChangeRequired(), user: null, hospitalId: null }
    }
    return {
      error: null,
      // Keep the exact shape the rest of the app and the mobile path produce.
      user: {
        id: u.id,
        email: u.email,
        name: u.name,
        role: u.role,
        staffId: u.staffId,
        hospitalId: u.hospitalId,
        isHospitalAdmin: u.isHospitalAdmin,
      },
      hospitalId: u.hospitalId,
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
    establishExecutionContext({ kind: 'tenant', hospitalId: mobileUser.hospitalId })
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

  const currentPatients = await runWithTenantContext(hospitalId, () =>
    prisma.patient.count({
      where: { hospitalId },
    })
  )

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

  const currentStaff = await runWithTenantContext(hospitalId, () =>
    prisma.user.count({
      where: { hospitalId, isActive: true },
    })
  )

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
