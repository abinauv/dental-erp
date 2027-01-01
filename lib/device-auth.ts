import { createHash, randomBytes } from 'crypto'

/** A new key for a device. Only the hash is stored; the key is shown once. */
export function createDeviceApiKey(): { apiKey: string; apiKeyHash: string } {
  const apiKey = `derp_${randomBytes(32).toString('base64url')}`
  return { apiKey, apiKeyHash: hashDeviceApiKey(apiKey) }
}

// The key is 256 random bits, so it can't be guessed from its hash the way a
// password could: no slow password hash needed, and it can be looked up directly.
export function hashDeviceApiKey(apiKey: string): string {
  return createHash('sha256').update(apiKey).digest('hex')
}

/** A device as the API returns it: whether it has a key, but not the hash. */
export function withoutKeyHash<T extends { apiKeyHash: string | null }>(
  device: T
): Omit<T, 'apiKeyHash'> & { hasApiKey: boolean } {
  const { apiKeyHash, ...rest } = device
  return { ...rest, hasApiKey: Boolean(apiKeyHash) }
}
