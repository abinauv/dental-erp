import { describe, it, expect, vi, beforeEach } from 'vitest'
import prisma from '@/tests/__mocks__/prisma'
import { asRow } from '@/tests/helpers/money'

// Mock auth
const mockAuth = vi.hoisted(() => ({
  requireAuthAndRole: vi.fn(),
}))
vi.mock('@/lib/api-helpers', () => mockAuth)

// Mock prisma
vi.mock('@/lib/prisma', () => ({ prisma, default: prisma }))

const { mockNextPaymentNo } = vi.hoisted(() => ({
  mockNextPaymentNo: vi.fn(),
}))
vi.mock('@/lib/payment-number', () => ({
  nextPaymentNo: mockNextPaymentNo,
  retryTakenNumber: (write: () => Promise<unknown>) => write(),
}))

// Mock billing-utils
vi.mock('@/lib/billing-utils', () => ({
  getDateRangeFromPreset: vi.fn(() => ({
    startDate: new Date('2026-01-01'),
    endDate: new Date('2026-01-31'),
  })),
}))

function makeRequest(url: string, options: any = {}) {
  return new Request(url, {
    method: options.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
}

describe('GET/POST /api/invoices/[id]/payments', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuth.requireAuthAndRole.mockResolvedValue({
      error: null,
      hospitalId: 'h1',
      session: { user: { role: 'ADMIN' } },
    })
  })

  it('GET returns invoice payments', async () => {
    const { GET } = await import('@/app/api/invoices/[id]/payments/route')

    vi.mocked(prisma.invoice.findUnique).mockResolvedValue({
      id: 'inv1',
      invoiceNo: 'INV001',
      totalAmount: 10000,
      paidAmount: 5000,
      balanceAmount: 5000,
    } as any)
    vi.mocked(prisma.payment.findMany).mockResolvedValue([
      { id: 'pay1', amount: 5000, paymentMethod: 'CASH' },
    ] as any)

    const req = makeRequest('http://localhost/api/invoices/inv1/payments')
    const res = await GET(req, { params: Promise.resolve({ id: 'inv1' }) })
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.invoice.invoiceNo).toBe('INV001')
    expect(data.payments).toHaveLength(1)
  })

  it('GET returns 404 for missing invoice', async () => {
    const { GET } = await import('@/app/api/invoices/[id]/payments/route')

    vi.mocked(prisma.invoice.findUnique).mockResolvedValue(null)

    const req = makeRequest('http://localhost/api/invoices/x/payments')
    const res = await GET(req, { params: Promise.resolve({ id: 'x' }) })

    expect(res.status).toBe(404)
  })

  it('POST records a payment and updates invoice', async () => {
    const { POST } = await import('@/app/api/invoices/[id]/payments/route')

    vi.mocked(prisma.invoice.findFirst).mockResolvedValue(
      asRow({
        id: 'inv1',
        hospitalId: 'h1',
        status: 'PENDING',
        totalAmount: 10000,
        paidAmount: 0,
        balanceAmount: 10000,
      })
    )
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue({
      id: 'inv1',
      status: 'PAID',
      patient: {},
      payments: [],
    } as any)

    mockNextPaymentNo.mockResolvedValue('PAY001')
    vi.mocked(prisma.payment.create).mockResolvedValue({
      id: 'pay1',
      paymentNo: 'PAY001',
      amount: 10000,
    } as any)
    vi.mocked(prisma.invoice.update).mockResolvedValue({} as any)

    const req = makeRequest('http://localhost/api/invoices/inv1/payments', {
      method: 'POST',
      body: { amount: 10000, paymentMethod: 'CASH' },
    })
    const res = await POST(req, { params: Promise.resolve({ id: 'inv1' }) })
    const data = await res.json()

    expect(res.status).toBe(201)
    expect(data.payment.paymentNo).toBe('PAY001')
    // The next number in this clinic's own series.
    expect(mockNextPaymentNo).toHaveBeenCalledWith(prisma, 'h1')
    expect(prisma.invoice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PAID' }),
      })
    )
  })

  it('POST sets PARTIALLY_PAID when partial payment', async () => {
    const { POST } = await import('@/app/api/invoices/[id]/payments/route')

    vi.mocked(prisma.invoice.findFirst).mockResolvedValue(
      asRow({
        id: 'inv2',
        hospitalId: 'h1',
        status: 'PENDING',
        totalAmount: 10000,
        paidAmount: 0,
        balanceAmount: 10000,
      })
    )
    vi.mocked(prisma.invoice.findUnique).mockResolvedValue({ id: 'inv2' } as any)

    mockNextPaymentNo.mockResolvedValue('PAY002')
    vi.mocked(prisma.payment.create).mockResolvedValue({ id: 'pay2' } as any)
    vi.mocked(prisma.invoice.update).mockResolvedValue({} as any)

    const req = makeRequest('http://localhost/api/invoices/inv2/payments', {
      method: 'POST',
      body: { amount: 3000, paymentMethod: 'UPI' },
    })
    const res = await POST(req, { params: Promise.resolve({ id: 'inv2' }) })

    expect(res.status).toBe(201)
    expect(prisma.invoice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PARTIALLY_PAID' }),
      })
    )
  })

  it('POST rejects payment exceeding balance', async () => {
    const { POST } = await import('@/app/api/invoices/[id]/payments/route')

    vi.mocked(prisma.invoice.findFirst).mockResolvedValue(
      asRow({
        id: 'inv3',
        hospitalId: 'h1',
        status: 'PARTIALLY_PAID',
        totalAmount: 10000,
        paidAmount: 8000,
        balanceAmount: 2000,
      })
    )

    const req = makeRequest('http://localhost/api/invoices/inv3/payments', {
      method: 'POST',
      body: { amount: 5000, paymentMethod: 'CASH' },
    })
    const res = await POST(req, { params: Promise.resolve({ id: 'inv3' }) })

    expect(res.status).toBe(400)
    const data = await res.json()
    expect(data.error).toContain('exceeds balance')
  })

  it('POST rejects payment on PAID invoice', async () => {
    const { POST } = await import('@/app/api/invoices/[id]/payments/route')

    vi.mocked(prisma.invoice.findFirst).mockResolvedValue(
      asRow({
        id: 'inv4',
        hospitalId: 'h1',
        status: 'PAID',
        totalAmount: 10000,
        paidAmount: 10000,
        balanceAmount: 0,
      })
    )

    const req = makeRequest('http://localhost/api/invoices/inv4/payments', {
      method: 'POST',
      body: { amount: 1000, paymentMethod: 'CASH' },
    })
    const res = await POST(req, { params: Promise.resolve({ id: 'inv4' }) })

    expect(res.status).toBe(400)
    const data = await res.json()
    expect(data.error).toContain('already fully paid')
  })

  it('POST rejects payment on CANCELLED invoice', async () => {
    const { POST } = await import('@/app/api/invoices/[id]/payments/route')

    vi.mocked(prisma.invoice.findFirst).mockResolvedValue({
      id: 'inv5',
      hospitalId: 'h1',
      status: 'CANCELLED',
    } as any)

    const req = makeRequest('http://localhost/api/invoices/inv5/payments', {
      method: 'POST',
      body: { amount: 1000, paymentMethod: 'CASH' },
    })
    const res = await POST(req, { params: Promise.resolve({ id: 'inv5' }) })

    expect(res.status).toBe(400)
  })

  it('POST returns 400 if amount missing or zero', async () => {
    const { POST } = await import('@/app/api/invoices/[id]/payments/route')

    const req = makeRequest('http://localhost/api/invoices/inv1/payments', {
      method: 'POST',
      body: { amount: 0, paymentMethod: 'CASH' },
    })
    const res = await POST(req, { params: Promise.resolve({ id: 'inv1' }) })

    expect(res.status).toBe(400)
  })

  it('POST returns 400 if paymentMethod missing', async () => {
    const { POST } = await import('@/app/api/invoices/[id]/payments/route')

    const req = makeRequest('http://localhost/api/invoices/inv1/payments', {
      method: 'POST',
      body: { amount: 1000 },
    })
    const res = await POST(req, { params: Promise.resolve({ id: 'inv1' }) })

    expect(res.status).toBe(400)
  })

  it('POST returns 403 for unauthorized role', async () => {
    const { POST } = await import('@/app/api/invoices/[id]/payments/route')

    mockAuth.requireAuthAndRole.mockResolvedValue({
      error: null,
      hospitalId: 'h1',
      session: { user: { role: 'DOCTOR' } },
    })

    const req = makeRequest('http://localhost/api/invoices/inv1/payments', {
      method: 'POST',
      body: { amount: 1000, paymentMethod: 'CASH' },
    })
    const res = await POST(req, { params: Promise.resolve({ id: 'inv1' }) })

    expect(res.status).toBe(403)
  })
})

