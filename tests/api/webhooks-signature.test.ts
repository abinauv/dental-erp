// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))

const { mockGetGateway } = vi.hoisted(() => ({ mockGetGateway: vi.fn() }))
vi.mock('@/lib/payment-gateways', () => ({ getGateway: mockGetGateway }))

import { POST as webhookPOST } from '@/app/api/webhooks/payment/[provider]/route'
import { prisma } from '@/lib/prisma'

function makeReq(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost/api/webhooks/payment/razorpay', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

const params = { params: Promise.resolve({ provider: 'razorpay' }) }

const successPayload = {
  event: 'payment.captured',
  payload: { payment: { entity: { order_id: 'order_1' } } },
}

describe('payment webhook signature enforcement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(prisma.payment.findFirst as any).mockResolvedValue({
      id: 'pay1',
      hospitalId: 'h1',
      status: 'PENDING',
      invoiceId: 'inv1',
      amount: 1000,
      gatewayOrderId: 'order_1',
    })
  })

  it('rejects a webhook with no signature header before any DB lookup', async () => {
    const res = await webhookPOST(makeReq(successPayload), params as any)

    expect(res.status).toBe(401)
    expect((await res.json()).status).toBe('invalid_signature')
    expect(prisma.payment.findFirst).not.toHaveBeenCalled()
    expect(mockGetGateway).not.toHaveBeenCalled()
  })

  it('does not short-circuit already-completed payments before verifying the signature', async () => {
    ;(prisma.payment.findFirst as any).mockResolvedValue({
      id: 'pay1',
      hospitalId: 'h1',
      status: 'COMPLETED',
      invoiceId: 'inv1',
      amount: 1000,
      gatewayOrderId: 'order_1',
    })
    mockGetGateway.mockResolvedValue({
      gateway: { verifyWebhook: vi.fn().mockReturnValue(false) },
      credentials: { provider: 'RAZORPAY', webhookSecret: 'whsec_123' },
    })

    const res = await webhookPOST(
      makeReq(successPayload, { 'x-razorpay-signature': 'forged' }),
      params as any
    )

    expect(res.status).toBe(401)
    expect((await res.json()).status).toBe('invalid_signature')
    expect(prisma.payment.update).not.toHaveBeenCalled()
    expect(prisma.invoice.update).not.toHaveBeenCalled()
  })

  it('returns a non-2xx when no signing secret is configured', async () => {
    const verifyWebhook = vi.fn()
    mockGetGateway.mockResolvedValue({
      gateway: { verifyWebhook },
      credentials: { provider: 'RAZORPAY' },
    })

    const res = await webhookPOST(
      makeReq(successPayload, { 'x-razorpay-signature': 'sig' }),
      params as any
    )

    expect(res.status).toBe(503)
    expect((await res.json()).status).toBe('webhook_not_configured')
    expect(verifyWebhook).not.toHaveBeenCalled()
    expect(prisma.payment.update).not.toHaveBeenCalled()
    expect(prisma.invoice.update).not.toHaveBeenCalled()
  })

  it('rejects a webhook addressed to a provider other than the configured gateway', async () => {
    mockGetGateway.mockResolvedValue({
      gateway: { verifyWebhook: vi.fn().mockReturnValue(true) },
      credentials: { provider: 'PHONEPE', webhookSecret: 'whsec_123' },
    })

    const res = await webhookPOST(
      makeReq(successPayload, { 'x-razorpay-signature': 'sig' }),
      params as any
    )

    expect(res.status).toBe(401)
    expect(prisma.payment.update).not.toHaveBeenCalled()
  })

  it('returns 401 for an unknown order without revealing whether it exists', async () => {
    ;(prisma.payment.findFirst as any).mockResolvedValue(null)

    const res = await webhookPOST(
      makeReq(successPayload, { 'x-razorpay-signature': 'sig' }),
      params as any
    )

    expect(res.status).toBe(401)
    expect((await res.json()).status).toBe('invalid_signature')
    expect(mockGetGateway).not.toHaveBeenCalled()
  })

  it('verifies the signature with the configured secret before settling', async () => {
    const verifyWebhook = vi.fn().mockReturnValue(true)
    mockGetGateway.mockResolvedValue({
      gateway: { verifyWebhook },
      credentials: { provider: 'RAZORPAY', webhookSecret: 'whsec_123' },
    })
    ;(prisma.invoice.findFirst as any).mockResolvedValue({
      id: 'inv1',
      paidAmount: 0,
      totalAmount: 1000,
      balanceAmount: 1000,
    })
    ;(prisma.payment.update as any).mockResolvedValue({ id: 'pay1', paymentNo: 'PAY1', amount: 1000 })
    ;(prisma.invoice.update as any).mockResolvedValue({})

    const rawBody = JSON.stringify(successPayload)
    const req = new NextRequest('http://localhost/api/webhooks/payment/razorpay', {
      method: 'POST',
      body: rawBody,
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': 'sig',
      },
    })
    const res = await webhookPOST(req, params as any)

    expect(res.status).toBe(200)
    expect(verifyWebhook).toHaveBeenCalledWith(rawBody, 'sig', 'whsec_123')
    expect(prisma.payment.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'COMPLETED' }) })
    )
    expect(prisma.invoice.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'PAID' }) })
    )
  })
})
