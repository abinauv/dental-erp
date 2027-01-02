import { NextRequest, NextResponse } from 'next/server'
import { getSessionCookie } from 'better-auth/cookies'
import { auth } from '@/lib/auth'

// Routes that require specific roles, as in config/nav.ts and the APIs behind
// them (tests/unit/nav-roles.test.ts compares the three). The first prefix that
// matches decides, so a page with rules of its own comes before its section.
const roleRoutes: Record<string, string[]> = {
  '/appointments/waitlist': ['ADMIN', 'DOCTOR', 'RECEPTIONIST'],
  '/communications/analytics': ['ADMIN'],
  '/communications/automations': ['ADMIN'],
  '/communications/feedback': ['ADMIN'],
  '/reports/audit-log': ['ADMIN'],
  '/settings': ['ADMIN'],
  '/staff': ['ADMIN'],
  '/inventory': ['ADMIN'],
  '/billing': ['ADMIN', 'ACCOUNTANT', 'RECEPTIONIST'],
  '/lab': ['ADMIN', 'DOCTOR', 'LAB_TECH'],
  '/treatments': ['ADMIN', 'DOCTOR'],
  '/reports': ['ADMIN', 'ACCOUNTANT', 'DOCTOR'],
  '/communications': ['ADMIN', 'RECEPTIONIST'],
}

// Pages under a gated prefix that are everyone's own: name, language, password.
const ownPages = ['/settings/profile']

// Public routes that don't require authentication.
//
// Everything under /portal and /pay is patient-facing and must not be gated by
// the staff session: patients have their own cookie, issued by the OTP flow and
// checked in app/portal/(secure)/layout.tsx. Gating them here sent patients to
// the staff login page, which made the portal unreachable entirely.
const publicRoutes = [
  '/login',
  '/forgot-password',
  '/reset-password',
  '/signup',
  '/verify-email',
  '/invite/accept',
  '/portal',
  '/pay',
  // The app's icons and the manifest that names them. A browser asks for these
  // without signing in, and got the login page instead.
  '/icon',
  '/manifest.json',
]

// Read the full session (incl. role) for role-gated prefixes. getSessionCookie
// is presence-only, so role checks need the session itself. This runs only on
// navigations to role-gated areas, keeping the common path cookie-only.
//
// Read in-process (proxy runs on the Node.js runtime), not by fetching
// /api/auth/get-session: those self-requests all came from one address, so
// Better Auth's rate limiter throttled them as a single client.
async function getSessionRole(req: NextRequest): Promise<string | null> {
  try {
    const session = await auth.api.getSession({ headers: req.headers })
    return (session?.user as { role?: string } | undefined)?.role ?? null
  } catch {
    return null
  }
}

export default async function proxy(req: NextRequest) {
  const { nextUrl } = req
  const pathname = nextUrl.pathname

  // Let all API routes through — they handle their own auth via
  // getAuthenticatedHospital() (which also supports mobile Bearer tokens).
  if (pathname.startsWith('/api/')) {
    return NextResponse.next()
  }

  // Optimistic cookie-only check (no DB hit). Protected pages/actions still
  // validate the session server-side.
  const isLoggedIn = !!getSessionCookie(req)

  const isPublicRoute = publicRoutes.some((route) => pathname.startsWith(route))
  const isLandingPage = pathname === '/'

  if (isPublicRoute || isLandingPage) {
    if (isLoggedIn && (pathname === '/login' || pathname === '/signup' || pathname === '/')) {
      return NextResponse.redirect(new URL('/dashboard', nextUrl))
    }
    return NextResponse.next()
  }

  // Protected routes - require authentication
  if (!isLoggedIn) {
    const loginUrl = new URL('/login', nextUrl)
    loginUrl.searchParams.set('callbackUrl', pathname)
    return NextResponse.redirect(loginUrl)
  }

  // Onboarding page is allowed for any logged-in user.
  if (pathname.startsWith('/onboarding')) {
    return NextResponse.next()
  }

  // Role-based access for the gated prefixes.
  const gatedPrefix =
    !ownPages.includes(pathname) && Object.keys(roleRoutes).find((p) => pathname.startsWith(p))
  if (gatedPrefix) {
    // Fail closed: a role we can't read is not a role that's allowed in.
    const role = await getSessionRole(req)
    if (!role || !roleRoutes[gatedPrefix].includes(role)) {
      return NextResponse.redirect(new URL('/dashboard', nextUrl))
    }
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public folder
     * - api/health and api/ready — the liveness and readiness probes.
     *
     * The probes are excluded here rather than allowed through the handler so
     * that they never invoke auth at all. An orchestrator polls these every
     * few seconds for the life of the container; making each poll decode a
     * session is wasted work, and it couples the probe to the auth layer, so
     * a fault in auth would take the health check down with it — exactly when
     * an accurate health signal matters most.
     */
    '/((?!_next/static|_next/image|favicon.ico|public|api/health|api/ready).*)',
  ],
}
