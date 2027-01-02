/**
 * Desk, installments, online payments, the assistant and imports number their
 * payments in one series, and nobody gets to a checkout for an order that isn't
 * saved.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { Prisma } from '@/lib/generated/prisma/client'

vi.mock('@/lib/api-helpers', () => {
  const user = { id: 'u1', role: 'ADMIN' }
  const signedIn = async () => ({ error: null, hospitalId: 'h1', user, session: { user } })
  return { requireAuthAndRole: signedIn, getAuthenticatedHospital: signedIn }
})
const gateway = vi.hoisted(() => ({
  createOrder: vi.fn(),
  getCheckoutConfig: () => ({ provider: 'razorpay', key: 'k' }),
}))
vi.mock('@/lib/payment-gateways', () => ({
  getGateway: async () => ({ gateway, credentials: { provider: 'RAZORPAY' } }),
}))
vi.mock('@/lib/storage', async (original) => ({
  ...(await original<object>()),
  getStorage: () => ({
    get: async () => ({
      body: Buffer.from(
        'Invoice,Amount,Method,No\nINV-1,10,CASH,\nINV-1,20,CASH,OLD-7\nINV-1,30,CASH,\n'
      ),
    }),
  }),
}))

// The clinic's payments, oldest first. A number can be used once, as in the database.
const db = vi.hoisted(() => {
  const payments: any[] = []
  const state = { down: false, meanwhile: null as null | (() => Promise<unknown>) }
  const invoice: any = {}
  const starts = (row: any, where: any) =>
    (!where.paymentNo || row.paymentNo.startsWith(where.paymentNo.startsWith)) &&
    (!where.gatewayOrderId || row.gatewayOrderId === where.gatewayOrderId)
  const payment = {
    findFirst: async ({ where, orderBy }: any) => {
      const found = payments.filter((row) => starts(row, where))
      if (orderBy?.paymentNo) found.sort((a, b) => (a.paymentNo < b.paymentNo ? -1 : 1))
      return found.at(-1) ?? null
    },
    findMany: async ({ where }: any) => payments.filter((row) => starts(row, where)),
    create: async ({ data }: any) => {
      // Two at once: both have looked up the last number before either writes
      await Promise.resolve()
      if (state.down) throw new Error('database is down')
      if (payments.some((row) => row.paymentNo === data.paymentNo)) {
        throw Object.assign(new Error('taken'), { code: 'P2002' })
      }
      payments.push(data)
      return { id: `p${payments.length}`, ...data }
    },
    // All of them or none
    createMany: async ({ data }: any) => {
      const meanwhile = state.meanwhile
      state.meanwhile = null
      await meanwhile?.()
      const numbers = new Set(payments.map((row) => row.paymentNo))
      for (const { paymentNo } of data) {
        if (numbers.has(paymentNo)) throw Object.assign(new Error('taken'), { code: 'P2002' })
        numbers.add(paymentNo)
      }
      payments.push(...data)
      return { count: data.length }
    },
    update: async ({ data }: any) => ({ id: 'p', ...data }),
  }
  const client: any = new Proxy(
    { payment },
    {
      get: (target: any, name: string) => {
        if (name === 'then') return undefined
        if (name in target) return target[name]
        if (name === '$transaction') return (work: any) => work(client)
        if (name === '$queryRaw') return async () => []
        const row = async () =>
          name === 'invoice'
            ? { ...invoice }
            : name === 'paymentLink'
              ? {
                  id: 'l1',
                  hospitalId: 'h1',
                  token: 't',
                  invoice,
                  expiresAt: new Date(Date.now() + 1e6),
                }
              : name === 'paymentPlan'
                ? { id: 'plan1', invoiceId: 'i1', invoice, interestRate: new Prisma.Decimal(0) }
                : name === 'paymentPlanSchedule'
                  ? {
                      id: 's1',
                      installmentNo: 1,
                      status: 'PENDING',
                      amount: new Prisma.Decimal(100),
                      paidAmount: null,
                    }
                  : name === 'dataImportJob'
                    ? {
                        id: 'job1',
                        hospitalId: 'h1',
                        entityType: 'payments',
                        fileType: 'csv',
                        filePath: 'h1/imports/x.csv',
                      }
                    : {}
        return {
          findFirst: row,
          findUnique: row,
          findUniqueOrThrow: row,
          update: row,
          create: row,
          count: async () => 0,
          findMany: async () => (name === 'invoice' ? [{ id: 'i1', invoiceNo: 'INV-1' }] : []),
        }
      },
    }
  )
  return { payments, state, invoice, client }
})
vi.mock('@/lib/prisma', () => ({ default: db.client, prisma: db.client }))

import { POST as desk } from '@/app/api/invoices/[id]/payments/route'
import { POST as installment } from '@/app/api/payment-plans/[id]/pay/route'
import { POST as checkout } from '@/app/api/payments/create-order/route'
import { POST as linkCheckout } from '@/app/api/payments/public-order/route'
import { POST as importFile } from '@/app/api/data-import/commit/route'
import { execRecordPayment } from '@/lib/ai/command-executors'

const now = new Date()
const month = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`
const series = `PAY-${month}-`
const post = async (handler: any, body: unknown, id = 'i1') =>
  handler(
    new NextRequest('http://localhost/api/x', { method: 'POST', body: JSON.stringify(body) }),
    {
      params: Promise.resolve({ id }),
    }
  ) as Promise<Response>

let orders = 0
const ways: Record<string, () => Promise<unknown>> = {
  desk: () => post(desk, { amount: 10, paymentMethod: 'CASH' }),
  installment: () => post(installment, { scheduleId: 's1' }, 'plan1'),
  checkout: () => post(checkout, { invoiceId: 'i1' }),
  link: () => post(linkCheckout, { token: 't' }),
  assistant: () => execRecordPayment({ invoiceNo: 'INV-1', amount: '10' }, 'h1'),
}
const mapping = { Invoice: 'invoiceRef', Amount: 'amount', Method: 'paymentMethod' }
const importing = async (columns: object = mapping) =>
  (await post(importFile, { jobId: 'job1', mapping: columns, skipErrorRows: true })).json()
const added = (from: number) => db.payments.slice(from).map((p) => p.paymentNo.replace(series, ''))

beforeEach(() => {
  db.payments.length = 0
  Object.assign(db.state, { down: false, meanwhile: null })
  const all = new Prisma.Decimal(1000)
  Object.assign(db.invoice, {
    id: 'i1',
    hospitalId: 'h1',
    invoiceNo: 'INV-1',
    status: 'PENDING',
    totalAmount: all,
    paidAmount: new Prisma.Decimal(0),
    balanceAmount: all,
    patient: { firstName: 'A', lastName: 'B' },
    hospital: { name: 'Clinic', currency: 'INR' },
  })
  gateway.createOrder.mockImplementation(async () => ({
    orderId: `order_${++orders}`,
    provider: 'razorpay',
  }))
})

describe('payment numbers', () => {
  it('follow each other, whatever the way of paying', async () => {
    const order = [
      'desk',
      'checkout',
      'link',
      'checkout',
      'desk',
      'link',
      'installment',
      'assistant',
      'checkout',
    ]
    for (const way of order) await ways[way]()
    expect(added(0)).toEqual(order.map((_, i) => String(i + 1).padStart(4, '0')))
  })

  it('go on in a clinic that already has the mix of earlier versions', async () => {
    const earlier = [
      `${series}0001`,
      `PAY${month}0002`,
      `PAY${month}0003`,
      `${series}0002`,
      'PAY00013',
      'PAY-00005',
      `PAY${now.getFullYear()}00044`,
    ]
    for (const paymentNo of earlier) db.payments.push({ paymentNo })
    for (const way of Object.keys(ways)) await ways[way]()
    expect(db.payments.slice(0, earlier.length).map((p) => p.paymentNo)).toEqual(earlier)
    expect(added(earlier.length)).toEqual(['0003', '0004', '0005', '0006', '0007'])
  })

  it('are all different for payments at the same moment', async () => {
    await Promise.all([...Object.values(ways), ...Object.values(ways)].map((way) => way()))
    expect(added(0).sort()).toEqual(
      Array.from({ length: 10 }, (_, i) => String(i + 1).padStart(4, '0'))
    )
  })

  it('come from the file or the series when payments are imported', async () => {
    db.payments.push({ paymentNo: `${series}0004` })
    expect(await importing({ ...mapping, No: 'paymentNo' })).toMatchObject({ imported: 3 })
    expect(added(1)).toEqual(['0005', 'OLD-7', '0006'])
  })

  it('follow each other through an import, a payment in cash and one online', async () => {
    await ways.desk()
    await ways.checkout()
    await importing({ ...mapping, No: 'paymentNo' })
    await ways.desk()
    await ways.link()
    await importing()
    await ways.checkout()
    const own = added(0).filter((no) => no !== 'OLD-7')
    expect(own).toEqual(own.map((_, i) => String(i + 1).padStart(4, '0')))
    expect(db.payments).toHaveLength(11)
  })

  it('are given out again when the desk and a checkout take some in the middle of an import', async () => {
    db.state.meanwhile = async () => {
      await ways.desk()
      await ways.checkout()
    }
    expect(await importing()).toMatchObject({ imported: 3, skipped: 0, errors: [] })
    expect(added(0)).toEqual(['0001', '0002', '0003', '0004', '0005'])
    // Each row once, in the order of the file, after the two that were quicker
    expect(db.payments.slice(2).map((p) => p.amount)).toEqual([10, 20, 30])
  })

  it('are all different when an import runs beside everything else', async () => {
    const [first, second] = await Promise.all([
      importing(),
      importing(),
      ...Object.values(ways).map((way) => way()),
    ])
    expect([first, second]).toMatchObject([
      { imported: 3, skipped: 0 },
      { imported: 3, skipped: 0 },
    ])
    expect(added(0).sort()).toEqual(
      Array.from({ length: 11 }, (_, i) => String(i + 1).padStart(4, '0'))
    )
  })
})

describe('an order that can’t be saved', () => {
  it.each(['checkout', 'link'])('opens no checkout (%s)', async (way) => {
    db.state.down = true
    const response = (await ways[way]()) as Response
    expect(response.status).toBe(503)
    const body = await response.json()
    expect(Object.keys(body)).toEqual(['error'])
    expect(body.error).toBe(
      'The payment could not be started, and nothing was charged. Please try again.'
    )
  })
})
