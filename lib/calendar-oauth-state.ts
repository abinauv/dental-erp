import { createHmac } from 'crypto'
import { signaturesMatch } from './payment-gateways/signature'

/**
 * The `state` sent through Google/Microsoft when connecting a calendar.
 *
 * It names the user who started the connection, so it has to be unforgeable:
 * otherwise anyone could attach their own calendar to another user's account.
 * The callback also checks it against whoever is signed in.
 */
const MAX_AGE_MS = 10 * 60 * 1000

type Provider = 'GOOGLE' | 'OUTLOOK'

// A key of its own, derived from NEXTAUTH_SECRET: session and mobile tokens are
// signed with the secret itself, and the state travels through other sites'
// URLs, so it must never be usable as one of those.
function sign(payload: string): string {
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret) throw new Error('NEXTAUTH_SECRET is not set')
  const key = createHmac('sha256', secret).update('calendar-oauth-state').digest()
  return createHmac('sha256', key).update(payload).digest('base64url')
}

export function createCalendarState(userId: string, provider: Provider): string {
  const payload = Buffer.from(
    JSON.stringify({ userId, provider, expires: Date.now() + MAX_AGE_MS })
  ).toString('base64url')
  return `${payload}.${sign(payload)}`
}

/** True when this user started connecting this provider in the last ten minutes. */
export function isCalendarStateValid(state: string, userId: string, provider: Provider): boolean {
  const [payload, signature, ...rest] = state.split('.')
  if (!payload || !signature || rest.length > 0) return false
  if (!signaturesMatch(sign(payload), signature)) return false

  const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString())
  return decoded.userId === userId && decoded.provider === provider && decoded.expires > Date.now()
}
