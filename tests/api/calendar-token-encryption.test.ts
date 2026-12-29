// @ts-nocheck
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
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

vi.mock('@/lib/services/google-calendar', async (importOriginal) => {
  const actual = await importOriginal<any>()
  return {
    ...actual,
    exchangeCodeForTokens: mockExchangeGoogle,
    listCalendars: mockListGoogle,
  }
})

vi.mock('@/lib/services/outlook-calendar', async (importOriginal) => {
  const actual = await importOriginal<any>()
  return {
    ...actual,
    exchangeCodeForTokens: mockExchangeOutlook,
    listCalendars: mockListOutlook,
  }
})

import { GET as googleCallbackGET } from '@/app/api/integrations/google-calendar/callback/route'
import { GET as outlookCallbackGET } from '@/app/api/integrations/outlook-calendar/callback/route'
import {
  encryptCalendarToken,
  decryptCalendarToken,
  isEncryptedCalendarToken,
} from '@/lib/calendar-tokens'
import { createOAuthState } from '@/lib/oauth-state'
import { prisma } from '@/lib/prisma'

function callbackRequest(provider: 'google' | 'outlook', state: string) {
  return new NextRequest(
    `http://localhost/api/integrations/${provider}-calendar/callback?code=test-code&state=${encodeURIComponent(state)}`
  )
}

describe('calendar token encryption at rest', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllEnvs()
    vi.stubEnv('GOOGLE_CALENDAR_CLIENT_ID', 'google-client')
    vi.stubEnv('OUTLOOK_CALENDAR_CLIENT_ID', 'outlook-client')
    mockGetAuthenticatedHospital.mockResolvedValue({
      error: null,
      user: { id: 'u1' },
      hospitalId: 'h1',
    })
    mockRequireAuthAndRole.mockResolvedValue({
      error: null,
      hospitalId: 'h1',
      session: { user: { id: 'u1', hospitalId: 'h1' } },
    })
    ;(prisma.calendarIntegration.upsert as any).mockResolvedValue({})
    ;(prisma.calendarIntegration.findUnique as any).mockResolvedValue(null)
  })

  it('round-trips tokens through AES-256-GCM encryption', () => {
    const encrypted = encryptCalendarToken('ya29.secret-access-token')

    expect(encrypted).not.toContain('secret-access-token')
    expect(isEncryptedCalendarToken(encrypted)).toBe(true)
    expect(decryptCalendarToken(encrypted)).toBe('ya29.secret-access-token')
  })

  it('reads legacy plaintext tokens transparently and flags them as unencrypted', () => {
    expect(isEncryptedCalendarToken('ya29.legacy-plaintext')).toBe(false)
    expect(decryptCalendarToken('ya29.legacy-plaintext')).toBe('ya29.legacy-plaintext')
  })

  it('rejects empty tokens', () => {
    expect(() => encryptCalendarToken('')).toThrow()
    expect(() => decryptCalendarToken('')).toThrow()
  })

  it('encrypts Google access and refresh tokens before storing them', async () => {
    mockExchangeGoogle.mockResolvedValue({
      access_token: 'google-access-plain',
      refresh_token: 'google-refresh-plain',
      expires_in: 3600,
    })
    mockListGoogle.mockResolvedValue([])

    const state = createOAuthState({ userId: 'u1', hospitalId: 'h1', provider: 'GOOGLE' })
    const res = await googleCallbackGET(callbackRequest('google', state))

    expect(res.headers.get('location')).toContain('/settings/integrations?success=connected')
    const upsertArg = (prisma.calendarIntegration.upsert as any).mock.calls[0][0]
    expect(upsertArg.create.accessToken).not.toBe('google-access-plain')
    expect(upsertArg.create.refreshToken).not.toBe('google-refresh-plain')
    expect(upsertArg.update.accessToken).not.toBe('google-access-plain')
    expect(upsertArg.update.refreshToken).not.toBe('google-refresh-plain')
    expect(decryptCalendarToken(upsertArg.create.accessToken)).toBe('google-access-plain')
    expect(decryptCalendarToken(upsertArg.create.refreshToken)).toBe('google-refresh-plain')
    expect(decryptCalendarToken(upsertArg.update.accessToken)).toBe('google-access-plain')
    expect(decryptCalendarToken(upsertArg.update.refreshToken)).toBe('google-refresh-plain')
  })

  it('encrypts Outlook access and refresh tokens before storing them', async () => {
    mockExchangeOutlook.mockResolvedValue({
      access_token: 'outlook-access-plain',
      refresh_token: 'outlook-refresh-plain',
      expires_in: 3600,
    })
    mockListOutlook.mockResolvedValue([])

    const state = createOAuthState({ userId: 'u1', hospitalId: 'h1', provider: 'OUTLOOK' })
    const res = await outlookCallbackGET(callbackRequest('outlook', state))

    expect(res.headers.get('location')).toContain('/settings/integrations?success=connected')
    const upsertArg = (prisma.calendarIntegration.upsert as any).mock.calls[0][0]
    expect(upsertArg.create.accessToken).not.toBe('outlook-access-plain')
    expect(upsertArg.create.refreshToken).not.toBe('outlook-refresh-plain')
    expect(decryptCalendarToken(upsertArg.create.accessToken)).toBe('outlook-access-plain')
    expect(decryptCalendarToken(upsertArg.create.refreshToken)).toBe('outlook-refresh-plain')
  })
})

