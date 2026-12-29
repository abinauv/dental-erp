// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))

const {
  mockRequireAuthAndRole,
  mockGetAuthenticatedHospital,
  mockExchangeGoogle,
  mockListGoogle,
  mockExchangeOutlook,
  mockListOutlook,
} = vi.hoisted(() => ({
  mockRequireAuthAndRole: vi.fn(),
  mockGetAuthenticatedHospital: vi.fn(),
  mockExchangeGoogle: vi.fn(),
  mockListGoogle: vi.fn(),
  mockExchangeOutlook: vi.fn(),
  mockListOutlook: vi.fn(),
}))

vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: mockRequireAuthAndRole,
  getAuthenticatedHospital: mockGetAuthenticatedHospital,
}))

vi.mock('@/lib/services/google-calendar', () => ({
  getAuthUrl: (state: string) =>
    `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}`,
  exchangeCodeForTokens: mockExchangeGoogle,
  listCalendars: mockListGoogle,
}))

vi.mock('@/lib/services/outlook-calendar', () => ({
  getAuthUrl: (state: string) =>
    `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?state=${encodeURIComponent(state)}`,
  exchangeCodeForTokens: mockExchangeOutlook,
  listCalendars: mockListOutlook,
}))

import { GET as googleAuthGET } from '@/app/api/integrations/google-calendar/auth/route'
import { GET as googleCallbackGET } from '@/app/api/integrations/google-calendar/callback/route'
import { GET as outlookAuthGET } from '@/app/api/integrations/outlook-calendar/auth/route'
import { GET as outlookCallbackGET } from '@/app/api/integrations/outlook-calendar/callback/route'
import { createOAuthState, verifyOAuthState } from '@/lib/oauth-state'
import { prisma } from '@/lib/prisma'

function authRequest(path: string) {
  return new NextRequest(`http://localhost${path}`)
}

function callbackRequest(provider: 'google' | 'outlook', code: string, state: string) {
  return new NextRequest(
    `http://localhost/api/integrations/${provider}-calendar/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`
  )
}

function mockSession(userId = 'u1', hospitalId = 'h1') {
  const result = {
    error: null,
    hospitalId,
    session: { user: { id: userId, hospitalId } },
    user: { id: userId },
    user_: undefined,
  }
  mockRequireAuthAndRole.mockResolvedValue(result)
  mockGetAuthenticatedHospital.mockResolvedValue({
    error: null,
    user: { id: userId },
    hospitalId,
  })
}

