import { createHash, randomBytes, timingSafeEqual } from 'crypto'

export function createDeviceApiKey(): { apiKey: string; apiKeyHash: string } {
  const apiKey = `derp_${randomBytes(32).toString('base64url')}`
  return { apiKey, apiKeyHash: hashDeviceApiKey(apiKey) }
}

export function hashDeviceApiKey(apiKey: string): string {
  return createHash('sha256').update(apiKey).digest('hex')
}

export function verifyDeviceApiKey(apiKey: string, apiKeyHash: string | null): boolean {
  if (!apiKeyHash || !/^[a-f0-9]{64}$/i.test(apiKeyHash)) return false

  const actual = Buffer.from(hashDeviceApiKey(apiKey), 'hex')
  const expected = Buffer.from(apiKeyHash, 'hex')
  return timingSafeEqual(actual, expected)
}

/** A device as the API returns it: whether it has a key, but not the hash. */
export function withoutKeyHash<T extends { apiKeyHash: string | null }>(
  device: T
): Omit<T, 'apiKeyHash'> & { hasApiKey: boolean } {
  const { apiKeyHash, ...rest } = device
  return { ...rest, hasApiKey: Boolean(apiKeyHash) }
}
