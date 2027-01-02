import { afterEach, describe, expect, it, vi } from 'vitest'
import { isCronRequest } from '@/lib/cron-auth'

const request = (authorization?: string) =>
  new Request('http://localhost/api/cron/outbox', {
    headers: authorization ? { authorization } : {},
  })

describe('isCronRequest', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('accepts the scheduler’s secret only', () => {
    vi.stubEnv('CRON_SECRET', 'right')
    expect(isCronRequest(request('Bearer right'))).toBe(true)
    expect(isCronRequest(request('Bearer wrong'))).toBe(false)
    expect(isCronRequest(request('Bearer right2'))).toBe(false)
    expect(isCronRequest(request())).toBe(false)
  })

  it.each([undefined, ''])('lets nobody in while CRON_SECRET is %j', (secret) => {
    vi.stubEnv('CRON_SECRET', secret)
    expect(isCronRequest(request('Bearer undefined'))).toBe(false)
    expect(isCronRequest(request('Bearer '))).toBe(false)
    expect(isCronRequest(request())).toBe(false)
  })
})
