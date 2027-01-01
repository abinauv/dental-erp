// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))
vi.mock('@/lib/api-helpers', () => ({ requireAuthAndRole: vi.fn() }))
vi.mock('@/lib/services/security-updates', () => ({ findSecurityUpdate: vi.fn() }))

import { GET } from '@/app/api/notices/route'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { findSecurityUpdate } from '@/lib/services/security-updates'
import { prisma } from '@/lib/prisma'

const gateway = (config) =>
  vi.mocked(prisma.paymentGatewayConfig.findUnique).mockResolvedValue(config)
const types = async () => (await (await GET()).json()).notices.map((n) => n.type)

describe('GET /api/notices', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuthAndRole).mockResolvedValue({ error: null, hospitalId: 'h1' })
    vi.mocked(findSecurityUpdate).mockResolvedValue(null)
    gateway(null)
  })

  it('is for admins only', async () => {
    vi.mocked(requireAuthAndRole).mockResolvedValue({
      error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
    })
    expect((await GET()).status).toBe(403)
    expect(requireAuthAndRole).toHaveBeenCalledWith(['ADMIN'])
    expect(findSecurityUpdate).not.toHaveBeenCalled()
  })

  it('has nothing to say about a healthy installation', async () => {
    expect(await types()).toEqual([])
  })

  it.each([
    ['Razorpay on, no secret', { provider: 'RAZORPAY', isEnabled: true, webhookSecret: null }, 1],
    ['Razorpay on, secret saved', { provider: 'RAZORPAY', isEnabled: true, webhookSecret: 'x' }, 0],
    ['Razorpay off', { provider: 'RAZORPAY', isEnabled: false, webhookSecret: null }, 0],
    ['PhonePe', { provider: 'PHONEPE', isEnabled: true, webhookSecret: null }, 0],
  ])('%s', async (_name, config, count) => {
    gateway(config)
    expect(await types()).toEqual(Array(count).fill('razorpay-webhook-secret'))
  })

  it('never sends the secret, and puts the security update first', async () => {
    gateway({ provider: 'RAZORPAY', isEnabled: true, webhookSecret: null })
    vi.mocked(findSecurityUpdate).mockResolvedValue({
      current: '1.0.0',
      fixedIn: '1.0.1',
      problems: [],
    })
    expect(await types()).toEqual(['security-update', 'razorpay-webhook-secret'])
    gateway({ provider: 'RAZORPAY', isEnabled: true, webhookSecret: 'the-secret' })
    expect(await (await GET()).text()).not.toContain('the-secret')
  })
})
