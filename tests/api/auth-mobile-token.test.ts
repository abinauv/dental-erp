// POST /api/auth/mobile-token: the mobile app's sign-in. It is outside Better
// Auth, so it has limits of its own, and it must not tell apart an unknown
// address and a wrong password.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import '../helpers/jose'
import { decodeJwt } from 'jose'
import { NextRequest } from 'next/server'
import { prisma } from '../__mocks__/prisma'

const h = vi.hoisted(() => ({ compare: vi.fn(), checkRateLimit: vi.fn() }))

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: vi.fn() } } }))
vi.mock('@/lib/password-hash', () => ({ verifyPassword: h.compare }))
vi.mock('@/lib/audit-log', () => ({ recordSignIn: vi.fn() }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: h.checkRateLimit,
  getClientIp: () => '192.0.2.1',
}))

import { POST } from '@/app/api/auth/mobile-token/route'

const account = {
  id: 'u1',
  email: 'doctor@clinic.test',
  name: 'Dr. D',
  password: '$2b$10$savedhash',
  role: 'DOCTOR',
  hospitalId: 'h1',
  isHospitalAdmin: false,
  isActive: true,
  mustChangePassword: false,
  hospital: { id: 'h1', name: 'Clinic', isActive: true },
  staff: { id: 's1' },
}

const signIn = (email = 'doctor@clinic.test', password = 'Right-pass-1') =>
  POST(
    new NextRequest('http://localhost/api/auth/mobile-token', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    })
  )

describe('POST /api/auth/mobile-token', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 1, retryAfterMs: 0 })
    h.compare.mockResolvedValue(true)
    prisma.user.findUnique.mockResolvedValue(account)
  })

  it('issues a token that says it is for the mobile app', async () => {
    const res = await signIn()
    expect(res.status).toBe(200)
    const claims = decodeJwt((await res.json()).token)
    expect(claims.aud).toBe('mobile')
    expect(claims.sub).toBe('u1')
  })

  it('counts attempts per address and account, per address, and per account', async () => {
    await signIn()
    expect(h.checkRateLimit.mock.calls.map(([key]) => key)).toEqual([
      'mobile-token:192.0.2.1:doctor@clinic.test',
      'mobile-token-ip:192.0.2.1',
      'mobile-token-account:doctor@clinic.test',
    ])
  })

  it('counts one account however its address is written', async () => {
    await signIn('Doctor@Clinic.TEST')
    expect(h.checkRateLimit.mock.calls.map(([key]) => key)).toEqual([
      'mobile-token:192.0.2.1:doctor@clinic.test',
      'mobile-token-ip:192.0.2.1',
      'mobile-token-account:doctor@clinic.test',
    ])
    expect(prisma.user.findUnique.mock.calls[0][0].where).toEqual({ email: 'doctor@clinic.test' })
  })

  it.each([0, 1, 2])('answers 429 when limit %i is used up, before any lookup', async (nth) => {
    for (let i = 0; i < 3; i++) {
      h.checkRateLimit.mockResolvedValueOnce({
        allowed: i !== nth,
        remaining: 0,
        retryAfterMs: 90_000,
      })
    }
    const res = await signIn()
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('90')
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
    expect(h.compare).not.toHaveBeenCalled()
  })

  it('compares a password when there is no such account too, and answers the same', async () => {
    h.compare.mockResolvedValue(false)
    const wrongPassword = await signIn()
    prisma.user.findUnique.mockResolvedValue(null)
    const unknown = await signIn('nobody@clinic.test')

    expect(unknown.status).toBe(401)
    expect(wrongPassword.status).toBe(401)
    expect(await unknown.json()).toEqual(await wrongPassword.json())
    expect(h.compare).toHaveBeenCalledTimes(2)
    // Every refusal takes the same steps: one lookup, one comparison.
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(2)
    expect(prisma.user.findUnique.mock.calls.map(([query]) => Object.keys(query.select))).toEqual([
      ['id', 'password', 'isActive'],
      ['id', 'password', 'isActive'],
    ])
    // A real bcrypt hash at the cost the app hashes with, or it answers early.
    expect(h.compare.mock.calls[1][1]).toMatch(/^\$2b\$10\$[./A-Za-z0-9]{53}$/)
  })

  it('never signs in without an account, even if the comparison matched', async () => {
    prisma.user.findUnique.mockResolvedValue(null)
    expect((await signIn()).status).toBe(401)
    prisma.user.findUnique.mockResolvedValue({ ...account, isActive: false })
    expect((await signIn()).status).toBe(401)
  })

  it('says the clinic is inactive only after the right password', async () => {
    prisma.user.findUnique.mockResolvedValue({
      ...account,
      hospital: { ...account.hospital, isActive: false },
    })
    h.compare.mockResolvedValue(false)
    const wrong = await signIn()
    expect(wrong.status).toBe(401)
    expect((await wrong.json()).error).toBe('Invalid credentials')

    h.compare.mockResolvedValue(true)
    const right = await signIn()
    expect((await right.json()).error).toContain('inactive')
  })
})
