/**
 * What an invoice, its payments and its installments say after the routes that
 * change them. The rows live in a small in-memory database, so a test reads what
 * was written instead of which calls were made.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { Prisma } from '@/lib/generated/prisma/client'

vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn(async () => {
    const user = { id: 'u1', role: 'ADMIN' }
    return { error: null, hospitalId: 'h1', user, session: { user } }
  }),
}))
const gateway = vi.hoisted(() => ({
  createOrder: vi.fn(),
  verifyPayment: vi.fn(),
  verifyWebhook: vi.fn(() => true),
  getCheckoutConfig: vi.fn(() => ({ provider: 'razorpay' })),
}))
vi.mock('@/lib/payment-gateways', () => ({
  getGateway: vi.fn(async () => ({
    gateway,
    credentials: { provider: 'RAZORPAY', webhookSecret: 's' },
  })),
}))

const db = vi.hoisted(() => {
  const tables: Record<string, any[]> = {}
  const broken = { table: '' }
  const matches = (row: any, where: any = {}): boolean =>
    Object.entries(where).every(([key, want]: [string, any]) => {
      if (key === 'plan')
        return matches(
          tables.paymentPlan.find((p) => p.id === row.planId),
          want
        )
      const have = row[key]
      if (want && typeof want === 'object' && 'in' in want) return want.in.includes(have)
      if (want && typeof want === 'object' && 'startsWith' in want)
        return String(have).startsWith(want.startsWith)
      return have === want
    })
  const table = (name: string) => {
    const rows = () => (tables[name] ??= [])
    const first = async (args: any = {}) => {
      const found = rows().filter((row) => matches(row, args.where))
      const [by] = args.orderBy ? [args.orderBy].flat() : []
      if (by) {
        const [key, way] = Object.entries(by)[0] as [string, string]
        found.sort((a, b) => (a[key] > b[key] ? 1 : -1) * (way === 'desc' ? -1 : 1))
      }
      const row = found[0]
      if (!row) return null
      return name === 'paymentLink'
        ? { ...row, invoice: { ...tables.invoice.find((i) => i.id === row.invoiceId) } }
        : { ...row }
    }
    return {
      findFirst: first,
      findUnique: first,
      findUniqueOrThrow: first,
      findMany: async (args: any) => rows().filter((row) => matches(row, args?.where)),
      count: async (args: any) => rows().filter((row) => matches(row, args?.where)).length,
      create: async ({ data }: any) => {
        if (broken.table === name) throw new Error('database is down')
        const row = { id: `${name}-${rows().length + 1}`, ...data }
        rows().push(row)
        return { ...row }
      },
      update: async ({ where, data }: any) => {
        const row = rows().find((r) => r.id === where.id)
        for (const [key, value] of Object.entries(data)) if (value !== undefined) row[key] = value
        return { ...row }
      },
      updateMany: async ({ where, data }: any) => {
        for (const row of rows()) if (matches(row, where)) Object.assign(row, data)
      },
      delete: async ({ where }: any) => {
        tables[name] = rows().filter((row) => row.id !== where.id)
      },
    }
  }
  const client: any = new Proxy(
    {},
    {
      get: (_, key: string) =>
        key === 'then'
          ? undefined
          : key === '$transaction'
            ? (work: any) => work(client)
            : key === '$queryRaw'
              ? async () => []
              : table(key),
    }
  )
  return { tables, client, broken }
})
vi.mock('@/lib/prisma', () => ({ default: db.client, prisma: db.client }))

import { POST as createInvoice } from '@/app/api/invoices/route'
import { DELETE as cancelInvoice, PUT as editInvoice } from '@/app/api/invoices/[id]/route'
import { POST as pay } from '@/app/api/invoices/[id]/payments/route'
import { DELETE as deletePayment, PUT as editPayment } from '@/app/api/payments/[id]/route'
import { POST as refund } from '@/app/api/payments/[id]/refund/route'
import { POST as payInstallment } from '@/app/api/payment-plans/[id]/pay/route'
import { POST as order } from '@/app/api/payments/create-order/route'
import { POST as publicOrder } from '@/app/api/payments/public-order/route'
import { POST as verify } from '@/app/api/payments/public-verify/route'
import { POST as webhook } from '@/app/api/webhooks/payment/[provider]/route'

const d = (n: number) => new Prisma.Decimal(n)
const send = async (handler: any, body: unknown, id = 'i1', params: object = { id }) => {
  const request = new NextRequest('http://localhost/api/x', {
    method: 'POST',
    body: JSON.stringify(body),
  })
  const response: Response = await handler(request, { params: Promise.resolve(params) })
  return { status: response.status, body: await response.json() }
}
const invoice = () => {
  const row = db.tables.invoice[0]
  return [row.status, Number(row.paidAmount), Number(row.balanceAmount)]
}

beforeEach(() => {
  db.broken.table = ''
  for (const key of Object.keys(db.tables)) delete db.tables[key]
  db.tables.invoice = [
    {
      id: 'i1',
      hospitalId: 'h1',
      invoiceNo: 'INV-1',
      status: 'PENDING',
      totalAmount: d(900),
      paidAmount: d(0),
      balanceAmount: d(900),
      patient: { firstName: 'A', lastName: 'B' },
      hospital: { name: 'Clinic', currency: 'INR' },
    },
  ]
})

describe('an invoice', () => {
  const item = { description: 'Filling', quantity: 1, unitPrice: 500 }
  const create = (o: object) => send(createInvoice, { patientId: 'pat1', items: [item], ...o })
  beforeEach(() => {
    db.tables.patient = [{ id: 'pat1', hospitalId: 'h1' }]
    db.tables.hospital = [{ id: 'h1', country: 'IN', currency: 'INR' }]
    Object.assign(db.tables.invoice[0], {
      payments: [],
      discountType: 'FIXED',
      discountValue: d(0),
      cgstRate: d(0),
      sgstRate: d(0),
    })
  })

  it.each(['DRAFT', 'PENDING'])('can start as %s, with everything open', async (status) => {
    expect((await create({ status, cgstRate: 0, sgstRate: 0 })).status).toBe(201)
    const row = db.tables.invoice.at(-1)
    expect([row.status, Number(row.balanceAmount), Number(row.paidAmount ?? 0)]).toEqual([
      status,
      500,
      0,
    ])
  })

  it.each([
    { status: 'PAID' },
    { status: 'PARTIALLY_PAID' },
    { status: 'REFUNDED' },
    { discountValue: -400 },
    { items: [{ ...item, unitPrice: -1 }] },
  ])('can’t be created with %j', async (wrong) => {
    expect((await create(wrong)).status).toBe(400)
    expect(db.tables.invoice).toHaveLength(1)
  })

  it.each(['PAID', 'PARTIALLY_PAID', 'REFUNDED'])('isn’t set to %s by hand', async (status) => {
    expect((await send(editInvoice, { status })).status).toBe(400)
    expect(invoice()).toEqual(['PENDING', 0, 900])
  })

  it('can be cancelled whatever discount it was saved with', async () => {
    db.tables.invoice[0].discountValue = d(-400)
    expect((await send(editInvoice, { items: [item] })).status).toBe(400)
    expect((await send(editInvoice, { status: 'CANCELLED' })).status).toBe(200)
    expect(invoice()[0]).toBe('CANCELLED')
  })
})

describe('recording a payment', () => {
  it('adds up, whether the amount comes as a number or as text', async () => {
    expect((await send(pay, { amount: 100, paymentMethod: 'CASH' })).status).toBe(201)
    expect((await send(pay, { amount: '10', paymentMethod: 'CASH' })).status).toBe(201)
    expect(invoice()).toEqual(['PARTIALLY_PAID', 110, 790])
    expect((await send(pay, { amount: 790, paymentMethod: 'CASH' })).status).toBe(201)
    expect(invoice()).toEqual(['PAID', 900, 0])
  })

  it.each([-1, 0, 'x', 10.005, 901])('refuses %j', async (amount) => {
    expect((await send(pay, { amount, paymentMethod: 'CASH' })).status).toBe(400)
    expect(invoice()).toEqual(['PENDING', 0, 900])
    expect(db.tables.payment ?? []).toEqual([])
  })
})

describe('online payments', () => {
  const ORDER = { token: 't1', orderId: 'order_1', paymentId: 'pay_1', signature: 's' }
  beforeEach(() => {
    gateway.createOrder.mockResolvedValue({ orderId: 'order_1', provider: 'razorpay' })
    gateway.verifyPayment.mockResolvedValue({
      verified: true,
      transactionId: 'pay_1',
      amount: 900,
      status: 'COMPLETED',
    })
    db.tables.paymentLink = [
      {
        id: 'l1',
        token: 't1',
        hospitalId: 'h1',
        invoiceId: 'i1',
        amount: d(900),
        expiresAt: new Date(Date.now() + 1e6),
        usedAt: null,
      },
    ]
  })
  const event = {
    event: 'payment.captured',
    payload: { payment: { entity: { order_id: 'order_1' } } },
  }

  it('count once, and stay refunded however often they are confirmed', async () => {
    expect((await send(publicOrder, { token: 't1' })).status).toBe(200)
    expect((await send(verify, ORDER)).status).toBe(200)
    expect(invoice()).toEqual(['PAID', 900, 0])

    const answer = await send(refund, { refundAmount: 900 }, 'payment-1')
    expect(answer.body).toMatchObject({ sentByGateway: false })
    expect(answer.body.message).toContain('at the payment gateway')
    expect(invoice()).toEqual(['REFUNDED', 0, 900])

    await send(verify, ORDER)
    await send(webhook, event, '', { provider: 'razorpay' })
    expect(invoice()).toEqual(['REFUNDED', 0, 900])
    expect(db.tables.payment.map((p) => p.status)).toEqual(['REFUNDED'])
    expect((await send(refund, { refundAmount: 900 }, 'payment-1')).status).toBe(400)
  })

  it('are not credited for an order that was not saved here', async () => {
    const answer = await send(verify, ORDER)
    expect(answer.status).toBe(409)
    expect(invoice()).toEqual(['PENDING', 0, 900])
    expect(db.tables.payment ?? []).toEqual([])
    expect(db.tables.paymentLink[0].usedAt).toBeNull()
  })

  it.each([
    ['from the clinic', () => send(order, { invoiceId: 'i1' })],
    ['behind a link', () => send(publicOrder, { token: 't1' })],
  ])('an order %s that can’t be saved is not handed out', async (_name, open) => {
    db.broken.table = 'payment'
    const answer = await open()
    expect(answer.status).toBe(503)
    expect(answer.body.checkout).toBeUndefined()
  })

  it.each([
    ['from the clinic', () => send(order, { invoiceId: 'i1' })],
    ['behind a link', () => send(publicOrder, { token: 't1' })],
  ])('%s are refused when the clinic bills in another currency', async (_name, open) => {
    db.tables.invoice[0].hospital.currency = 'EUR'
    const answer = await open()
    expect(answer.status).toBe(400)
    expect(answer.body.error).toContain('rupees')
    expect(gateway.createOrder).not.toHaveBeenCalled()
  })

  it('a webhook gets the same answer for any order until it is signed', async () => {
    await send(publicOrder, { token: 't1' })
    gateway.verifyWebhook.mockReturnValue(false)
    const ask = async (order_id: unknown) =>
      send(
        webhook,
        { event: 'payment.captured', payload: { payment: { entity: { order_id } } } },
        '',
        { provider: 'razorpay' }
      )
    const answers = [await ask('order_1'), await ask('order_2'), await ask({ startsWith: 'o' })]
    db.tables.payment[0].status = 'COMPLETED'
    answers.push(await ask('order_1'))
    expect(answers).toEqual(Array(4).fill({ status: 200, body: { status: 'ok' } }))
    gateway.verifyWebhook.mockReturnValue(true)
  })
})

describe('cancelling an invoice', () => {
  const payment = (id: string, status: string, o = {}) => ({
    id,
    hospitalId: 'h1',
    invoiceId: 'i1',
    status,
    amount: d(100),
    refundAmount: null,
    ...o,
  })

  it('keeps it, with every payment and every open checkout', async () => {
    db.tables.payment = [
      payment('p1', 'REFUNDED', { refundAmount: d(100) }),
      payment('p2', 'PENDING', { gatewayOrderId: 'o1' }),
    ]
    const before = structuredClone(db.tables.payment.map(({ id, status }) => [id, status]))
    const answer = await send(cancelInvoice, {})
    expect([answer.status, answer.body.invoice.status]).toEqual([200, 'CANCELLED'])
    expect(invoice()).toEqual(['CANCELLED', 0, 900])
    expect(db.tables.payment.map(({ id, status }) => [id, status])).toEqual(before)
  })

  it('still records money that arrives for a checkout opened before', async () => {
    db.tables.paymentLink = [
      { id: 'l1', hospitalId: 'h1', token: 't1', invoiceId: 'i1', amount: d(900), usedAt: null },
    ]
    db.tables.payment = [payment('p1', 'PENDING', { gatewayOrderId: 'order_1', amount: d(900) })]
    gateway.verifyPayment.mockResolvedValue({ verified: true, amount: 900, status: 'COMPLETED' })
    await send(cancelInvoice, {})
    const order = { token: 't1', orderId: 'order_1', paymentId: 'pay_1', signature: 's' }
    expect((await send(verify, order)).status).toBe(200)
    expect(db.tables.payment[0].status).toBe('COMPLETED')
    expect(invoice()).toEqual(['CANCELLED', 900, 0])
  })

  it.each([
    ['from the list', () => send(cancelInvoice, {})],
    ['by changing its status', () => send(editInvoice, { status: 'CANCELLED' })],
  ])('ends its payment plan: %s', async (_name, cancel) => {
    Object.assign(db.tables.invoice[0], { payments: [], cgstRate: d(0), sgstRate: d(0) })
    db.tables.hospital = [{ id: 'h1', country: 'IN' }]
    db.tables.paymentPlan = [
      { id: 'plan1', invoiceId: 'i1', status: 'ACTIVE', nextDueDate: 1 },
      { id: 'plan2', invoiceId: 'i2', status: 'ACTIVE', nextDueDate: 1 },
    ]
    db.tables.paymentPlanSchedule = [
      { id: 's1', planId: 'plan1', status: 'PAID' },
      { id: 's2', planId: 'plan1', status: 'PENDING' },
      { id: 's3', planId: 'plan2', status: 'PENDING' },
    ]
    expect((await cancel()).status).toBe(200)
    expect(db.tables.paymentPlan.map((p) => p.status)).toEqual(['CANCELLED', 'ACTIVE'])
    expect(db.tables.paymentPlanSchedule.map((s) => s.status)).toEqual([
      'PAID',
      'WAIVED',
      'PENDING',
    ])
  })

  it('is not found for an invoice of another clinic', async () => {
    db.tables.invoice[0].hospitalId = 'h2'
    expect((await send(cancelInvoice, {})).status).toBe(404)
    expect(invoice()[0]).toBe('PENDING')
  })
})

describe('a payment that is waiting', () => {
  beforeEach(() => {
    db.tables.payment = [
      { id: 'p1', hospitalId: 'h1', invoiceId: 'i1', status: 'PENDING', amount: d(300) },
    ]
  })

  it('is completed by hand once', async () => {
    expect((await send(editPayment, { status: 'COMPLETED' }, 'p1')).status).toBe(200)
    expect(invoice()).toEqual(['PARTIALLY_PAID', 300, 600])
    expect((await send(editPayment, { status: 'FAILED' }, 'p1')).status).toBe(400)
    expect(invoice()).toEqual(['PARTIALLY_PAID', 300, 600])
  })

  it.each([
    ['PENDING', 200],
    ['COMPLETED', 400],
    ['REFUNDED', 400],
  ])('deleting one that is %s: %i', async (status, expected) => {
    db.tables.payment[0].status = status
    expect((await send(deletePayment, {}, 'p1')).status).toBe(expected)
  })
})

describe('installments', () => {
  const schedule = (n: number) => {
    const row = db.tables.paymentPlanSchedule[n]
    return [row.status, Number(row.paidAmount ?? 0)]
  }
  const installment = (n: number, amount?: unknown) =>
    send(payInstallment, { scheduleId: `s${n}`, ...(amount !== undefined && { amount }) }, 'plan1')
  beforeEach(() => {
    db.tables.paymentPlan = [
      { id: 'plan1', hospitalId: 'h1', invoiceId: 'i1', status: 'ACTIVE', interestRate: d(0) },
    ]
    db.tables.paymentPlanSchedule = [1, 2, 3].map((n) => ({
      id: `s${n}`,
      planId: 'plan1',
      installmentNo: n,
      status: 'PENDING',
      amount: d(300),
      paidAmount: null,
      dueDate: n,
    }))
  })

  it('are paid one after the other, and the plan is done', async () => {
    for (const n of [1, 2, 3]) expect((await installment(n)).status).toBe(200)
    expect(invoice()).toEqual(['PAID', 900, 0])
    expect(db.tables.paymentPlan[0]).toMatchObject({ status: 'COMPLETED', nextDueDate: null })
  })

  it('can be paid in parts, and are paid when nothing is left', async () => {
    const first = await installment(1, 0.5)
    expect([first.status, first.body.remainingInstallments]).toEqual([200, 3])
    expect(schedule(0)).toEqual(['PENDING', 0.5])
    expect((await installment(1, 300)).status).toBe(400)
    expect((await installment(1)).status).toBe(200)
    expect(schedule(0)).toEqual(['PAID', 300])
    expect(invoice()).toEqual(['PARTIALLY_PAID', 300, 600])
    expect(db.tables.paymentPlan[0].nextDueDate).toBe(2)
  })

  it.each([-200, 0, 301, 'x'])('refuse %j', async (amount) => {
    expect((await installment(1, amount)).status).toBe(400)
    expect(schedule(0)).toEqual(['PENDING', 0])
    expect(invoice()).toEqual(['PENDING', 0, 900])
  })

  it('are refused when the invoice was paid another way, unless there is interest', async () => {
    Object.assign(db.tables.invoice[0], { status: 'PAID', paidAmount: d(900), balanceAmount: d(0) })
    expect((await installment(1)).status).toBe(400)
    db.tables.paymentPlan[0].interestRate = d(10)
    expect((await installment(1)).status).toBe(200)
    expect(invoice()).toEqual(['PAID', 1200, 0])
  })

  it('are refused on a cancelled invoice', async () => {
    db.tables.invoice[0].status = 'CANCELLED'
    expect((await installment(1)).status).toBe(400)
  })
})
