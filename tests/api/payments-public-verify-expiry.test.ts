import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))

const { mockGetGateway } = vi.hoisted(() => ({
  mockGetGateway: vi.fn(),
}))

vi.mock('@/lib/payment-gateways', () => ({
  getGateway: mockGetGateway,
}))

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 1, retryAfterMs: 0 }),
  getClientIp: vi.fn(() => 'test-ip'),
}))

import { POST as publicVerifyPOST } from '@/app/api/payments/public-verify/route'
import { prisma } from '@/lib/prisma'

function makeReq(body: unknown) {
  return new NextRequest('http://localhost/api/payments/public-verify', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  })
}

const baseLink = {
  id: 'pl1',
  hospitalId: 'h1',
  amount: 5000,
  expiresAt: new Date(Date.now() + 60_000),
  usedAt: null,
  invoice: { id: 'inv1', paidAmount: 0, totalAmount: 5000, balanceAmount: 5000 },
}

describe('POST /api/payments/public-verify link state', () => {
  beforeEach(() => vi.clearAllMocks())

  it('rejects an expired link before calling the gateway', async () => {
    vi.mocked(prisma.paymentLink.findUnique).mockResolvedValue({
      ...baseLink,
      expiresAt: new Date(Date.now() - 60_000),
    } as any)

    const res = await publicVerifyPOST(
      makeReq({ token: 'expired', orderId: 'o1', paymentId: 'p1', signature: 'sig' })
    )

    expect(res.status).toBe(400)
    expect(mockGetGateway).not.toHaveBeenCalled()
    expect(prisma.paymentLink.update).not.toHaveBeenCalled()
  })

  it('rejects an already-used link before calling the gateway', async () => {
    vi.mocked(prisma.paymentLink.findUnique).mockResolvedValue({
      ...baseLink,
      usedAt: new Date(),
    } as any)

    const res = await publicVerifyPOST(
      makeReq({ token: 'used', orderId: 'o1', paymentId: 'p1', signature: 'sig' })
    )

    expect(res.status).toBe(400)
    expect(mockGetGateway).not.toHaveBeenCalled()
    expect(prisma.paymentLink.update).not.toHaveBeenCalled()
  })

  it('settles once for a valid unexpired link and marks it used', async () => {
    vi.mocked(prisma.paymentLink.findUnique).mockResolvedValue(baseLink as any)
    mockGetGateway.mockResolvedValue({
      gateway: {
        verifyPayment: vi.fn().mockResolvedValue({
          verified: true,
          transactionId: 'txn_1',
          amount: 5000,
          status: 'CAPTURED',
        }),
      },
      credentials: { provider: 'RAZORPAY' },
    })
    vi.mocked(prisma.payment.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.invoice.findFirst).mockResolvedValue({
      id: 'inv1',
      paidAmount: 0,
      totalAmount: 5000,
      balanceAmount: 5000,
    } as any)
    vi.mocked(prisma.payment.create).mockResolvedValue({
      id: 'pay1',
      paymentNo: 'PAY00001',
      amount: 5000,
    } as any)
    vi.mocked(prisma.invoice.update).mockResolvedValue({} as any)
    vi.mocked(prisma.paymentLink.update).mockResolvedValue({} as any)

    const res = await publicVerifyPOST(
      makeReq({ token: 'valid', orderId: 'o1', paymentId: 'p1', signature: 'sig' })
    )

    expect(res.status).toBe(200)
    expect(prisma.paymentLink.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'pl1' },
        data: expect.objectContaining({ usedAt: expect.any(Date) }),
      })
    )
  })
})
