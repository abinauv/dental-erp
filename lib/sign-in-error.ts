/**
 * Why a staff sign-in failed, read from Better Auth's error response, so the
 * login page can say what actually went wrong. It used to report every failure
 * as a wrong password, which sent people looking for a password problem that
 * wasn't there (#131: the page was opened at an address the server doesn't
 * accept, and the correct password was "invalid").
 *
 * Client-safe: imported by the login page and by lib/auth.
 */

/** Error code lib/auth sends when the user or their clinic is deactivated. */
export const ACCOUNT_INACTIVE = 'ACCOUNT_INACTIVE'

/** Better Auth's codes for a request from an address it doesn't trust. */
const WRONG_ADDRESS_CODES = new Set([
  'INVALID_ORIGIN',
  'MISSING_OR_NULL_ORIGIN',
  'CROSS_SITE_NAVIGATION_LOGIN_BLOCKED',
])

/**
 * Where to go after signing in: a path on this site, or the dashboard. An
 * address on another site, in any spelling a browser accepts ("//host",
 * "/\\host", "https:host"), is not followed.
 */
export function localPath(wanted: string | null | undefined, fallback = '/dashboard'): string {
  if (!wanted || !/^\/(?![/\\])/.test(wanted) || /[\u0000-\u001f\\]/.test(wanted)) return fallback
  return wanted
}

export type SignInFailure =
  /** Wrong email or password. */
  | 'invalidCredentials'
  /** Right password, but the user or the clinic is deactivated. */
  | 'inactive'
  /** Rate-limited (5 attempts a minute per IP). */
  | 'tooMany'
  /** Opened at an address the server doesn't accept (NEXTAUTH_URL mismatch). */
  | 'wrongAddress'
  /** Anything else: server or database error, or no response at all. */
  | 'unavailable'

export function signInFailure(
  error: { status?: number; code?: string } | null | undefined
): SignInFailure {
  const status = error?.status ?? 0
  const code = error?.code
  if (status === 429) return 'tooMany'
  if (code && WRONG_ADDRESS_CODES.has(code)) return 'wrongAddress'
  if (code === ACCOUNT_INACTIVE) return 'inactive'
  if (status === 400 || status === 401) return 'invalidCredentials'
  return 'unavailable'
}
