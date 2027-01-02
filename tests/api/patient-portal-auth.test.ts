// @ts-nocheck
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

// ── Mocks ────────────────────────────────────────────────────────────────────

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))

// The real OTP hashing is used, so these tests store what the route stores.
vi.mock('@/lib/patient-auth', async (importOriginal) => ({
  hashOTP: ((await importOriginal()) as any).hashOTP,
  otpMatches: ((await importOriginal()) as any).otpMatches,
  typedPhone: ((await importOriginal()) as any).typedPhone,
  generateOTP: vi.fn(() => '123456'),
  createPatientToken: vi.fn(() => Promise.resolve('mock-jwt-token')),
  setPatientCookie: vi.fn((response) => response),
  clearPatientCookie: vi.fn((response) => response),
  requirePatientAuth: vi.fn(),
}))

const mockSendSMS = vi.hoisted(() => vi.fn())
vi.mock('@/lib/services/sms.service', () => ({ smsService: { sendSMS: mockSendSMS } }))

// Shared rate limiter — default to allowed; individual tests block it.
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 1, retryAfterMs: 0 }),
  getClientIp: vi.fn(() => 'test-ip'),
}))

// ── Imports (after mocks) ────────────────────────────────────────────────────

import { POST as sendOtpPOST } from '@/app/api/patient-portal/auth/send-otp/route'
import { POST as verifyOtpPOST } from '@/app/api/patient-portal/auth/verify-otp/route'
import { POST as logoutPOST } from '@/app/api/patient-portal/auth/logout/route'
import { GET as dashboardGET } from '@/app/api/patient-portal/dashboard/route'
import { requirePatientAuth, createPatientToken, hashOTP } from '@/lib/patient-auth'

// What PatientOTP holds for code 123456 sent to the test phone at clinic h1.
const STORED_123456 = hashOTP('123456', 'h1', '9876543210')
import { checkRateLimit } from '@/lib/rate-limit'
import { prisma } from '@/lib/prisma'

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeReq(path: string, method = 'POST', body?: any): NextRequest {
  const url = `http://localhost${path}`
  const init: any = { method }
  if (body) {
    init.body = JSON.stringify(body)
    init.headers = { 'Content-Type': 'application/json' }
  }
  return new NextRequest(url, init)
}

const CLINIC = { id: 'h1', name: 'Test Clinic', isActive: true, patientPortalEnabled: true }
const PATIENT = {
  id: 'p1',
  hospitalId: 'h1',
  patientId: 'PT001',
  firstName: 'John',
  lastName: 'Doe',
  phone: '9876543210',
  email: 'john@example.com',
}
const BLOCKED = { allowed: false, remaining: 0, retryAfterMs: 60000 }
const ALLOWED = { allowed: true, remaining: 1, retryAfterMs: 0 }

// Which limits a request was counted against.
const countedKeys = () => vi.mocked(checkRateLimit).mock.calls.map(([key]) => key)
/** Every limit is used up whose key starts with this. */
const blockLimit = (prefix: string) =>
  vi
    .mocked(checkRateLimit)
    .mockImplementation(async (key) => (key.startsWith(prefix) ? BLOCKED : ALLOWED))

function reset() {
  vi.clearAllMocks()
  vi.mocked(checkRateLimit).mockResolvedValue(ALLOWED)
  vi.mocked(prisma.hospital.findUnique).mockResolvedValue(CLINIC as any)
  vi.mocked(prisma.patient.findFirst).mockResolvedValue(PATIENT as any)
}

// ═════════════════════════════════════════════════════════════════════════════
// 1. POST /api/patient-portal/auth/send-otp
// ═════════════════════════════════════════════════════════════════════════════