describe('OAuth state signing and callback validation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllEnvs()
    vi.stubEnv('GOOGLE_CALENDAR_CLIENT_ID', 'google-client')
    vi.stubEnv('OUTLOOK_CALENDAR_CLIENT_ID', 'outlook-client')
    mockSession()
    mockExchangeGoogle.mockResolvedValue({
      access_token: 'google-access',
      refresh_token: 'google-refresh',
      expires_in: 3600,
    })
    mockListGoogle.mockResolvedValue([])
    mockExchangeOutlook.mockResolvedValue({
      access_token: 'outlook-access',
      refresh_token: 'outlook-refresh',
      expires_in: 3600,
    })
    mockListOutlook.mockResolvedValue([])
    ;(prisma.calendarIntegration.upsert as any).mockResolvedValue({})
    ;(prisma.calendarIntegration.findUnique as any).mockResolvedValue(null)
  })

  it('issues a signed, expiring Google state that verifies for the same user', async () => {
    const res = await googleAuthGET(authRequest('/api/integrations/google-calendar/auth'))
    const body = await res.json()
    const url = new URL(body.authUrl)
    const state = url.searchParams.get('state')!

    expect(state).toContain('.')
    expect(verifyOAuthState(state, 'GOOGLE')).toEqual({ userId: 'u1', hospitalId: 'h1' })
    // Cross-provider replay is rejected.
    expect(verifyOAuthState(state, 'OUTLOOK')).toBeNull()
  })

  it('issues a signed, expiring Outlook state bound to the session hospital', async () => {
    const res = await outlookAuthGET(authRequest('/api/integrations/outlook-calendar/auth'))
    const body = await res.json()
    const state = new URL(body.authUrl).searchParams.get('state')!

    expect(verifyOAuthState(state, 'OUTLOOK')).toEqual({ userId: 'u1', hospitalId: 'h1' })
    expect(verifyOAuthState(state, 'GOOGLE')).toBeNull()
  })

  it('rejects a tampered state payload without exchanging the code or storing tokens', async () => {
    const original = createOAuthState({ userId: 'u1', hospitalId: 'h1', provider: 'GOOGLE' })
    const [encoded, signature] = original.split('.')
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString())
    const forged = Buffer.from(
      JSON.stringify({ ...decoded, userId: 'victim-user' }),
      'utf8'
    ).toString('base64url')
    const tampered = `${forged}.${signature}`

    expect(verifyOAuthState(tampered, 'GOOGLE')).toBeNull()

    const res = await googleCallbackGET(callbackRequest('google', 'auth-code', tampered))
    expect(res.headers.get('location')).toContain('/settings/integrations?error=invalid_state')
    expect(mockExchangeGoogle).not.toHaveBeenCalled()
    expect(prisma.calendarIntegration.upsert).not.toHaveBeenCalled()
  })

  it('rejects a legacy unsigned base64 JSON state', async () => {
    const legacy = Buffer.from(
      JSON.stringify({ userId: 'u1', hospitalId: 'h1' })
    ).toString('base64url')

    const res = await outlookCallbackGET(callbackRequest('outlook', 'auth-code', legacy))
    expect(res.headers.get('location')).toContain('/settings/integrations?error=invalid_state')
    expect(mockExchangeOutlook).not.toHaveBeenCalled()
    expect(prisma.calendarIntegration.upsert).not.toHaveBeenCalled()
  })

  it('rejects an expired state', async () => {
    const expired = createOAuthState(
      { userId: 'u1', hospitalId: 'h1', provider: 'GOOGLE' },
      -1000
    )
    expect(verifyOAuthState(expired, 'GOOGLE')).toBeNull()

    const res = await googleCallbackGET(callbackRequest('google', 'auth-code', expired))
    expect(res.headers.get('location')).toContain('/settings/integrations?error=invalid_state')
    expect(mockExchangeGoogle).not.toHaveBeenCalled()
    expect(prisma.calendarIntegration.upsert).not.toHaveBeenCalled()
  })

  it('rejects a state issued for a different provider callback', async () => {
    const googleState = createOAuthState({
      userId: 'u1',
      hospitalId: 'h1',
      provider: 'GOOGLE',
    })

    const res = await outlookCallbackGET(callbackRequest('outlook', 'auth-code', googleState))
    expect(res.headers.get('location')).toContain('/settings/integrations?error=invalid_state')
    expect(mockExchangeOutlook).not.toHaveBeenCalled()
    expect(prisma.calendarIntegration.upsert).not.toHaveBeenCalled()
  })

  it('rejects a valid-looking state when the browser session belongs to another user', async () => {
    const state = createOAuthState({ userId: 'u1', hospitalId: 'h1', provider: 'GOOGLE' })
    mockGetAuthenticatedHospital.mockResolvedValue({
      error: null,
      user: { id: 'u2' },
      hospitalId: 'h1',
    })

    const res = await googleCallbackGET(callbackRequest('google', 'auth-code', state))
    expect(res.headers.get('location')).toContain('/settings/integrations?error=invalid_state')
    expect(mockExchangeGoogle).not.toHaveBeenCalled()
    expect(prisma.calendarIntegration.upsert).not.toHaveBeenCalled()
  })

  it('accepts a valid state matching the current session and stores the integration', async () => {
    const state = createOAuthState({ userId: 'u1', hospitalId: 'h1', provider: 'GOOGLE' })

    const res = await googleCallbackGET(callbackRequest('google', 'auth-code', state))
    expect(res.headers.get('location')).toContain(
      '/settings/integrations?success=connected'
    )
    expect(mockExchangeGoogle).toHaveBeenCalledWith('auth-code')
    expect(prisma.calendarIntegration.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_provider: { userId: 'u1', provider: 'GOOGLE' } },
        create: expect.objectContaining({
          hospitalId: 'h1',
          userId: 'u1',
          provider: 'GOOGLE',
        }),
      })
    )
  })
})