describe('calendar sync uses decrypted tokens', () => {
  const mockFetch = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', mockFetch)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('decrypts the stored Google token before calling the calendar API', async () => {
    const integration = {
      id: 'int-1',
      accessToken: encryptCalendarToken('google-access-secret'),
      refreshToken: encryptCalendarToken('google-refresh-secret'),
      syncEnabled: true,
      calendarId: 'primary',
    }
    ;(prisma.calendarIntegration.findUnique as any).mockResolvedValue(integration)
    ;(prisma.user.findUnique as any).mockResolvedValue({
      id: 'u1',
      staff: { id: 'staff-1' },
    })
    ;(prisma.appointment.findMany as any).mockResolvedValue([])
    ;(prisma.calendarIntegration.update as any).mockResolvedValue({})
    mockFetch.mockResolvedValueOnce({ ok: true })

    const { syncAppointments } = await import('@/lib/services/google-calendar')
    await syncAppointments('int-1', 'h1', 'u1')

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/users/me/calendarList'),
      expect.objectContaining({
        headers: { Authorization: 'Bearer google-access-secret' },
      })
    )
  })

  it('re-encrypts refreshed Google access tokens when persisting them', async () => {
    const integration = {
      id: 'int-1',
      accessToken: encryptCalendarToken('expired-access-secret'),
      refreshToken: encryptCalendarToken('valid-refresh-secret'),
      syncEnabled: true,
      calendarId: 'primary',
    }
    ;(prisma.calendarIntegration.findUnique as any).mockResolvedValue(integration)
    ;(prisma.user.findUnique as any).mockResolvedValue({
      id: 'u1',
      staff: { id: 'staff-1' },
    })
    ;(prisma.appointment.findMany as any).mockResolvedValue([])
    ;(prisma.calendarIntegration.update as any).mockResolvedValue({})

    mockFetch
      .mockResolvedValueOnce({ ok: false }) // existing access token rejected
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ access_token: 'fresh-access-secret', expires_in: 3600 }),
      }) // refresh endpoint

    const { syncAppointments } = await import('@/lib/services/google-calendar')
    await syncAppointments('int-1', 'h1', 'u1')

    const tokenUpdate = (prisma.calendarIntegration.update as any).mock.calls.find(
      (call: any) => call[0].data?.accessToken
    )
    expect(tokenUpdate).toBeTruthy()
    expect(tokenUpdate[0].data.accessToken).not.toBe('fresh-access-secret')
    expect(decryptCalendarToken(tokenUpdate[0].data.accessToken)).toBe('fresh-access-secret')
    // The refresh call received the decrypted refresh token.
    expect(mockFetch.mock.calls[1][1].body.toString()).toContain('refresh_token=valid-refresh-secret')
  })
})
