// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

// ── Mocks ────────────────────────────────────────────────────────────────────

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))

vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn(),
}))

// ── Imports (after mocks) ────────────────────────────────────────────────────

import { GET as analyticsGET } from '@/app/api/reports/analytics/route'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { prisma } from '@/lib/prisma'

// ── Auth helpers ─────────────────────────────────────────────────────────────

function mockAuth(overrides: Record<string, unknown> = {}) {
  const defaults = {
    error: null,
    user: { id: 'u1', name: 'Admin', role: 'ADMIN' },
    hospitalId: 'h1',
  }
  vi.mocked(requireAuthAndRole).mockResolvedValue({ ...defaults, ...overrides } as any)
}

function mockAuthError() {
  vi.mocked(requireAuthAndRole).mockResolvedValue({
    error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
  } as any)
}

function makeReq(path: string): NextRequest {
  return new NextRequest(`http://localhost${path}`)
}

// ═════════════════════════════════════════════════════════════════════════════
// 1. Auth & Dispatch
// ═════════════════════════════════════════════════════════════════════════════

describe('GET /api/reports/analytics — auth & dispatch', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns 401 when unauthenticated', async () => {
    mockAuthError()
    const res = await analyticsGET(makeReq('/api/reports/analytics'))
    expect(res.status).toBe(401)
  })

  it('returns 400 for invalid analytics type', async () => {
    mockAuth()
    const res = await analyticsGET(makeReq('/api/reports/analytics?type=invalid'))
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toContain('Invalid analytics type')
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// 2. Patient Analytics
// ═════════════════════════════════════════════════════════════════════════════

describe('GET /api/reports/analytics?type=patient', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns patient analytics data', async () => {
    mockAuth()
    vi.mocked(prisma.patient.findMany).mockResolvedValueOnce([
      {
        id: 'p1',
        gender: 'MALE',
        dateOfBirth: new Date('1990-01-01'),
        referredBy: 'Google',
        createdAt: new Date(),
      },
      {
        id: 'p2',
        gender: 'FEMALE',
        dateOfBirth: new Date('1985-06-15'),
        referredBy: null,
        createdAt: new Date(),
      },
      {
        id: 'p3',
        gender: 'MALE',
        dateOfBirth: null,
        referredBy: 'Referral',
        createdAt: new Date(),
      },
    ] as any) // patients in range
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ patients: 4n, returning: '2' }])

    const res = await analyticsGET(makeReq('/api/reports/analytics?type=patient&preset=this_month'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.newPatients).toBe(3)
    expect(body).toMatchObject({ totalPatients: 4, returningPatients: 2, retentionRate: 50 })
    expect(body.demographics).toBeDefined()
    expect(body.demographics.male).toBe(2)
    expect(body.demographics.female).toBe(1)
    expect(body.ageGroups).toBeDefined()
    expect(body.acquisitionSources).toBeDefined()
    expect(body.retentionRate).toBeDefined()
  })

  it('handles empty patient data', async () => {
    mockAuth()
    vi.mocked(prisma.patient.findMany).mockResolvedValue([])
    // SUM() over no rows is null.
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ patients: 0n, returning: null }])

    const res = await analyticsGET(makeReq('/api/reports/analytics?type=patient'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.newPatients).toBe(0)
    expect(body.returningPatients).toBe(0)
    expect(body.retentionRate).toBe(0)
    expect(body.demographics).toEqual({ male: 0, female: 0, other: 0 })
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// 3. Clinical Analytics
// ═════════════════════════════════════════════════════════════════════════════

describe('GET /api/reports/analytics?type=clinical', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns clinical analytics data', async () => {
    mockAuth()
    vi.mocked(prisma.treatment.groupBy).mockResolvedValue([
      { procedureId: 'proc2', status: 'COMPLETED', _count: 1 },
      { procedureId: 'proc1', status: 'COMPLETED', _count: 1 },
      { procedureId: 'proc1', status: 'IN_PROGRESS', _count: 1 },
    ] as any)
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ minutes: '42.4' }])
    vi.mocked(prisma.procedure.findMany).mockResolvedValue([
      { id: 'proc2', name: 'Filling', code: 'FL001', category: 'RESTORATIVE' },
      { id: 'proc1', name: 'Root Canal', code: 'RC001', category: 'ENDODONTIC' },
    ] as any)

    const res = await analyticsGET(makeReq('/api/reports/analytics?type=clinical'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.totalTreatments).toBe(3)
    expect(body.completedTreatments).toBe(2)
    expect(body.inProgressTreatments).toBe(1)
    expect(body.completionRate).toBeCloseTo(66.67, 0)
    expect(body.avgTreatmentDuration).toBe(42)
    expect(body.commonProcedures).toEqual([
      {
        procedureId: 'proc1',
        name: 'Root Canal',
        code: 'RC001',
        count: 2,
        completed: 1,
        successRate: 50,
      },
      {
        procedureId: 'proc2',
        name: 'Filling',
        code: 'FL001',
        count: 1,
        completed: 1,
        successRate: 100,
      },
    ])
    expect(body.proceduresByCategory).toHaveLength(2)
  })

  it('handles no treatments', async () => {
    mockAuth()
    vi.mocked(prisma.treatment.groupBy).mockResolvedValue([] as any)
    vi.mocked(prisma.procedure.findMany).mockResolvedValue([])
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ minutes: null }])

    const res = await analyticsGET(makeReq('/api/reports/analytics?type=clinical'))
    const body = await res.json()

    expect(body.totalTreatments).toBe(0)
    expect(body.completionRate).toBe(0)
    expect(body.avgTreatmentDuration).toBe(0)
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// 4. Financial Analytics
// ═════════════════════════════════════════════════════════════════════════════