describe('POST /api/patient-portal/auth/send-otp', () => {
  const send = (body: any = {}) =>
    sendOtpPOST(
      makeReq('/api/patient-portal/auth/send-otp', 'POST', {
        phone: '9876543210',
        hospitalSlug: 'test-clinic',
        ...body,
      })
    )

  beforeEach(() => {
    reset()
    vi.mocked(prisma.patientOTP.create).mockResolvedValue({ id: 'otp1' } as any)
    vi.mocked(prisma.patientOTP.deleteMany).mockResolvedValue({ count: 1 } as any)
    mockSendSMS.mockResolvedValue('sms-1')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('returns 400 when phone or hospitalSlug missing', async () => {
    for (const missing of [{ phone: undefined }, { hospitalSlug: undefined }]) {
      const res = await send(missing)
      expect(res.status).toBe(400)
      expect((await res.json()).error).toContain('required')
    }
  })

  it.each([
    { phone: { not: '' } },
    { phone: ['9876543210'] },
    { phone: 'abc' },
    { hospitalSlug: {} },
  ])(
    'returns 400 for a field that isn’t what it should be, before any lookup: %j',
    async (body) => {
      expect((await send(body)).status).toBe(400)
      expect(prisma.hospital.findUnique).not.toHaveBeenCalled()
      expect(prisma.patient.findFirst).not.toHaveBeenCalled()
    }
  )

  it('returns 404 when hospital not found or not active', async () => {
    for (const hospital of [null, { ...CLINIC, isActive: false }]) {
      vi.mocked(prisma.hospital.findUnique).mockResolvedValue(hospital as any)
      const res = await send()
      expect(res.status).toBe(404)
      expect((await res.json()).error).toContain('Clinic not found')
    }
  })

  it('returns 403 when portal disabled', async () => {
    vi.mocked(prisma.hospital.findUnique).mockResolvedValue({
      ...CLINIC,
      patientPortalEnabled: false,
    } as any)
    const res = await send()
    expect(res.status).toBe(403)
    expect((await res.json()).error).toContain('not enabled')
  })

  it('counts a request per address before it looks anything up', async () => {
    blockLimit('otp-send-ip:')
    const res = await send({ hospitalSlug: 'no-such-clinic' })
    expect(res.status).toBe(429)
    expect(countedKeys()).toEqual(['otp-send-ip:test-ip'])
    expect(prisma.hospital.findUnique).not.toHaveBeenCalled()
  })

  it('returns 429 when rate limited (5+ OTPs in 10 min)', async () => {
    blockLimit('otp-send:')
    const res = await send()
    expect(res.status).toBe(429)
    expect((await res.json()).error).toContain('Too many OTP')
    expect(prisma.patientOTP.create).not.toHaveBeenCalled()
    expect(mockSendSMS).not.toHaveBeenCalled()
  })

  it('sends OTP successfully', async () => {
    const res = await send()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(prisma.patientOTP.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          hospitalId: 'h1',
          phone: '9876543210',
          otp: STORED_123456,
        }),
      })
    )
  })

  it('uses the number as the clinic has it for the limit, the code and the SMS', async () => {
    await send({ phone: '９８７６５４３２１０' })
    await send({ phone: '98765 43210' })

    expect(countedKeys().filter((key) => key.startsWith('otp-send:'))).toEqual([
      'otp-send:h1:9876543210',
      'otp-send:h1:9876543210',
    ])
    for (const [{ data }] of vi.mocked(prisma.patientOTP.create).mock.calls) {
      expect(data).toMatchObject({ phone: '9876543210', otp: STORED_123456 })
    }
    for (const [sms] of mockSendSMS.mock.calls) expect(sms.phone).toBe('9876543210')
  })

  it('texts the real code but keeps it out of the SMS log', async () => {
    await send()

    const sent = mockSendSMS.mock.calls[0][0]
    expect(sent.message).toContain('123456')
    expect(sent.logMessage).not.toContain('123456')
    expect(sent.logMessage).toContain('••••••')
  })

  it('answers the same for a number that is no patient’s, and sends nothing', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const known = await send()
    mockSendSMS.mockClear()
    vi.mocked(prisma.patientOTP.create).mockClear()
    vi.mocked(prisma.patient.findFirst).mockResolvedValue(null)
    const unknown = await send({ phone: '9000000000' })

    expect(known.status).toBe(200)
    expect(unknown.status).toBe(200)
    expect(await unknown.json()).toEqual(await known.json())
    expect(prisma.patientOTP.create).not.toHaveBeenCalled()
    expect(mockSendSMS).not.toHaveBeenCalled()
  })

  it('limits requests for such a number like a patient’s', async () => {
    vi.mocked(prisma.patient.findFirst).mockResolvedValue(null)
    blockLimit('otp-send:h1:9000000000')
    const res = await send({ phone: '9000 000 000' })
    expect(res.status).toBe(429)
    expect((await res.json()).error).toContain('Too many OTP')
  })

  it('never returns the code in production', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect(JSON.stringify(await (await send()).json())).not.toContain('123456')
  })

  it('removes the code in production when it could not be sent', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    mockSendSMS.mockRejectedValue(new Error('no gateway'))
    const res = await send()
    expect(res.status).toBe(502)
    expect(prisma.patientOTP.deleteMany).toHaveBeenCalledWith({ where: { id: 'otp1' } })
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// 2. POST /api/patient-portal/auth/verify-otp
// ═════════════════════════════════════════════════════════════════════════════

describe('POST /api/patient-portal/auth/verify-otp', () => {
  const verify = (body: any = {}) =>
    verifyOtpPOST(
      makeReq('/api/patient-portal/auth/verify-otp', 'POST', {
        phone: '9876543210',
        otp: '123456',
        hospitalSlug: 'test-clinic',
        ...body,
      })
    )
  const savedCode = (otp = STORED_123456) =>
    vi.mocked(prisma.patientOTP.findFirst).mockResolvedValue({
      id: 'otp1',
      otp,
      attempts: 0,
      verified: false,
    } as any)

  beforeEach(() => {
    reset()
    savedCode()
    vi.mocked(prisma.patientOTP.updateMany).mockResolvedValue({ count: 1 } as any)
  })

  it('returns 400 when fields missing or not text', async () => {
    for (const body of [
      { otp: undefined },
      { hospitalSlug: undefined },
      { phone: undefined },
      { phone: { not: '' } },
      { otp: { not: '' } },
      { hospitalSlug: { not: '' } },
    ]) {
      const res = await verify(body)
      expect(res.status).toBe(400)
      expect((await res.json()).error).toContain('required')
    }
    expect(prisma.patient.findFirst).not.toHaveBeenCalled()
  })

  it('returns 404 when hospital not found, not active, or without its portal', async () => {
    for (const hospital of [
      null,
      { ...CLINIC, isActive: false },
      { ...CLINIC, patientPortalEnabled: false },
    ]) {
      vi.mocked(prisma.hospital.findUnique).mockResolvedValue(hospital as any)
      expect((await verify()).status).toBe(404)
    }
  })

  it('counts attempts per address first, then per patient’s number', async () => {
    await verify({ phone: '98765-43210' })
    expect(countedKeys()).toEqual(['otp-verify-ip:test-ip', 'otp-verify:h1:9876543210'])

    for (const prefix of ['otp-verify-ip:', 'otp-verify:']) {
      blockLimit(prefix)
      vi.mocked(prisma.patientOTP.updateMany).mockClear()
      expect((await verify()).status).toBe(429)
      expect(prisma.patientOTP.updateMany).not.toHaveBeenCalled()
    }
  })

  it('returns 400 when OTP expired or not found', async () => {
    vi.mocked(prisma.patientOTP.findFirst).mockResolvedValue(null)
    const res = await verify()
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('expired')
  })

  it('answers the same for a number that is no patient’s', async () => {
    vi.mocked(prisma.patient.findFirst).mockResolvedValue(null)
    const res = await verify()
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('expired')
    expect(prisma.patientOTP.updateMany).not.toHaveBeenCalled()
  })

  it('counts an attempt before it looks at the code, whether right or wrong', async () => {
    for (const otp of ['999999', '123456']) {
      vi.mocked(prisma.patientOTP.updateMany).mockClear()
      await verify({ otp })
      // Counted by the database, and only while attempts are left, so two at
      // the same moment are both counted.
      expect(vi.mocked(prisma.patientOTP.updateMany).mock.calls[0][0]).toEqual({
        where: { id: 'otp1', verified: false, attempts: { lt: 3 } },
        data: { attempts: { increment: 1 } },
      })
    }
  })

  it('returns 429 when no attempt is left, even for the right code', async () => {
    vi.mocked(prisma.patientOTP.updateMany).mockResolvedValue({ count: 0 } as any)
    expect((await verify()).status).toBe(429)
    expect(createPatientToken).not.toHaveBeenCalled()
  })

  it('refuses a wrong OTP and does not mark the code as used', async () => {
    const res = await verify({ otp: '999999' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('Invalid OTP')
    expect(prisma.patientOTP.updateMany).toHaveBeenCalledTimes(1)
    expect(createPatientToken).not.toHaveBeenCalled()
  })

  it('never stores the code itself', async () => {
    expect(STORED_123456).toMatch(/^[0-9a-f]{64}$/)
    expect(STORED_123456).not.toContain('123456')
  })

  it('rejects the right code when the stored hash was for another phone', async () => {
    savedCode(hashOTP('123456', 'h1', '9999999999'))
    expect((await verify()).status).toBe(400)
  })

  it('does not accept a code stored in plain text before this change', async () => {
    savedCode('123456')
    expect((await verify()).status).toBe(400)
  })

  it('verifies OTP and returns patient data', async () => {
    const res = await verify()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.patient.name).toBe('John Doe')
    expect(body.patient.patientId).toBe('PT001')
    expect(vi.mocked(prisma.patientOTP.updateMany).mock.lastCall![0]).toEqual({
      where: { id: 'otp1', verified: false },
      data: { verified: true },
    })
  })

  it('accepts a code only once, also when it is used twice at the same moment', async () => {
    vi.mocked(prisma.patientOTP.updateMany)
      .mockResolvedValueOnce({ count: 1 } as any) // the attempt
      .mockResolvedValueOnce({ count: 0 } as any) // used by the other request
    expect((await verify()).status).toBe(429)
    expect(createPatientToken).not.toHaveBeenCalled()
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// 3. POST /api/patient-portal/auth/logout
// ═════════════════════════════════════════════════════════════════════════════

describe('POST /api/patient-portal/auth/logout', () => {
  beforeEach(() => vi.clearAllMocks())

  it('clears patient cookie', async () => {
    const res = await logoutPOST(makeReq('/api/patient-portal/auth/logout', 'POST'))

    expect(res.status).toBe(200)
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// 4. GET /api/patient-portal/dashboard
// ═════════════════════════════════════════════════════════════════════════════

describe('GET /api/patient-portal/dashboard', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns 401 when unauthenticated', async () => {
    vi.mocked(requirePatientAuth).mockResolvedValue({
      error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
      patient: null,
    } as any)

    const res = await dashboardGET(makeReq('/api/patient-portal/dashboard', 'GET'))
    expect(res.status).toBe(401)
  })

  it('returns dashboard data with stats', async () => {
    vi.mocked(requirePatientAuth).mockResolvedValue({
      error: null,
      patient: { id: 'p1', hospitalId: 'h1' },
    } as any)

    vi.mocked(prisma.appointment.findMany).mockResolvedValue([
      {
        id: 'a1',
        scheduledDate: new Date('2026-03-01'),
        status: 'SCHEDULED',
        doctor: { firstName: 'Dr', lastName: 'Smith', specialization: 'General' },
      },
    ] as any)
    vi.mocked(prisma.treatment.findMany).mockResolvedValue([
      {
        id: 't1',
        procedure: { name: 'Cleaning', code: 'CLN' },
        doctor: { firstName: 'Dr', lastName: 'Smith' },
      },
    ] as any)
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([
      {
        id: 'inv1',
        invoiceNo: 'INV001',
        totalAmount: 5000,
        paidAmount: 2000,
        balanceAmount: 3000,
        status: 'PARTIALLY_PAID',
        dueDate: new Date(),
      },
    ] as any)
    vi.mocked(prisma.appointment.count).mockResolvedValue(10) // total visits
    vi.mocked(prisma.invoice.aggregate).mockResolvedValue({
      _sum: { balanceAmount: 3000 },
      _count: 1,
    } as any)

    const res = await dashboardGET(makeReq('/api/patient-portal/dashboard', 'GET'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.upcomingAppointments).toHaveLength(1)
    expect(body.recentTreatments).toHaveLength(1)
    expect(body.outstandingInvoices).toHaveLength(1)
    expect(body.stats.totalVisits).toBe(10)
    expect(body.stats.upcomingCount).toBe(1)
    expect(body.stats.totalOutstanding).toBe(3000)
  })

  it('handles empty dashboard data', async () => {
    vi.mocked(prisma.invoice.aggregate).mockResolvedValue({
      _sum: { balanceAmount: null },
      _count: 0,
    } as any)
    vi.mocked(requirePatientAuth).mockResolvedValue({
      error: null,
      patient: { id: 'p1', hospitalId: 'h1' },
    } as any)

    vi.mocked(prisma.appointment.findMany).mockResolvedValue([])
    vi.mocked(prisma.treatment.findMany).mockResolvedValue([])
    vi.mocked(prisma.invoice.findMany).mockResolvedValue([])
    vi.mocked(prisma.appointment.count).mockResolvedValue(0)

    const res = await dashboardGET(makeReq('/api/patient-portal/dashboard', 'GET'))
    const body = await res.json()

    expect(body.stats.totalVisits).toBe(0)
    expect(body.stats.totalOutstanding).toBe(0)
    expect(body.upcomingAppointments).toHaveLength(0)
  })
})