describe('GET /api/billing/unbilled-treatments', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuth.requireAuthAndRole.mockResolvedValue({
      error: null,
      hospitalId: 'h1',
      session: { user: { role: 'ADMIN' } },
    })
  })

  it('returns unbilled treatments for a patient', async () => {
    const { GET } = await import('@/app/api/billing/unbilled-treatments/route')

    vi.mocked(prisma.patient.findUnique).mockResolvedValue({
      id: 'p1',
      patientId: 'PID001',
      firstName: 'John',
      lastName: 'Doe',
    } as any)
    vi.mocked(prisma.treatment.findMany).mockResolvedValue([
      {
        id: 't1',
        treatmentNo: 'TRT001',
        cost: 5000,
        toothNumbers: '11',
        endTime: new Date(),
        procedure: {
          id: 'proc1',
          code: 'RCT',
          name: 'Root Canal',
          category: 'Endodontics',
          basePrice: 5000,
        },
        doctor: { id: 'd1', firstName: 'Dr', lastName: 'Smith' },
      },
    ] as any)

    const req = makeRequest('http://localhost/api/billing/unbilled-treatments?patientId=p1')
    const res = await GET(req)
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.patient.firstName).toBe('John')
    expect(data.treatments).toHaveLength(1)
    expect(data.treatments[0].unitPrice).toBe(5000)
    expect(data.summary.totalTreatments).toBe(1)
    expect(data.summary.totalUnbilled).toBe(5000)
  })

  it('returns 400 if patientId missing', async () => {
    const { GET } = await import('@/app/api/billing/unbilled-treatments/route')

    const req = makeRequest('http://localhost/api/billing/unbilled-treatments')
    const res = await GET(req)

    expect(res.status).toBe(400)
  })

  it('returns 404 if patient not found', async () => {
    const { GET } = await import('@/app/api/billing/unbilled-treatments/route')

    vi.mocked(prisma.patient.findUnique).mockResolvedValue(null)

    const req = makeRequest('http://localhost/api/billing/unbilled-treatments?patientId=bad')
    const res = await GET(req)

    expect(res.status).toBe(404)
  })
})

