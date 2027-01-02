// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// ── Mocks ────────────────────────────────────────────────────────────────────

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))

// Not testing rate limiting here; keep the shared limiter deterministic.
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 1, retryAfterMs: 0 }),
  getClientIp: vi.fn(() => 'test-ip'),
}))

// ── Imports (after mocks) ────────────────────────────────────────────────────

import { GET as publicDoctorsGET } from '@/app/api/public/[slug]/doctors/route'
import { POST as publicBookPOST } from '@/app/api/public/[slug]/book/route'
import { prisma } from '@/lib/prisma'
import { checkRateLimit } from '@/lib/rate-limit'

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeReq(path: string, method = 'GET', body?: any): NextRequest {
  const url = `http://localhost${path}`
  const init: any = { method }
  if (body) {
    init.body = JSON.stringify(body)
    init.headers = { 'Content-Type': 'application/json' }
  }
  return new NextRequest(url, init)
}

function makeParams(slug: string) {
  return { params: Promise.resolve({ slug }) }
}

// ═════════════════════════════════════════════════════════════════════════════
// 1. GET /api/public/[slug]/doctors
// ═════════════════════════════════════════════════════════════════════════════

describe('GET /api/public/[slug]/doctors', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns 404 when clinic not found', async () => {
    vi.mocked(prisma.hospital.findUnique).mockResolvedValue(null)

    const res = await publicDoctorsGET(
      makeReq('/api/public/nonexistent/doctors'),
      makeParams('nonexistent')
    )
    expect(res.status).toBe(404)
  })

  it('returns 403 when portal not enabled', async () => {
    vi.mocked(prisma.hospital.findUnique).mockResolvedValue({
      id: 'h1',
      name: 'Test Clinic',
      isActive: true,
      patientPortalEnabled: false,
    } as any)

    const res = await publicDoctorsGET(
      makeReq('/api/public/test-clinic/doctors'),
      makeParams('test-clinic')
    )
    expect(res.status).toBe(403)
  })

  it('returns doctors list with hospital name', async () => {
    vi.mocked(prisma.hospital.findUnique).mockResolvedValue({
      id: 'h1',
      name: 'Smile Dental',
      isActive: true,
      patientPortalEnabled: true,
    } as any)
    vi.mocked(prisma.staff.findMany).mockResolvedValue([
      { id: 'd1', firstName: 'Dr', lastName: 'Smith', specialization: 'General' },
      { id: 'd2', firstName: 'Dr', lastName: 'Jones', specialization: 'Ortho' },
    ] as any)

    const res = await publicDoctorsGET(
      makeReq('/api/public/smile-dental/doctors'),
      makeParams('smile-dental')
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.doctors).toHaveLength(2)
    expect(body.hospitalName).toBe('Smile Dental')
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// 2. POST /api/public/[slug]/book
// ═════════════════════════════════════════════════════════════════════════════

describe('POST /api/public/[slug]/book', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns 400 when required fields missing', async () => {
    const res = await publicBookPOST(
      makeReq('/api/public/test/book', 'POST', { phone: '9876543210' }),
      makeParams('test')
    )
    expect(res.status).toBe(400)
  })

  describe('what is sent', () => {
    const booking = { phone: '9876543210', doctorId: 'd1', date: '2026-03-15', time: '10:00' }
    const book = (body: any) =>
      publicBookPOST(makeReq('/api/public/test/book', 'POST', body), makeParams('test'))

    beforeEach(() => {
      vi.mocked(prisma.hospital.findUnique).mockResolvedValue({
        id: 'h1',
        isActive: true,
        patientPortalEnabled: true,
      } as any)
      vi.mocked(prisma.patient.findFirst).mockResolvedValue({ id: 'p1' } as any)
      vi.mocked(prisma.staff.findFirst).mockResolvedValue({ id: 'd1' } as any)
      vi.mocked(prisma.appointment.findFirst).mockResolvedValue(null)
      vi.mocked(prisma.appointment.create).mockResolvedValue({} as any)
    })

    it.each([
      { phone: { not: '' } },
      { phone: 9876543210 },
      { phone: 'my number' },
      { doctorId: { not: '' } },
      { date: 20260315 },
      { date: 'tomorrow' },
      { time: '25:00' },
      { time: 'noon' },
      { chiefComplaint: 'x'.repeat(501) },
    ])('is refused before any lookup when it isn’t a booking: %j', async (wrong) => {
      expect((await book({ ...booking, ...wrong })).status).toBe(400)
      expect(prisma.hospital.findUnique).not.toHaveBeenCalled()
      expect(prisma.patient.findFirst).not.toHaveBeenCalled()
    })

    it('is refused for a day that does not exist', async () => {
      expect((await book({ ...booking, date: '2026-13-45' })).status).toBe(400)
      expect(prisma.appointment.create).not.toHaveBeenCalled()
    })

    it('books the day that was sent, whatever follows it, as a known type', async () => {
      const res = await book({ ...booking, date: '2026-03-15T22:30:00-10:00', type: 'ANYTHING' })
      expect(res.status).toBe(201)
      const { data } = vi.mocked(prisma.appointment.create).mock.calls[0][0]
      expect(data.scheduledDate).toEqual(new Date('2026-03-15'))
      expect(data.appointmentType).toBe('CONSULTATION')

      await book({ ...booking, type: 'FOLLOW_UP' })
      expect(vi.mocked(prisma.appointment.create).mock.lastCall[0].data.appointmentType).toBe(
        'FOLLOW_UP'
      )
    })

    it('counts per address first, then per number however it is written', async () => {
      const keys = () => vi.mocked(checkRateLimit).mock.calls.map(([key]) => key)
      await book({ ...booking, phone: '98765 43210' })
      expect(keys()).toEqual(['public-book-ip:test-ip', 'public-book:test:9876543210'])

      vi.mocked(checkRateLimit).mockClear()
      vi.mocked(prisma.hospital.findUnique).mockClear()
      vi.mocked(checkRateLimit).mockResolvedValueOnce({
        allowed: false,
        remaining: 0,
        retryAfterMs: 1,
      })
      expect((await book({})).status).toBe(429)
      expect(keys()).toEqual(['public-book-ip:test-ip'])
      expect(prisma.hospital.findUnique).not.toHaveBeenCalled()
    })
  })

  it('returns 404 when clinic not found', async () => {
    vi.mocked(prisma.hospital.findUnique).mockResolvedValue(null)

    const res = await publicBookPOST(
      makeReq('/api/public/nonexistent/book', 'POST', {
        phone: '9876543210',
        doctorId: 'd1',
        date: '2026-03-15',
        time: '10:00',
      }),
      makeParams('nonexistent')
    )
    expect(res.status).toBe(404)
  })

  it('returns 403 when portal not enabled', async () => {
    vi.mocked(prisma.hospital.findUnique).mockResolvedValue({
      id: 'h1',
      isActive: true,
      patientPortalEnabled: false,
    } as any)

    const res = await publicBookPOST(
      makeReq('/api/public/test/book', 'POST', {
        phone: '9876543210',
        doctorId: 'd1',
        date: '2026-03-15',
        time: '10:00',
      }),
      makeParams('test')
    )
    expect(res.status).toBe(403)
  })

  it('returns 404 when patient not found', async () => {
    vi.mocked(prisma.hospital.findUnique).mockResolvedValue({
      id: 'h1',
      isActive: true,
      patientPortalEnabled: true,
    } as any)
    vi.mocked(prisma.patient.findFirst).mockResolvedValue(null)

    const res = await publicBookPOST(
      makeReq('/api/public/test/book', 'POST', {
        phone: '9876543210',
        doctorId: 'd1',
        date: '2026-03-15',
        time: '10:00',
      }),
      makeParams('test')
    )
    expect(res.status).toBe(404)
  })

  it('returns 404 when doctor not found', async () => {
    vi.mocked(prisma.hospital.findUnique).mockResolvedValue({
      id: 'h1',
      isActive: true,
      patientPortalEnabled: true,
    } as any)
    vi.mocked(prisma.patient.findFirst).mockResolvedValue({
      id: 'p1',
      firstName: 'John',
      lastName: 'Doe',
    } as any)
    vi.mocked(prisma.staff.findFirst).mockResolvedValue(null)

    const res = await publicBookPOST(
      makeReq('/api/public/test/book', 'POST', {
        phone: '9876543210',
        doctorId: 'd-none',
        date: '2026-03-15',
        time: '10:00',
      }),
      makeParams('test')
    )
    expect(res.status).toBe(404)
  })

  it('returns 409 for duplicate booking', async () => {
    vi.mocked(prisma.hospital.findUnique).mockResolvedValue({
      id: 'h1',
      isActive: true,
      patientPortalEnabled: true,
    } as any)
    vi.mocked(prisma.patient.findFirst).mockResolvedValue({
      id: 'p1',
      firstName: 'John',
      lastName: 'Doe',
    } as any)
    vi.mocked(prisma.staff.findFirst).mockResolvedValue({
      id: 'd1',
      firstName: 'Dr',
      lastName: 'Smith',
    } as any)
    // Existing appointment
    vi.mocked(prisma.appointment.findFirst).mockResolvedValue({ id: 'a-existing' } as any)

    const res = await publicBookPOST(
      makeReq('/api/public/test/book', 'POST', {
        phone: '9876543210',
        doctorId: 'd1',
        date: '2026-03-15',
        time: '10:00',
      }),
      makeParams('test')
    )
    expect(res.status).toBe(409)
  })

  it('books appointment successfully', async () => {
    vi.mocked(prisma.hospital.findUnique).mockResolvedValue({
      id: 'h1',
      isActive: true,
      patientPortalEnabled: true,
    } as any)
    vi.mocked(prisma.patient.findFirst).mockResolvedValue({
      id: 'p1',
      firstName: 'John',
      lastName: 'Doe',
    } as any)
    vi.mocked(prisma.staff.findFirst).mockResolvedValue({
      id: 'd1',
      firstName: 'Dr',
      lastName: 'Smith',
    } as any)
    vi.mocked(prisma.appointment.findFirst)
      .mockResolvedValueOnce(null) // no duplicate
      .mockResolvedValueOnce({ appointmentNo: 'APT00099' } as any) // last appt for number gen
    // Wait - the findFirst is called twice: once for duplicate check, once for last appt number
    // Actually looking at the code: first findFirst checks duplicate, second findFirst gets last appt
    vi.mocked(prisma.appointment.create).mockResolvedValue({
      appointmentNo: 'APT00100',
      scheduledDate: new Date('2026-03-15'),
      scheduledTime: '10:00',
    } as any)

    const res = await publicBookPOST(
      makeReq('/api/public/test/book', 'POST', {
        phone: '9876543210',
        doctorId: 'd1',
        date: '2026-03-15',
        time: '10:00',
        chiefComplaint: 'Tooth pain',
      }),
      makeParams('test')
    )
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body.success).toBe(true)
    expect(body.appointment.appointmentNo).toBe('APT00100')
    expect(body.appointment.doctor).toBe('Dr. Dr Smith')
  })
})
