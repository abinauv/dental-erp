/**
 * Addresses Better Auth accepts sign-in requests from, on top of NEXTAUTH_URL
 * (and anything in BETTER_AUTH_TRUSTED_ORIGINS, which Better Auth reads itself).
 *
 * `next dev` moves to the next free port (3001, 3002, ...) when 3000 is taken,
 * so in development the page is often served from an address NEXTAUTH_URL
 * doesn't name, and Better Auth's origin check turned every sign-in away
 * (#131). In development only, accept localhost on any port. (Only localhost:
 * `next dev` serves its scripts to no other host unless allowedDevOrigins
 * says so.) A production server accepts only the addresses it's configured for.
 */
export function extraTrustedOrigins(nodeEnv = process.env.NODE_ENV): string[] {
  return nodeEnv === 'development' ? ['http://localhost:*'] : []
}
