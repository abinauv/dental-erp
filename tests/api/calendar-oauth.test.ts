// @ts-nocheck
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { createHmac } from 'crypto'

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))
vi.mock('@/lib/api-helpers', () => ({ requireAuthAndRole: vi.fn() }))

const google = vi.hoisted(() => ({
  getAuthUrl: vi.fn((state: string) => `https://accounts.example/?state=${state}`),
  exchangeCodeForTokens: vi.fn(),
  listCalendars: vi.fn(),
}))
const outlook = vi.hoisted(() => ({
  getAuthUrl: vi.fn((state: string) => `https://accounts.example/?state=${state}`),
  exchangeCodeForTokens: vi.fn(),
  listCalendars: vi.fn(),
}))
vi.mock('@/lib/services/google-calendar', () => google)
vi.mock('@/lib/services/outlook-calendar', () => outlook)

import { GET as googleAuth } from '@/app/api/integrations/google-calendar/auth/route'
import { GET as googleCallback } from '@/app/api/integrations/google-calendar/callback/route'
import { GET as outlookAuth } from '@/app/api/integrations/outlook-calendar/auth/route'
import { GET as outlookCallback } from '@/app/api/integrations/outlook-calendar/callback/route'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { prisma } from '@/lib/prisma'

const SECRET = 'test-secret-for-calendar-state-0123456789'

function signIn(id: string | null, hospitalId = 'h1') {
  vi.mocked(requireAuthAndRole).mockResolvedValue(
    (id
      ? { error: null, user: { id }, hospitalId, session: { user: { id, hospitalId } } }
      : {
          error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
          user: null,
          hospitalId: null,
          session: null,
        }) as any
  )
}

describe.each([
  ['GOOGLE', googleAuth, googleCallback, google],
  ['OUTLOOK', outlookAuth, outlookCallback, outlook],
] as const)('%s calendar connection', (provider, authRoute, callbackRoute, service) => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('NEXTAUTH_SECRET', SECRET)
    vi.stubEnv('GOOGLE_CALENDAR_CLIENT_ID', 'client')
    vi.stubEnv('OUTLOOK_CALENDAR_CLIENT_ID', 'client')
    service.exchangeCodeForTokens.mockResolvedValue({ access_token: 'a', refresh_token: 'r' })
    service.listCalendars.mockResolvedValue([])
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  async function start(): Promise<string> {
    const res = await authRoute(new NextRequest('http://localhost/auth'))
    return new URL((await res.json()).authUrl).searchParams.get('state')!
  }

  async function finish(state: string) {
    const url = new URL('http://localhost/callback')
    url.searchParams.set('code', 'code')
    url.searchParams.set('state', state)
    const res = await callbackRoute(new NextRequest(url))
    return new URL(res.headers.get('location')!).search
  }

  function expectRefused(search: string) {
    expect(search).toBe('?error=invalid_state')
    expect(service.exchangeCodeForTokens).not.toHaveBeenCalled()
    expect(prisma.calendarIntegration.upsert).not.toHaveBeenCalled()
  }

  it('connects the calendar to the signed-in user who started it', async () => {
    signIn('user-1')
    expect(await finish(await start())).toBe('?success=connected')
    const args = vi.mocked(prisma.calendarIntegration.upsert).mock.calls[0][0] as any
    expect(args.where.userId_provider).toEqual({ userId: 'user-1', provider })
    expect(args.create).toMatchObject({ userId: 'user-1', hospitalId: 'h1' })
  })

  it('refuses the unsigned state of 3.2.2 and earlier', async () => {
    signIn('attacker')
    const forged = Buffer.from(JSON.stringify({ userId: 'victim', hospitalId: 'h1' })).toString(
      'base64url'
    )
    expectRefused(await finish(forged))
  })

  it("refuses a state started by someone else, or changed after it's signed", async () => {
    signIn('user-1')
    const state = await start()
    const [payload, signature] = state.split('.')
    const changed = Buffer.from(
      Buffer.from(payload, 'base64url').toString().replace('user-1', 'user-2')
    ).toString('base64url')

    signIn('user-2')
    expectRefused(await finish(state))
    expectRefused(await finish(`${changed}.${signature}`))
    expectRefused(await finish(`${payload}.`))
    expectRefused(await finish(`${state}.x`))
  })

  it('refuses when nobody is signed in, or after ten minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    signIn('user-1')
    const state = await start()
    signIn(null)
    expectRefused(await finish(state))

    signIn('user-1')
    vi.setSystemTime(Date.now() + 10 * 60 * 1000 + 1)
    expectRefused(await finish(state))
  })

  it("refuses the other provider's state", async () => {
    signIn('user-1')
    const other = await (provider === 'GOOGLE' ? outlookAuth : googleAuth)(
      new NextRequest('http://localhost/auth')
    )
    expectRefused(await finish(new URL((await other.json()).authUrl).searchParams.get('state')!))
  })

  // Session and mobile tokens are HS256 JWTs signed with NEXTAUTH_SECRET itself.
  it("isn't signed like a login token, and a login token isn't a state", async () => {
    signIn('user-1')
    const hmac = (data: string) => createHmac('sha256', SECRET).update(data).digest('base64url')
    const [payload, signature] = (await start()).split('.')
    expect(signature).not.toBe(hmac(payload))
    expectRefused(await finish(`${payload}.${hmac(payload)}`))

    const header = Buffer.from('{"alg":"HS256"}').toString('base64url')
    expectRefused(await finish(`${header}.${payload}.${hmac(`${header}.${payload}`)}`))
  })
})
