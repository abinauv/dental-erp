import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@/lib/generated/prisma/client'

const db = vi.hoisted(() => {
  const calls: string[] = []
  const note =
    (name: string, answer: () => unknown = () => ({})) =>
    async (...args: unknown[]) => {
      calls.push(name)
      tx.args[name] = args[0]
      return answer()
    }
  const tx: any = {
    args: {} as Record<string, any>,
    row: null as any,
    $queryRaw: (...args: unknown[]) => note('lock')(args),
    invoice: {
      findFirst: (args: unknown) => note('read invoice', () => tx.row)(args),
      update: (args: unknown) => note('update invoice')(args),
    },
    payment: {
      findFirst: (args: unknown) => note('last number', () => null)(args),
      create: (args: unknown) => note('create payment', () => ({ id: 'p1' }))(args),
    },
  }
  return { tx, calls, $transaction: vi.fn(async (work: any) => work(tx)) }
})
vi.mock('@/lib/prisma', () => ({ default: db, prisma: db }))

import { changePaid, recordPayment, withInvoice } from '@/lib/invoice-payments'

const money = (n: number) => new Prisma.Decimal(n)
const invoice = (o: { paid: number; status?: string; total?: number }): any => ({
  id: 'i1',
  hospitalId: 'h1',
  status: o.status ?? 'PENDING',
  totalAmount: money(o.total ?? 1000),
  paidAmount: money(o.paid),
})

beforeEach(() => {
  db.calls.length = 0
  db.tx.row = invoice({ paid: 0 })
})

describe('withInvoice', () => {
  it('locks the clinic’s invoice before it reads anything', async () => {
    const seen = await withInvoice('h1', 'i1', async (_tx, row) => row.id)
    expect(seen).toBe('i1')
    expect(db.calls).toEqual(['lock', 'read invoice'])
    const [[sql, ...values]] = [db.tx.args.lock]
    expect(sql.join('?')).toMatch(/FOR UPDATE$/)
    expect(values).toEqual(['i1', 'h1'])
  })

  it('does nothing for an invoice the clinic does not have', async () => {
    db.tx.row = null
    const work = vi.fn()
    expect(await withInvoice('h1', 'i1', work)).toBeNull()
    expect(work).not.toHaveBeenCalled()
  })
})

describe('changePaid', () => {
  it.each([
    [{ paid: 0 }, 300, 300, 700, 'PARTIALLY_PAID'],
    [{ paid: 700 }, 300, 1000, 0, 'PAID'],
    [{ paid: 0, status: 'DRAFT' }, 300, 300, 700, 'PARTIALLY_PAID'],
    [{ paid: 0, status: 'OVERDUE' }, 1000, 1000, 0, 'PAID'],
    // More than was open: it was received, and nothing is open
    [{ paid: 300 }, 1000, 1300, 0, 'PAID'],
    // Refunds
    [{ paid: 1000, status: 'PAID' }, -400, 600, 400, 'PARTIALLY_PAID'],
    [{ paid: 400, status: 'PARTIALLY_PAID' }, -400, 0, 1000, 'REFUNDED'],
    [{ paid: 1300, status: 'PAID' }, -300, 1000, 0, 'PAID'],
    // Cancelled stays cancelled
    [{ paid: 400, status: 'CANCELLED' }, -100, 300, 700, 'CANCELLED'],
    [{ paid: 0, status: 'CANCELLED' }, 1000, 1000, 0, 'CANCELLED'],
  ])('%j and %i: paid %i, open %i, %s', async (row, change, paid, open, status) => {
    await changePaid(db.tx, invoice(row), money(change))
    const { data } = db.tx.args['update invoice']
    expect([data.paidAmount.toNumber(), data.balanceAmount.toNumber(), data.status]).toEqual([
      paid,
      open,
      status,
    ])
  })
})

describe('recordPayment', () => {
  it('writes the payment and the invoice', async () => {
    await recordPayment(db.tx, invoice({ paid: 0 }), { amount: money(250), paymentMethod: 'CASH' })
    expect(db.calls).toEqual(['last number', 'create payment', 'update invoice'])
    expect(db.tx.args['create payment'].data).toMatchObject({
      hospitalId: 'h1',
      invoiceId: 'i1',
      status: 'COMPLETED',
      paymentNo: expect.stringMatching(/^PAY-\d{6}-0001$/),
    })
  })
})