describe('GET /api/reports/analytics?type=financial', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns financial analytics data', async () => {
    mockAuth()
    // Each record's month is how many month starts after the first it lies on.
    vi.mocked(prisma.$queryRaw)
      .mockReset()
      .mockResolvedValueOnce([
        { month: '0', total: '10000', paid: '8000', balance: '2000', count: 1n },
        { month: '2', total: '5000', paid: '5000', balance: '0', count: 1n },
      ])
      .mockResolvedValueOnce([{ month: '1', total: '3000' }])
    vi.mocked(prisma.payment.groupBy).mockResolvedValue([
      { paymentMethod: 'CASH', _sum: { amount: '8000' } },
      { paymentMethod: 'UPI', _sum: { amount: '5000' } },
    ] as any)

    const res = await analyticsGET(
      makeReq('/api/reports/analytics?type=financial&dateFrom=2026-01-10&dateTo=2026-04-20')
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.totalRevenue).toBe(15000)
    expect(body.totalExpenses).toBe(3000)
    expect(body.profitMargin).toBeCloseTo(80, 0)
    expect(body.avgBillValue).toBe(7500)
    expect(body.outstandingAmount).toBe(2000)
    expect(body.paymentMethodBreakdown).toBeDefined()
    expect(body.paymentMethodBreakdown).toHaveLength(2)
    // A month with only expenses is listed; April, with neither, is not.
    const month = (date: string) =>
      new Date(date).toLocaleString('default', { month: 'short', year: '2-digit' })
    expect(body.revenueByMonth).toEqual([
      { month: month('2026-01-10'), revenue: 10000, expenses: 0, profit: 10000 },
      { month: month('2026-02-10'), revenue: 0, expenses: 3000, profit: -3000 },
      { month: month('2026-03-10'), revenue: 5000, expenses: 0, profit: 5000 },
    ])
  })

  it('handles zero revenue', async () => {
    mockAuth()
    vi.mocked(prisma.$queryRaw).mockReset().mockResolvedValue([])
    vi.mocked(prisma.payment.groupBy).mockResolvedValue([] as any)

    const res = await analyticsGET(makeReq('/api/reports/analytics?type=financial'))
    const body = await res.json()

    expect(body.totalRevenue).toBe(0)
    expect(body.profitMargin).toBe(0)
    expect(body.avgBillValue).toBe(0)
    expect(body.collectionEfficiency).toBe(0)
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// 5. Operational Analytics
// ═════════════════════════════════════════════════════════════════════════════

describe('GET /api/reports/analytics?type=operational', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns operational analytics data', async () => {
    mockAuth()
    vi.mocked(prisma.appointment.groupBy).mockResolvedValue([
      {
        doctorId: 'd1',
        status: 'COMPLETED',
        _count: { _all: 1, waitTime: 1 },
        _sum: { waitTime: 10 },
      },
      {
        doctorId: 'd1',
        status: 'CANCELLED',
        _count: { _all: 1, waitTime: 0 },
        _sum: { waitTime: null },
      },
      {
        doctorId: 'd1',
        status: 'NO_SHOW',
        _count: { _all: 1, waitTime: 0 },
        _sum: { waitTime: null },
      },
    ] as any)
    vi.mocked(prisma.staff.findMany).mockResolvedValue([
      { id: 'd1', firstName: 'Dr', lastName: 'Smith', user: { role: 'DOCTOR' } },
    ] as any)
    vi.mocked(prisma.treatment.groupBy).mockResolvedValue([
      { doctorId: 'd1', status: 'COMPLETED', _count: 1, _sum: { cost: '5000' } },
      { doctorId: 'd2', status: 'COMPLETED', _count: 4, _sum: { cost: '900' } },
    ] as any)
    vi.mocked(prisma.stockTransaction.aggregate).mockResolvedValue({
      _sum: { quantity: 25 },
    } as any)
    vi.mocked(prisma.inventoryItem.aggregate).mockResolvedValue({
      _sum: { currentStock: 100 },
    } as any)
    vi.mocked(prisma.inventoryItem.count).mockResolvedValue(5)

    const res = await analyticsGET(makeReq('/api/reports/analytics?type=operational'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.totalAppointments).toBe(3)
    expect(body.completedAppointments).toBe(1)
    expect(body.cancelledAppointments).toBe(1)
    expect(body.noShowCount).toBe(1)
    expect(body.noShowRate).toBeCloseTo(33.33, 0)
    expect(body.avgWaitTime).toBe(10)
    // Only those who had appointments, as before.
    expect(body.staffProductivity).toEqual([
      {
        staffId: 'd1',
        name: 'Dr Smith',
        role: 'DOCTOR',
        appointmentsHandled: 3,
        treatmentsCompleted: 1,
        revenue: 5000,
      },
    ])
    expect(body.inventoryTurnover).toBe(0.25)
    expect(body.lowStockItems).toBe(5)
  })

  it('handles no appointments', async () => {
    mockAuth()
    vi.mocked(prisma.appointment.groupBy).mockResolvedValue([] as any)
    vi.mocked(prisma.treatment.groupBy).mockResolvedValue([] as any)
    vi.mocked(prisma.staff.findMany).mockResolvedValue([])
    vi.mocked(prisma.stockTransaction.aggregate).mockResolvedValue({
      _sum: { quantity: null },
    } as any)
    vi.mocked(prisma.inventoryItem.aggregate).mockResolvedValue({
      _sum: { currentStock: 0 },
    } as any)
    vi.mocked(prisma.inventoryItem.count).mockResolvedValue(0)

    const res = await analyticsGET(makeReq('/api/reports/analytics?type=operational'))
    const body = await res.json()

    expect(body.totalAppointments).toBe(0)
    expect(body.noShowRate).toBe(0)
    expect(body.avgWaitTime).toBe(0)
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// 6. Date Range Presets
// ═════════════════════════════════════════════════════════════════════════════

describe('GET /api/reports/analytics — date presets', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.$queryRaw).mockReset().mockResolvedValue([])
  })

  it('uses custom date range when provided', async () => {
    mockAuth()
    vi.mocked(prisma.patient.findMany).mockResolvedValue([])

    await analyticsGET(
      makeReq('/api/reports/analytics?type=patient&dateFrom=2026-01-01&dateTo=2026-01-31')
    )

    expect(prisma.patient.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          createdAt: {
            gte: new Date('2026-01-01'),
            lte: new Date('2026-01-31'),
          },
        }),
      })
    )
  })

  it('defaults to this_month preset', async () => {
    mockAuth()
    vi.mocked(prisma.patient.findMany).mockResolvedValue([])

    await analyticsGET(makeReq('/api/reports/analytics?type=patient'))

    // Verify dates are in current month range
    const call = vi.mocked(prisma.patient.findMany).mock.calls[0][0]
    const dateFilter = call.where.createdAt
    expect(dateFilter.gte).toBeDefined()
    expect(dateFilter.lte).toBeDefined()
    expect(dateFilter.gte.getMonth()).toBe(new Date().getMonth())
  })
})
