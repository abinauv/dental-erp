import { createHash, timingSafeEqual } from 'crypto'

/**
 * Whether a request comes from the clinic's scheduler: it carries CRON_SECRET
 * as its Bearer token. Without a CRON_SECRET nobody gets in, in any
 * environment.
 */
export function isCronRequest(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  const given = req.headers.get('authorization')?.replace(/^Bearer /, '')
  if (!secret || !given) return false

  // Digests, so that the comparison always takes the same time.
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(given), digest(secret))
}
