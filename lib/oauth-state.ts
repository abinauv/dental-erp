import { createHmac, randomBytes, timingSafeEqual } from 'crypto'

export type OAuthProvider = 'GOOGLE' | 'OUTLOOK'

interface OAuthStatePayload {
  userId: string
  hospitalId: string
  provider: OAuthProvider
  nonce: string
  exp: number
}

/** OAuth authorization state is short-lived; the user completes consent in minutes. */
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000

function getSecret(): string {
  const secret = process.env.OAUTH_STATE_SECRET || process.env.NEXTAUTH_SECRET
  if (!secret) {
    throw new Error('OAUTH_STATE_SECRET or NEXTAUTH_SECRET must be set')
  }
  return secret
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

/**
 * Create a tamper-proof OAuth state token bound to the user, hospital and
 * provider. The state is signed with HMAC-SHA256 and expires after `ttlMs`.
 */
export function createOAuthState(
  input: { userId: string; hospitalId: string; provider: OAuthProvider },
  ttlMs: number = OAUTH_STATE_TTL_MS
): string {
  if (!input.userId || !input.hospitalId) {
    throw new Error('OAuth state requires userId and hospitalId')
  }
  const payload: OAuthStatePayload = {
    userId: input.userId,
    hospitalId: input.hospitalId,
    provider: input.provider,
    nonce: randomBytes(16).toString('hex'),
    exp: Date.now() + ttlMs,
  }
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  return `${encoded}.${sign(encoded, getSecret())}`
}

/**
 * Verify an OAuth state token's signature, expiry, claims and provider binding.
 * Returns null for any invalid, expired, tampered or cross-provider state.
 */
export function verifyOAuthState(
  state: string | null | undefined,
  expectedProvider: OAuthProvider
): { userId: string; hospitalId: string } | null {
  if (!state) return null
  const parts = state.split('.')
  if (parts.length !== 2) return null
  const [encoded, signature] = parts
  if (!encoded || !signature) return null

  let expected: string
  try {
    expected = sign(encoded, getSecret())
  } catch {
    return null
  }

  const providedBuf = Buffer.from(signature, 'utf8')
  const expectedBuf = Buffer.from(expected, 'utf8')
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    return null
  }

  let payload: unknown
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!payload || typeof payload !== 'object') return null

  const p = payload as Partial<OAuthStatePayload>
  if (typeof p.userId !== 'string' || !p.userId) return null
  if (typeof p.hospitalId !== 'string' || !p.hospitalId) return null
  if (p.provider !== expectedProvider) return null
  if (typeof p.exp !== 'number' || !Number.isFinite(p.exp) || p.exp <= Date.now()) return null
  if (typeof p.nonce !== 'string' || !p.nonce) return null

  return { userId: p.userId, hospitalId: p.hospitalId }
}
