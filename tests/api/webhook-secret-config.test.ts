// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { createHash, createHmac } from 'crypto'

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))

vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn(),
}))

const { mockEncrypt, mockDecrypt } = vi.hoisted(() => ({
  mockEncrypt: vi.fn((val: string) => `enc_${val}`),
  mockDecrypt: vi.fn((val: string) => val.replace(/^enc_/, '')),
}))

vi.mock('@/lib/encryption', () => ({
  encrypt: mockEncrypt,
  decrypt: mockDecrypt,
}))

import { GET as gatewayGET, PUT as gatewayPUT } from '@/app/api/settings/billing/gateway/route'
import { getGateway } from '@/lib/payment-gateways'
import { RazorpayGateway } from '@/lib/payment-gateways/razorpay'
import { PhonePeGateway } from '@/lib/payment-gateways/phonepe'
import { PaytmGateway } from '@/lib/payment-gateways/paytm'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { prisma } from '@/lib/prisma'

function mockAuth() {
  vi.mocked(requireAuthAndRole).mockResolvedValue({
    error: null,
    hospitalId: 'h1',
    session: { user: { id: 'u1', role: 'ADMIN', hospitalId: 'h1' } },
  } as any)
}

function makeReq(body: unknown) {
  return new NextRequest('http://localhost/api/settings/billing/gateway', {
    method: 'PUT',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('payment gateway webhook secret configuration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuth()
  })

  it('encrypts a newly configured webhook secret', async () => {
    vi.mocked(prisma.paymentGatewayConfig.findUnique).mockResolvedValue(null)
    vi.mocked(prisma.paymentGatewayConfig.upsert).mockResolvedValue({
      provider: 'RAZORPAY',
      isEnabled: true,
      isLiveMode: false,
    } as any)

    const res = await gatewayPUT(
      makeReq({
        provider: 'RAZORPAY',
        isEnabled: true,
        razorpayKeyId: 'rzp_1',
        razorpayKeySecret: 'api_secret',
        webhookSecret: 'whsec_new',
      })
    )

    expect(res.status).toBe(200)
    expect(mockEncrypt).toHaveBeenCalledWith('whsec_new')
    const upsertCall = vi.mocked(prisma.paymentGatewayConfig.upsert).mock.calls[0][0] as any
    expect(upsertCall.update.webhookSecret).toBe('enc_whsec_new')
  })

  it('preserves the stored webhook secret when a masked value is sent', async () => {
    vi.mocked(prisma.paymentGatewayConfig.findUnique).mockResolvedValue({
      provider: 'RAZORPAY',
      razorpayKeySecret: 'enc_old_key',
      webhookSecret: 'enc_old_whsec',
    } as any)
    vi.mocked(prisma.paymentGatewayConfig.upsert).mockResolvedValue({
      provider: 'RAZORPAY',
      isEnabled: true,
      isLiveMode: false,
    } as any)

    await gatewayPUT(
      makeReq({
        provider: 'RAZORPAY',
        isEnabled: true,
        razorpayKeyId: 'rzp_1',
        razorpayKeySecret: '****_key',
        webhookSecret: '****hsec',
      })
    )

    const upsertCall = vi.mocked(prisma.paymentGatewayConfig.upsert).mock.calls[0][0] as any
    expect(upsertCall.update.webhookSecret).toBe('enc_old_whsec')
  })

  it('clears the stored webhook secret when switching providers without a new secret', async () => {
    vi.mocked(prisma.paymentGatewayConfig.findUnique).mockResolvedValue({
      provider: 'RAZORPAY',
      razorpayKeySecret: 'enc_old_key',
      webhookSecret: 'enc_old_whsec',
    } as any)
    vi.mocked(prisma.paymentGatewayConfig.upsert).mockResolvedValue({
      provider: 'PHONEPE',
      isEnabled: true,
      isLiveMode: false,
    } as any)

    await gatewayPUT(
      makeReq({
        provider: 'PHONEPE',
        isEnabled: true,
        phonepeMerchantId: 'M1',
        phonepeSaltKey: 'salt',
      })
    )

    const upsertCall = vi.mocked(prisma.paymentGatewayConfig.upsert).mock.calls[0][0] as any
    expect(upsertCall.update.webhookSecret).toBeNull()
  })

  it('masks the stored webhook secret in GET responses', async () => {
    vi.mocked(prisma.paymentGatewayConfig.findUnique).mockResolvedValue({
      provider: 'RAZORPAY',
      isEnabled: true,
      isLiveMode: false,
      razorpayKeyId: 'rzp_1',
      razorpayKeySecret: null,
      phonepeMerchantId: null,
      phonepeSaltKey: null,
      phonepeSaltIndex: null,
      paytmMid: null,
      paytmMerchantKey: null,
      paytmWebsite: null,
      webhookSecret: 'enc_whsec_secret',
    } as any)

    const res = await gatewayGET()
    const body = await res.json()

    expect(body.config.webhookSecret).toMatch(/^\*\*\*\*/)
    expect(body.config.webhookSecret).not.toContain('whsec_secret')
  })

  it('decrypts the webhook secret when constructing gateway credentials', async () => {
    vi.mocked(prisma.paymentGatewayConfig.findUnique).mockResolvedValue({
      provider: 'RAZORPAY',
      isEnabled: true,
      isLiveMode: false,
      razorpayKeyId: 'rzp_1',
      razorpayKeySecret: 'enc_api_secret',
      webhookSecret: 'enc_whsec_123',
    } as any)

    const result = await getGateway('h1')

    expect(result?.credentials.razorpayKeySecret).toBe('api_secret')
    expect(result?.credentials.webhookSecret).toBe('whsec_123')
  })

  it('lets Razorpay webhook verification fall back to the API key secret', () => {
    const gw = new RazorpayGateway({
      provider: 'RAZORPAY',
      isLiveMode: false,
      razorpayKeyId: 'rzp_1',
      razorpayKeySecret: 'api_secret',
    })
    const body = '{"event":"payment.captured"}'
    const sig = createHmac('sha256', 'api_secret').update(body).digest('hex')

    expect(gw.verifyWebhook(body, sig, '')).toBe(true)
    expect(gw.verifyWebhook(body, 'wrong', '')).toBe(false)
  })

  it('verifies PhonePe webhook with the merchant salt key or a dedicated webhook secret', () => {
    const gw = new PhonePeGateway({
      provider: 'PHONEPE',
      isLiveMode: false,
      phonepeMerchantId: 'M1',
      phonepeSaltKey: 'salt_key',
      phonepeSaltIndex: '1',
    })
    const body = JSON.stringify({ response: Buffer.from('{}').toString('base64') })
    const response = JSON.parse(body).response

    const sign = (key: string) =>
      createHash('sha256')
        .update(`${response}/pg/v1/status${key}`)
        .digest('hex') + '###1'

    expect(gw.verifyWebhook(body, sign('salt_key'), '')).toBe(true)
    expect(gw.verifyWebhook(body, sign('dedicated'), 'dedicated')).toBe(true)
    expect(gw.verifyWebhook(body, sign('salt_key'), 'dedicated')).toBe(false)
    expect(gw.verifyWebhook('{}', 'sig', '')).toBe(false)
  })

  it('verifies Paytm webhook with the merchant key or a dedicated webhook secret', () => {
    const gw = new PaytmGateway({
      provider: 'PAYTM',
      isLiveMode: false,
      paytmMid: 'MID1',
      paytmMerchantKey: 'merchant_key',
      paytmWebsite: 'DEFAULT',
    })
    const params = { ORDERID: 'order_1', STATUS: 'TXN_SUCCESS' }
    const sign = (key: string) =>
      createHmac('sha256', key)
        .update(
          Object.keys(params)
            .sort()
            .map((k) => `${k}=${(params as Record<string, string>)[k]}`)
            .join('|')
        )
        .digest('hex')
    const bodyFor = (sig: string) => JSON.stringify({ head: { signature: sig }, body: params })

    expect(gw.verifyWebhook(bodyFor(sign('merchant_key')), '', '')).toBe(true)
    expect(gw.verifyWebhook(bodyFor(sign('dedicated')), '', 'dedicated')).toBe(true)
    expect(gw.verifyWebhook(bodyFor(sign('merchant_key')), '', 'dedicated')).toBe(false)
    expect(gw.verifyWebhook('{}', 'sig', '')).toBe(false)
  })
})
