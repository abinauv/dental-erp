import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockGetRedisConnection } = vi.hoisted(() => ({
  mockGetRedisConnection: vi.fn(),
}))

vi.mock('@/lib/queue/connection', () => ({
  getRedisConnection: mockGetRedisConnection,
}))

import { checkRateLimit, _resetRateLimits } from '@/lib/rate-limit'

describe('checkRateLimit (Redis failure → fail closed)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    _resetRateLimits()
  })

  it('denies requests when the Redis counter command fails', async () => {
    mockGetRedisConnection.mockResolvedValue({
      eval: vi.fn().mockRejectedValue(new Error('redis down')),
    })

    const result = await checkRateLimit('user-1', 10, 60_000)

    expect(result.allowed).toBe(false)
    expect(result.remaining).toBe(0)
    expect(result.retryAfterMs).toBe(60_000)
  })

  it('denies requests when connecting to Redis fails', async () => {
    mockGetRedisConnection.mockRejectedValue(new Error('connection refused'))

    const result = await checkRateLimit('user-1', 10, 60_000)

    expect(result.allowed).toBe(false)
    expect(result.retryAfterMs).toBe(60_000)
  })
})
