// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// ── Mocks ────────────────────────────────────────────────────────────────────

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))

const { mockGetGateway } = vi.hoisted(() => ({
  mockGetGateway: vi.fn(),
}))
vi.mock('@/lib/payment-gateways', () => ({
  getGateway: mockGetGateway,
}))

// ── Imports ──────────────────────────────────────────────────────────────────

import { createHmac } from 'crypto'
import { POST as webhookPOST } from '@/app/api/webhooks/payment/[provider]/route'
import { prisma } from '@/lib/prisma'
import { asRow } from '@/tests/helpers/money'
import { RazorpayGateway } from '@/lib/payment-gateways/razorpay'
import { PhonePeGateway } from '@/lib/payment-gateways/phonepe'

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeReq(provider: string, body: any, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/webhooks/payment/${provider}`, {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
  })
}

function makeParams(provider: string) {
  return { params: Promise.resolve({ provider }) }
}

/** An order the clinic saved, its invoice, and a gateway that accepts the signature. */
function savedOrder(provider: string, payment: Record<string, unknown>, verified = true) {
  const row = asRow({
    id: 'pay1',
    paymentNo: 'PAY00001',
    hospitalId: 'h1',
    invoiceId: 'inv1',
    amount: 5000,
    ...payment,
  })
  vi.mocked(prisma.payment.findFirst).mockResolvedValue(row)
  vi.mocked(prisma.payment.findUniqueOrThrow).mockResolvedValue(row)
  vi.mocked(prisma.invoice.findFirst).mockResolvedValue(
    asRow({
      id: 'inv1',
      hospitalId: 'h1',
      status: 'PENDING',
      paidAmount: 0,
      totalAmount: 5000,
      balanceAmount: 5000,
    })
  )
  const verifyWebhook = vi.fn().mockReturnValue(verified)
  mockGetGateway.mockResolvedValue({
    gateway: { verifyWebhook },
    credentials: { provider: provider.toUpperCase(), webhookSecret: 'whsec_123' },
  })
  return verifyWebhook
}

// ═════════════════════════════════════════════════════════════════════════════
// POST /api/webhooks/payment/[provider]
// ═════════════════════════════════════════════════════════════════════════════

describe('POST /api/webhooks/payment/[provider]', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns 400 for unknown provider', async () => {
    const res = await webhookPOST(makeReq('stripe', { some: 'data' }), makeParams('stripe') as any)
    const body = await res.json()
    expect(res.status).toBe(400)
    expect(body.error).toContain('Unknown provider')
  })

  it('returns 400 for invalid JSON body', async () => {
    const req = new NextRequest('http://localhost/api/webhooks/payment/razorpay', {
      method: 'POST',
      body: 'not-json{{{',
      headers: { 'Content-Type': 'text/plain' },
    })
    const res = await webhookPOST(req, makeParams('razorpay') as any)
    expect(res.status).toBe(400)
  })

  it('handles razorpay webhook — extracts order_id', async () => {
    savedOrder('razorpay', { status: 'COMPLETED', gatewayOrderId: 'order_123' })

    const res = await webhookPOST(
      makeReq(
        'razorpay',
        {
          event: 'payment.captured',
          payload: {
            payment: {
              entity: { order_id: 'order_123', status: 'captured' },
            },
          },
        },
        { 'x-razorpay-signature': 'sig123' }
      ),
      makeParams('razorpay') as any
    )
    const body = await res.json()

    expect(body.status).toBe('already_processed')
    expect(prisma.payment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { gatewayOrderId: 'order_123' } })
    )
  })

  it.each(['COMPLETED', 'REFUNDED'])('changes nothing about a %s payment', async (status) => {
    savedOrder('razorpay', { status, gatewayOrderId: 'order_again' })
    const payload = {
      event: 'payment.captured',
      payload: { payment: { entity: { order_id: 'order_again', status: 'captured' } } },
    }
    await webhookPOST(
      makeReq('razorpay', payload, { 'x-razorpay-signature': 'sig' }),
      makeParams('razorpay') as any
    )
    expect(prisma.payment.update).not.toHaveBeenCalled()
    expect(prisma.invoice.update).not.toHaveBeenCalled()
  })

  it('settles the pending payment AND the invoice on a verified webhook', async () => {
    // The reserved pending payment — carries the hospital, invoice and amount.
    const verifyWebhook = savedOrder('razorpay', { status: 'PENDING', gatewayOrderId: 'order_456' })
    vi.mocked(prisma.payment.update).mockResolvedValue({} as any)
    vi.mocked(prisma.invoice.update).mockResolvedValue({} as any)

    const res = await webhookPOST(
      makeReq(
        'razorpay',
        {
          event: 'payment.captured',
          payload: {
            payment: {
              entity: { order_id: 'order_456', status: 'captured' },
            },
          },
        },
        { 'x-razorpay-signature': 'sig456' }
      ),
      makeParams('razorpay') as any
    )
    const body = await res.json()

    expect(body.status).toBe('ok')
    expect(verifyWebhook).toHaveBeenCalled()
    // Payment marked COMPLETED...
    expect(prisma.payment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'pay1' },
        data: expect.objectContaining({ status: 'COMPLETED' }),
      })
    )
    // ...and, crucially, the invoice is settled (the old code skipped this).
    expect(prisma.invoice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'inv1' },
        data: expect.objectContaining({ status: 'PAID' }),
      })
    )
  })

  it('rejects a webhook whose signature does not verify', async () => {
    const verifyWebhook = savedOrder(
      'razorpay',
      { status: 'PENDING', gatewayOrderId: 'order_bad' },
      false
    )

    const res = await webhookPOST(
      makeReq(
        'razorpay',
        {
          event: 'payment.captured',
          payload: { payment: { entity: { order_id: 'order_bad' } } },
        },
        { 'x-razorpay-signature': 'forged' }
      ),
      makeParams('razorpay') as any
    )

    expect(verifyWebhook).toHaveReturnedWith(false)
    expect(await res.json()).toEqual({ status: 'ok' })
    expect(prisma.payment.update).not.toHaveBeenCalled()
    expect(prisma.invoice.update).not.toHaveBeenCalled()
  })

  it('answers an unsigned webhook the same way, whatever it knows about the order', async () => {
    const send = async () => {
      const body = { payload: { payment: { entity: { order_id: 'order_x' } } } }
      const res = await webhookPOST(makeReq('razorpay', body), makeParams('razorpay') as any)
      return [res.status, await res.json()]
    }
    const answers = []
    for (const status of ['PENDING', 'COMPLETED', 'REFUNDED']) {
      savedOrder('razorpay', { status }, false)
      answers.push(await send())
    }
    vi.mocked(prisma.payment.findFirst).mockResolvedValue(null)
    answers.push(await send())
    expect(answers).toEqual(Array(4).fill([200, { status: 'ok' }]))
  })

  it.each([
    [
      'razorpay',
      {
        event: 'payment.failed',
        payload: { payment: { entity: { order_id: 'order_fail', status: 'failed' } } },
      },
    ],
    [
      'phonepe',
      {
        response: Buffer.from(
          JSON.stringify({
            success: false,
            code: 'PAYMENT_ERROR',
            data: { merchantTransactionId: 'order_fail' },
          })
        ).toString('base64'),
      },
    ],
    ['paytm', { body: { ORDERID: 'order_fail', STATUS: 'TXN_FAILURE' } }],
  ])('does not settle the invoice on a signed %s failure webhook', async (provider, payload) => {
    vi.mocked(prisma.payment.findFirst).mockResolvedValue({
      id: 'pay7',
      hospitalId: 'h1',
      status: 'PENDING',
      invoiceId: 'inv7',
      amount: 2500,
      gatewayOrderId: 'order_fail',
    } as any)
    mockGetGateway.mockResolvedValue({
      gateway: { verifyWebhook: vi.fn().mockReturnValue(true) },
      credentials: { provider: provider.toUpperCase(), webhookSecret: 'whsec_123' },
    })

    const res = await webhookPOST(
      makeReq(provider, payload, { 'x-razorpay-signature': 'sig', 'x-verify': 'sig' }),
      makeParams(provider) as any
    )
    const body = await res.json()

    expect(body.status).toBe('ignored')
    expect(prisma.payment.update).not.toHaveBeenCalled()
    expect(prisma.invoice.update).not.toHaveBeenCalled()
  })

  it('handles phonepe webhook — decodes base64 response', async () => {
    const phonepeData = JSON.stringify({
      success: true,
      code: 'PAYMENT_SUCCESS',
      data: { merchantTransactionId: 'order_789' },
    })
    const base64 = Buffer.from(phonepeData).toString('base64')
    savedOrder('phonepe', { status: 'COMPLETED' })

    const res = await webhookPOST(
      makeReq('phonepe', { response: base64 }, { 'x-verify': 'verify123' }),
      makeParams('phonepe') as any
    )
    const body = await res.json()

    expect(body.status).toBe('already_processed')
    expect(prisma.payment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { gatewayOrderId: 'order_789' } })
    )
  })

  it('handles paytm webhook — extracts ORDERID', async () => {
    savedOrder('paytm', { status: 'COMPLETED' })

    const res = await webhookPOST(
      makeReq('paytm', {
        body: { ORDERID: 'order_paytm_001', STATUS: 'TXN_SUCCESS' },
      }),
      makeParams('paytm') as any
    )
    const body = await res.json()

    expect(body.status).toBe('already_processed')
    expect(prisma.payment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { gatewayOrderId: 'order_paytm_001' } })
    )
  })

  it('acknowledges webhook when order_id cannot be extracted', async () => {
    const res = await webhookPOST(
      makeReq('razorpay', { payload: {} }),
      makeParams('razorpay') as any
    )
    const body = await res.json()

    // Should acknowledge but not process
    expect(body.status).toBe('ok')
  })

  it('handles errors gracefully and returns 200', async () => {
    vi.mocked(prisma.payment.findFirst).mockRejectedValue(new Error('DB down'))

    const res = await webhookPOST(
      makeReq('razorpay', {
        payload: { payment: { entity: { order_id: 'order_err' } } },
      }),
      makeParams('razorpay') as any
    )
    const body = await res.json()

    // Always return 200 to avoid gateway retries
    expect(res.status).toBe(200)
    expect(body.status).toBe('error_logged')
  })
})

// Against the real gateway classes: whoever has an order id (every payer sees
// theirs at checkout) must not be able to mark the order as paid.
describe('forged payment webhooks', () => {
  const order = 'order_forged'
  const captured = JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity: { order_id: order, status: 'captured' } } },
  })
  const sign = (body: string, key: string) => createHmac('sha256', key).update(body).digest('hex')

  function razorpay(webhookSecret?: string) {
    const credentials = {
      provider: 'RAZORPAY' as const,
      isLiveMode: false,
      razorpayKeyId: 'rzp_test_1',
      razorpayKeySecret: 'key-secret',
      webhookSecret,
    }
    mockGetGateway.mockResolvedValue({ gateway: new RazorpayGateway(credentials), credentials })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    savedOrder('razorpay', { status: 'PENDING', gatewayOrderId: order })
    vi.mocked(prisma.payment.update).mockResolvedValue({} as any)
  })

  async function send(provider: string, body: string, headers: Record<string, string>) {
    const res = await webhookPOST(makeReq(provider, body, headers), makeParams(provider) as any)
    return (await res.json()).status
  }

  it.each([undefined, ''])('rejects one signed with an empty key (secret %j)', async (secret) => {
    razorpay(secret)
    await send('razorpay', captured, { 'x-razorpay-signature': sign(captured, '') })
    expect(prisma.payment.update).not.toHaveBeenCalled()
    expect(prisma.invoice.update).not.toHaveBeenCalled()
  })

  it('accepts a genuine one once the secret is saved, and no other key', async () => {
    razorpay('the-clinics-webhook-secret')
    for (const key of ['', 'key-secret']) {
      await send('razorpay', captured, { 'x-razorpay-signature': sign(captured, key) })
    }
    expect(prisma.invoice.update).not.toHaveBeenCalled()

    const genuine = sign(captured, 'the-clinics-webhook-secret')
    expect(await send('razorpay', captured, { 'x-razorpay-signature': genuine })).toBe('ok')
    expect(prisma.invoice.update).toHaveBeenCalled()
  })

  it("rejects a payload read as one gateway's and signed as another's", async () => {
    const credentials = {
      provider: 'PHONEPE' as const,
      isLiveMode: false,
      phonepeMerchantId: 'M1',
      phonepeSaltKey: 'salt',
      phonepeSaltIndex: '1',
    }
    const gateway = new PhonePeGateway(credentials)
    mockGetGateway.mockResolvedValue({ gateway, credentials })
    // A genuine PhonePe answer about some other order, with a Razorpay-style
    // claim about this one added beside the signed part.
    const response = Buffer.from('{"success":false}').toString('base64')
    const { createHash } = await import('crypto')
    const checksum =
      createHash('sha256').update(`${response}/pg/v1/statussalt`).digest('hex') + '###1'
    const body = JSON.stringify({ ...JSON.parse(captured), response })
    expect(gateway.verifyWebhook(body, checksum, '')).toBe(true)

    await send('razorpay', body, { 'x-verify': checksum })
    expect(prisma.invoice.update).not.toHaveBeenCalled()
  })
})
