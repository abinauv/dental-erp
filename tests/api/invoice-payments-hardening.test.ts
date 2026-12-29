import { describe, it, expect, vi, beforeEach } from 'vitest'
import prisma from '@/tests/__mocks__/prisma'

const mockAuth = vi.hoisted(() => ({
  requireAuthAndRole: vi.fn(),
}))
vi.mock('@/lib/api-helpers', () => mockAuth)
vi.mock('@/lib/prisma', () => ({ prisma, default: prisma }))

const { mockGeneratePaymentNo } = vi.hoisted(() => ({
  mockGeneratePaymentNo: vi.fn(),
}))
vi.mock('@/lib/billing-utils', () => ({
  generatePaymentNo: mockGeneratePaymentNo,
}))

function makeRequest(body: unknown) {
  return new Request('http://localhost/api/invoices/inv1/payments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

function invoice(overrides: Record<string, unknown> = {}) {
  return {
    id: 'inv1',
    hospitalId: 'h1',
    status: 'PENDING',
    totalAmount: 10000,
    paidAmount: 0,
    balanceAmount: 10000,
    ...overrides,
  }
}

describe('POST /api/invoices/[id]/payments hardening', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuth.requireAuthAndRole.mockResolvedValue({
      error: null,
      hospitalId: 'h1',
      session: { user: { role: 'ADMIN' } },
    })
    mockGeneratePaymentNo.mockResolvedValue('PAY001')
    vi.mocked(prisma.payment.create).mockResolvedValue({ id: 'pay1', paymentNo: 'PAY001' } as any)
    vi.mocked(prisma.invoice.update).mockResolvedValue({} as any)
  })

  it('handles numeric-string amounts without string concatenation', async () => {
    const { POST } = await import('@/app/api/invoices/[id]/payments/route')
    vi.mocked(prisma.invoice.findUnique)
      .mockResolvedValueOnce(invoice() as any)
      .mockResolvedValueOnce({ id: 'inv1', status: 'PARTIALLY_PAID' } as any)

    const res = await POST(makeRequest({ amount: '1000', paymentMethod: 'CASH' }) as any, {
      params: Promise.resolve({ id: 'inv1' }),
    })
    expect(res.status).toBe(201)
    expect(prisma.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ amount: 1000, paymentMethod: 'CASH' }),
      })
    )
    expect(prisma.invoice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          paidAmount: 1000,
          balanceAmount: 9000,
          status: 'PARTIALLY_PAID',
        }),
      })
    )
  })

  it.each([
    ['non-numeric string', 'abc'],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['negative', -100],
    ['zero', 0],
    ['boolean', true],
    ['object', { value: 100 }],
  ])('rejects invalid amount (%s)', async (_label, amount) => {
    const { POST } = await import('@/app/api/invoices/[id]/payments/route')
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue(invoice() as any)

    const res = await POST(makeRequest({ amount, paymentMethod: 'CASH' }) as any, {
      params: Promise.resolve({ id: 'inv1' }),
    })
    expect(res.status).toBe(400)
    expect(prisma.payment.create).not.toHaveBeenCalled()
  })

  it('rejects an unknown payment method and normalizes valid casing', async () => {
    const { POST } = await import('@/app/api/invoices/[id]/payments/route')
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue(invoice() as any)

    const bad = await POST(makeRequest({ amount: 100, paymentMethod: 'CRYPTO' }) as any, {
      params: Promise.resolve({ id: 'inv1' }),
    })
    expect(bad.status).toBe(400)
    expect(prisma.payment.create).not.toHaveBeenCalled()

    vi.mocked(prisma.invoice.findUnique)
      .mockResolvedValueOnce(invoice() as any)
      .mockResolvedValueOnce({ id: 'inv1' } as any)
    const ok = await POST(makeRequest({ amount: 100, paymentMethod: 'cash' }) as any, {
      params: Promise.resolve({ id: 'inv1' }),
    })
    expect(ok.status).toBe(201)
    expect(prisma.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ paymentMethod: 'CASH' }),
      })
    )
  })

  it('rejects invalid payment/cheque dates and misspelled optional fields', async () => {
    const { POST } = await import('@/app/api/invoices/[id]/payments/route')
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue(invoice() as any)

    const badDate = await POST(
      makeRequest({ amount: 100, paymentMethod: 'CASH', paymentDate: 'not-a-date' }) as any,
      { params: Promise.resolve({ id: 'inv1' }) }
    )
    expect(badDate.status).toBe(400)

    const badCheque = await POST(
      makeRequest({ amount: 100, paymentMethod: 'CHEQUE', chequeDate: 'not-a-date' }) as any,
      { params: Promise.resolve({ id: 'inv1' }) }
    )
    expect(badCheque.status).toBe(400)

    const badField = await POST(
      makeRequest({ amount: 100, paymentMethod: 'CASH', notes: 123 }) as any,
      { params: Promise.resolve({ id: 'inv1' }) }
    )
    expect(badField.status).toBe(400)
    expect(prisma.payment.create).not.toHaveBeenCalled()
  })

  it('returns 400 (not 500) for malformed JSON', async () => {
    const { POST } = await import('@/app/api/invoices/[id]/payments/route')
    const req = new Request('http://localhost/api/invoices/inv1/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid',
    })
    const res = await POST(req as any, { params: Promise.resolve({ id: 'inv1' }) })
    expect(res.status).toBe(400)
  })
})
