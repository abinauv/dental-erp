/** What a patient sees of an invoice, in the portal and behind a payment link, and can pay. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/patient-auth', () => ({
  requirePatientAuth: vi.fn(async () => ({
    error: null,
    patient: { id: 'p1', hospitalId: 'clinic-1' },
  })),
}))
vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn(async () => ({
    error: null,
    hospitalId: 'clinic-1',
    user: { id: 'u1', role: 'RECEPTIONIST' },
  })),
}))
const gateway = vi.hoisted(() => ({ getGateway: vi.fn(async () => null) }))
vi.mock('@/lib/payment-gateways', () => gateway)
const db = vi.hoisted(() => ({
  invoice: { findMany: vi.fn(), count: vi.fn(), findFirst: vi.fn() },
  paymentLink: { findUnique: vi.fn(), create: vi.fn() },
  paymentGatewayConfig: { findUnique: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ default: db, prisma: db }))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT FOUND')
  },
}))

import { GET as bills } from '@/app/api/patient-portal/bills/route'
import { POST as createLink } from '@/app/api/payments/link/route'
import { POST as createOrder } from '@/app/api/payments/create-order/route'
import { POST as publicOrder } from '@/app/api/payments/public-order/route'
import PayPage from '@/app/pay/[token]/page'
import { SEEN_BY_PATIENT } from '@/lib/invoice-status'

const get = (query: string) => bills(new NextRequest(`http://localhost/api/x${query}`))
const post = (body: unknown) =>
  new NextRequest('http://localhost/api/x', { method: 'POST', body: JSON.stringify(body) })

const OPEN = ['PENDING', 'PARTIALLY_PAID', 'OVERDUE']
const CLOSED = ['DRAFT', 'CANCELLED', 'REFUNDED']

describe('bills in the portal', () => {
  beforeEach(() => {
    db.invoice.findMany.mockResolvedValue([])
    db.invoice.count.mockResolvedValue(0)
  })

  it.each(['', '?status=all', '?status=PENDING', '?status=DRAFT', '?status=nonsense'])(
    'hold what the clinic has issued, and count the same ("%s")',
    async (query) => {
      expect((await get(query)).status).toBe(200)
      const { where } = db.invoice.findMany.mock.calls[0][0]
      expect(where).toMatchObject({ patientId: 'p1', hospitalId: 'clinic-1', AND: SEEN_BY_PATIENT })
      expect(db.invoice.count.mock.calls[0][0].where).toEqual(where)
      expect(where.status).toBe({ '?status=PENDING': 'PENDING', '?status=DRAFT': 'DRAFT' }[query])
    }
  )

  it('leave drafts out, and a cancelled invoice without a payment', () => {
    const [issued, cancelled] = SEEN_BY_PATIENT.OR as any[]
    expect(issued.status.in).toEqual(['PENDING', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'REFUNDED'])
    expect(cancelled).toEqual({
      status: 'CANCELLED',
      payments: { some: { status: { in: ['COMPLETED', 'REFUNDED'] } } },
    })
  })

  it('show nothing due, and no way to pay, on a cancelled or refunded one', async () => {
    const row = { balanceAmount: 300, paymentLinks: [{ token: 't' }] }
    db.invoice.findMany.mockResolvedValue(
      ['PENDING', 'CANCELLED', 'REFUNDED'].map((status) => ({ ...row, status }))
    )
    const { invoices } = await (await get('')).json()
    expect(invoices).toEqual([
      { ...row, status: 'PENDING' },
      { balanceAmount: 0, paymentLinks: [], status: 'CANCELLED' },
      { balanceAmount: 0, paymentLinks: [], status: 'REFUNDED' },
    ])
  })

  it.each([
    ['?page=3&limit=20', 40, 20],
    ['?page=-1&limit=-5', 0, 10],
    ['?page=x&limit=999999', 0, 1000],
  ])('page through with %s', async (query, skip, take) => {
    expect((await get(query)).status).toBe(200)
    expect(db.invoice.findMany.mock.calls[0][0]).toMatchObject({ skip, take })
  })
})

describe('paying online', () => {
  const invoice = (status: string) => ({
    id: 'i1',
    invoiceNo: 'INV-1',
    status,
    totalAmount: 500,
    paidAmount: 0,
    balanceAmount: 500,
    patient: { firstName: 'Asha', lastName: 'K', phone: '1' },
    hospital: { name: 'Clinic' },
  })
  const link = (status: string) => ({
    hospitalId: 'clinic-1',
    amount: 500,
    usedAt: null,
    expiresAt: new Date(Date.now() + 3600_000),
    invoice: invoice(status),
    hospital: { name: 'Clinic', locale: 'en-IN', currency: 'INR' },
  })
  const answers = async (status: string) => {
    db.invoice.findFirst.mockResolvedValue(invoice(status))
    db.paymentLink.findUnique.mockResolvedValue(link(status))
    db.paymentGatewayConfig.findUnique.mockResolvedValue({ isEnabled: true })
    db.paymentLink.create.mockResolvedValue({ id: 'l1' })
    return Promise.all([
      createLink(post({ invoiceId: 'i1' })),
      createOrder(post({ invoiceId: 'i1' })),
      publicOrder(post({ token: 't' })),
    ])
  }
  const errors = async (replies: Response[]) =>
    Promise.all(replies.map(async (r) => (await r.json()).error))

  it.each(CLOSED)('is refused for an invoice that is %s', async (status) => {
    const replies = await answers(status)
    expect(replies.map((r) => r.status)).toEqual([400, 400, 400])
    expect(new Set(await errors(replies))).toEqual(
      new Set(['This invoice is not open for payment'])
    )
    expect(db.paymentLink.create).not.toHaveBeenCalled()
    expect(gateway.getGateway).not.toHaveBeenCalled()
  })

  it.each(OPEN)('goes on to the gateway for one that is %s', async (status) => {
    const replies = await answers(status)
    expect(replies[0].status).toBe(200)
    expect(gateway.getGateway).toHaveBeenCalledTimes(2)
  })

  const page = async (status: string) => {
    db.paymentLink.findUnique.mockResolvedValue(link(status))
    const provider = await PayPage({
      params: Promise.resolve({ token: 't' }),
      searchParams: Promise.resolve({}),
    })
    return (provider.props as any).children.props
  }

  it('the page behind a link: nothing for a draft, nothing due when closed', async () => {
    await expect(page('DRAFT')).rejects.toThrow('NOT FOUND')
    for (const status of ['CANCELLED', 'REFUNDED']) {
      expect(await page(status)).toMatchObject({ isExpired: true, amount: 0 })
    }
    for (const status of OPEN) {
      expect(await page(status)).toMatchObject({ isExpired: false, amount: 500 })
    }
  })
})
