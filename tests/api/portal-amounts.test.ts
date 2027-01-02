import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/patient-auth', () => ({
  requirePatientAuth: vi.fn(async () => ({ error: null, patient: { id: 'p1', hospitalId: 'h1' } })),
}))
const db = vi.hoisted(() => ({
  appointment: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0) },
  treatment: { findMany: vi.fn(async () => []) },
  invoice: { findMany: vi.fn(), count: vi.fn(async () => 1), aggregate: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ default: db, prisma: db }))

import { GET as portalHome } from '@/app/api/patient-portal/dashboard/route'
import { GET as portalBills } from '@/app/api/patient-portal/bills/route'

const request = () => new NextRequest('http://localhost/api/x')

describe('the portal', () => {
  it('home adds up everything that is due, also what is overdue', async () => {
    db.invoice.findMany.mockResolvedValue([{ id: 'i1', balanceAmount: 100 }])
    db.invoice.aggregate.mockResolvedValue({ _sum: { balanceAmount: 5400 }, _count: 7 })
    const { stats } = await (await portalHome(request())).json()
    expect(stats).toMatchObject({ totalOutstanding: 5400, outstandingCount: 7 })
    for (const call of [db.invoice.findMany, db.invoice.aggregate]) {
      expect(call.mock.calls[0][0].where).toEqual({
        patientId: 'p1',
        hospitalId: 'h1',
        status: { in: ['PENDING', 'PARTIALLY_PAID', 'OVERDUE'] },
      })
    }
  })

  it('bills list the payments that arrived or were refunded', async () => {
    db.invoice.findMany.mockReset().mockResolvedValue([])
    await portalBills(request())
    const { payments } = db.invoice.findMany.mock.calls[0][0].include
    expect(payments.where).toEqual({ status: { in: ['COMPLETED', 'REFUNDED'] } })
    expect(payments.select).toMatchObject({ status: true, refundAmount: true })
  })
})
