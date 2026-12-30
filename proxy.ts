import { NextRequest, NextResponse } from 'next/server'
import { getSessionCookie } from 'better-auth/cookies'
import { auth } from '@/lib/auth'
import { buildContentSecurityPolicy } from '@/lib/content-security-policy'
import { runWithSystemContext } from '@/lib/audit-context'

// Routes that require specific roles
const roleRoutes: Record<string, string[]> = {
  '/settings': ['ADMIN'],
  '/staff': ['ADMIN'],
  '/inventory': ['ADMIN'],
  '/billing': ['ADMIN', 'ACCOUNTANT', 'RECEPTIONIST'],
  '/lab': ['ADMIN', 'DOCTOR', 'LAB_TECH'],
  '/treatments': ['ADMIN', 'DOCTOR'],
  '/reports': ['ADMIN', 'ACCOUNTANT', 'DOCTOR'],
  '/communications': ['ADMIN', 'RECEPTIONIST'],
}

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
    const session = await runWithSystemContext({ reason: 'auth' }, () =>
      auth.api.getSession({ headers: req.headers })
    )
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
  // API responses keep the baseline CSP from next.config.js (no HTML nonce).
  if (pathname.startsWith('/api/')) {
    return NextResponse.next()
  }

  // Per-request nonce for page documents. Next.js reads the request CSP header
  // and attaches this nonce to the framework's inline scripts. The response
  // CSP is intersected by the browser with the baseline policy in next.config.
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64')
  const pageCsp = buildContentSecurityPolicy({ nonce })
  const requestHeaders = new Headers()
  if (typeof (req.headers as { forEach?: unknown }).forEach === 'function') {
    req.headers.forEach((value, key) => requestHeaders.set(key, value))
  }
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('Content-Security-Policy', pageCsp)

  const passThrough = () => {
    const response = NextResponse.next({ request: { headers: requestHeaders } })
    response.headers?.set('Content-Security-Policy', pageCsp)
    return response
  }
  const redirect = (url: URL) => {
    const response = NextResponse.redirect(url)
    response.headers?.set('Content-Security-Policy', pageCsp)
    return response
  }

  // Optimistic cookie-only check (no DB hit). Protected pages/actions still
  // validate the session server-side.
  const isLoggedIn = !!getSessionCookie(req)

  const isPublicRoute = publicRoutes.some((route) => pathname.startsWith(route))
  const isLandingPage = pathname === '/'

  if (isPublicRoute || isLandingPage) {
    if (isLoggedIn && (pathname === '/login' || pathname === '/signup' || pathname === '/')) {
      return redirect(new URL('/dashboard', nextUrl))
    }
    return passThrough()
  }

  // Protected routes - require authentication
  if (!isLoggedIn) {
    const loginUrl = new URL('/login', nextUrl)
    loginUrl.searchParams.set('callbackUrl', pathname)
    return redirect(loginUrl)
  }

  // Onboarding page is allowed for any logged-in user.
  if (pathname.startsWith('/onboarding')) {
    return passThrough()
  }

  // Role-based access for the gated prefixes.
  const gatedPrefix = Object.keys(roleRoutes).find((p) => pathname.startsWith(p))
  if (gatedPrefix) {
    // Fail closed: a role we can't read is not a role that's allowed in.
    const role = await getSessionRole(req)
    if (!role || !roleRoutes[gatedPrefix].includes(role)) {
      return redirect(new URL('/dashboard', nextUrl))
    }
  }

  return passThrough()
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
