import { decrypt, encrypt } from '@/lib/encryption'

// AES-256-GCM output from lib/encryption: iv(12 bytes):ciphertext:tag(16 bytes) in hex.
const ENCRYPTED_TOKEN_PATTERN = /^[0-9a-f]{24}:[0-9a-f]+:[0-9a-f]{32}$/

/** Encrypt a calendar OAuth token for storage. */
export function encryptCalendarToken(token: string): string {
  if (typeof token !== 'string' || !token) {
    throw new Error('Cannot encrypt an empty calendar token')
  }
  return encrypt(token)
}

/**
 * Decrypt a stored calendar token. Rows written before encryption was added
 * hold plaintext tokens and are returned as-is so existing connections keep
 * working; they are re-encrypted the next time the token is refreshed.
 */
export function decryptCalendarToken(stored: string): string {
  if (typeof stored !== 'string' || !stored) {
    throw new Error('Calendar token is empty')
  }
  if (!ENCRYPTED_TOKEN_PATTERN.test(stored)) {
    return stored
  }
  return decrypt(stored)
}

/** True when a stored token is in the encrypted envelope format. */
export function isEncryptedCalendarToken(stored: string): boolean {
  return ENCRYPTED_TOKEN_PATTERN.test(stored)
}