describe('GET /api/billing/reports', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuth.requireAuthAndRole.mockResolvedValue({
      error: null,
      hospitalId: 'h1',
      session: { user: { role: 'ADMIN' } },
    })
  })

  it('returns summary report with breakdowns', async () => {
    const { GET } = await import('@/app/api/billing/reports/route')

    vi.mocked(prisma.invoice.aggregate).mockResolvedValueOnce({
      _sum: { totalAmount: 100000, discountAmount: 5000 },
      _count: 20,
    } as any)
    vi.mocked(prisma.payment.aggregate).mockResolvedValue({
      _sum: { amount: 80000 },
      _count: 15,
    } as any)
    vi.mocked(prisma.invoice.aggregate).mockResolvedValueOnce({
      _sum: { balanceAmount: 20000 },
      _count: 5,
    } as any)
    vi.mocked(prisma.insuranceClaim.aggregate).mockResolvedValue({
      _sum: { claimAmount: 30000, settledAmount: 25000 },
      _count: 3,
    } as any)
    vi.mocked(prisma.payment.groupBy).mockResolvedValue([
      { paymentMethod: 'CASH', _sum: { amount: 50000 }, _count: 10 },
    ] as any)
    vi.mocked(prisma.invoice.groupBy).mockResolvedValue([
      { status: 'PAID', _sum: { totalAmount: 80000 }, _count: 15 },
    ] as any)

    const req = makeRequest('http://localhost/api/billing/reports?type=summary')
    const res = await GET(req)
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.summary).toBeDefined()
    expect(data.breakdowns).toBeDefined()
  })

  it('returns revenue report with daily data', async () => {
    const { GET } = await import('@/app/api/billing/reports/route')

    vi.mocked(prisma.$queryRaw).mockResolvedValue([
      {
        date: '2026-01-15',
        billed: '5000',
        collected: '5000',
        discount: '0',
        tax: '900',
        count: 1n,
      },
    ])

    const req = makeRequest(
      'http://localhost/api/billing/reports?type=revenue&dateFrom=2026-01-01&dateTo=2026-01-31'
    )
    const res = await GET(req)
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.dailyData).toEqual([
      { date: '2026-01-15', billed: 5000, collected: 5000, discount: 0, tax: 900, count: 1 },
    ])
    expect(data.totals).toMatchObject({ totalBilled: 5000, totalTax: 900, invoiceCount: 1 })
  })

  it('returns outstanding report with aging buckets', async () => {
    const { GET } = await import('@/app/api/billing/reports/route')

    vi.mocked(prisma.invoice.findMany).mockResolvedValue([
      {
        id: 'inv1',
        balanceAmount: 5000,
        dueDate: new Date(),
        createdAt: new Date(),
        patient: { id: 'p1', firstName: 'John', lastName: 'Doe' },
      },
    ] as any)

    const req = makeRequest('http://localhost/api/billing/reports?type=outstanding')
    const res = await GET(req)
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.aging).toBeDefined()
    expect(data.totals.totalOutstanding).toBe(5000)
  })

  it('returns payments report', async () => {
    const { GET } = await import('@/app/api/billing/reports/route')

    vi.mocked(prisma.payment.findMany).mockResolvedValue([
      {
        id: 'pay1',
        amount: 5000,
        paymentMethod: 'CASH',
        paymentDate: new Date('2026-01-15'),
        invoice: { invoiceNo: 'INV001', patient: { firstName: 'John', lastName: 'Doe' } },
      },
    ] as any)

    const req = makeRequest('http://localhost/api/billing/reports?type=payments')
    const res = await GET(req)
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.payments).toHaveLength(1)
    expect(data.byMethod).toBeDefined()
  })

  it('returns procedure_revenue report', async () => {
    const { GET } = await import('@/app/api/billing/reports/route')

    vi.mocked(prisma.treatment.groupBy).mockResolvedValue([
      { procedureId: 'proc1', _sum: { cost: '5000' }, _count: 2 },
      { procedureId: 'proc2', _sum: { cost: '900.50' }, _count: 1 },
    ] as any)
    vi.mocked(prisma.procedure.findMany).mockResolvedValue([
      { id: 'proc2', code: 'PA', name: 'Pulp Cap', category: 'Endodontics' },
      { id: 'proc1', code: 'RCT', name: 'Root Canal', category: 'Endodontics' },
    ] as any)

    const req = makeRequest('http://localhost/api/billing/reports?type=procedure_revenue')
    const res = await GET(req)
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.byProcedure).toMatchObject([
      { procedureId: 'proc1', code: 'RCT', totalRevenue: 5000, count: 2, avgRevenue: 2500 },
      { procedureId: 'proc2', code: 'PA', totalRevenue: 900.5, count: 1, avgRevenue: 900.5 },
    ])
    expect(data.byCategory).toEqual([{ category: 'Endodontics', totalRevenue: 5900.5, count: 3 }])
    expect(data.totals).toEqual({ totalRevenue: 5900.5, totalTreatments: 3 })
  })

  it('returns doctor_revenue report', async () => {
    const { GET } = await import('@/app/api/billing/reports/route')

    vi.mocked(prisma.treatment.groupBy).mockResolvedValue([
      { doctorId: 'd1', procedureId: 'p1', _sum: { cost: '8000.10' }, _count: 1 },
      { doctorId: 'd1', procedureId: 'p2', _sum: { cost: '1000.20' }, _count: 3 },
    ] as any)
    vi.mocked(prisma.staff.findMany).mockResolvedValue([
      { id: 'd1', firstName: 'John', lastName: 'Smith', specialization: 'Ortho' },
    ] as any)
    vi.mocked(prisma.procedure.findMany).mockResolvedValue([
      { id: 'p1', name: 'Braces' },
      { id: 'p2', name: 'Retainer' },
    ] as any)

    const req = makeRequest('http://localhost/api/billing/reports?type=doctor_revenue')
    const res = await GET(req)
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.byDoctor).toBeDefined()
    expect(data.byDoctor).toEqual([
      {
        doctorId: 'd1',
        name: 'John Smith',
        specialization: 'Ortho',
        totalRevenue: 9000.3,
        treatmentCount: 4,
        avgPerTreatment: 2250.075,
        procedures: { Braces: 1, Retainer: 3 },
        topProcedures: [
          { name: 'Retainer', count: 3 },
          { name: 'Braces', count: 1 },
        ],
      },
    ])
  })

  it('gives the outstanding figures alone with details=false', async () => {
    const { GET } = await import('@/app/api/billing/reports/route')

    vi.mocked(prisma.$queryRaw).mockResolvedValue([
      { bucket: '0', amount: '5000.10', count: 2n },
      { bucket: '4', amount: '300.20', count: 1n },
    ])

    const res = await GET(
      makeRequest('http://localhost/api/billing/reports?type=outstanding&details=false')
    )
    const data = await res.json()

    expect(data).toEqual({
      aging: {
        current: { amount: 5000.1, count: 2 },
        days1_30: { amount: 0, count: 0 },
        days31_60: { amount: 0, count: 0 },
        days61_90: { amount: 0, count: 0 },
        over90: { amount: 300.2, count: 1 },
      },
      totals: { totalOutstanding: 5300.3, invoiceCount: 3 },
    })
    expect(prisma.invoice.findMany).not.toHaveBeenCalled()
  })

  it('gives the daily figures alone with details=false', async () => {
    const { GET } = await import('@/app/api/billing/reports/route')

    vi.mocked(prisma.$queryRaw).mockResolvedValue([
      { date: '2026-01-15', paymentMethod: 'CASH', amount: '500.10', count: 2n },
      { date: '2026-01-15', paymentMethod: 'ONLINE', amount: '99.20', count: 1n },
      { date: '2026-01-16', paymentMethod: 'UPI', amount: '50', count: 1n },
    ])

    const res = await GET(
      makeRequest('http://localhost/api/billing/reports?type=daily_collection&details=false')
    )
    const data = await res.json()

    // Online payments have no column, but count towards the day.
    expect(data.dailyData).toMatchObject([
      { date: '2026-01-15', cash: 500.1, upi: 0, total: 599.3, count: 3 },
      { date: '2026-01-16', cash: 0, upi: 50, total: 50, count: 1 },
    ])
    expect(data.totals).toEqual({
      totalCollection: 649.3,
      totalPayments: 4,
      daysWithCollection: 2,
    })
    expect(prisma.payment.findMany).not.toHaveBeenCalled()
  })

  it('returns daily_collection report', async () => {
    const { GET } = await import('@/app/api/billing/reports/route')

    vi.mocked(prisma.payment.findMany).mockResolvedValue([
      {
        amount: 5000,
        paymentMethod: 'CASH',
        paymentDate: new Date('2026-01-15'),
        paymentNo: 'PAY001',
        invoice: {
          invoiceNo: 'INV001',
          patient: { patientId: 'PID1', firstName: 'John', lastName: 'Doe' },
        },
      },
    ] as any)

    const req = makeRequest('http://localhost/api/billing/reports?type=daily_collection')
    const res = await GET(req)
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.dailyData).toBeDefined()
    expect(data.totals.totalCollection).toBe(5000)
  })

  it('returns 400 for invalid report type', async () => {
    const { GET } = await import('@/app/api/billing/reports/route')

    const req = makeRequest('http://localhost/api/billing/reports?type=invalid')
    const res = await GET(req)

    expect(res.status).toBe(400)
    const data = await res.json()
    expect(data.error).toContain('Invalid report type')
  })

  it('returns 403 for non-ADMIN/ACCOUNTANT', async () => {
    const { GET } = await import('@/app/api/billing/reports/route')

    mockAuth.requireAuthAndRole.mockResolvedValue({
      error: null,
      hospitalId: 'h1',
      session: { user: { role: 'DOCTOR' } },
    })

    const req = makeRequest('http://localhost/api/billing/reports?type=summary')
    const res = await GET(req)

    expect(res.status).toBe(403)
  })
})
