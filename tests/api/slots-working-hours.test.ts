// @ts-nocheck
// The three appointment slot routes read the clinic's hours as onboarding and
// Settings → Clinic save them: one entry per weekday. They used to expect
// {start, end}, which no clinic has, and failed with a 500 whenever the clinic
// had set its hours.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))
vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn().mockResolvedValue({ error: null, hospitalId: 'h1' }),
}))
vi.mock('@/lib/patient-auth', () => ({
  requirePatientAuth: vi.fn().mockResolvedValue({
    error: null,
    patient: { id: 'p1', hospitalId: 'h1' },
  }),
}))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 1, retryAfterMs: 0 }),
  getClientIp: vi.fn(() => 'test-ip'),
}))

import { GET as staffSlots } from '@/app/api/appointments/slots/route'
import { GET as portalSlots } from '@/app/api/patient-portal/slots/route'
import { GET as publicSlots } from '@/app/api/public/[slug]/slots/route'
import { prisma } from '@/lib/prisma'

// As Settings → Clinic saves them: Sunday closed, Saturday a half day.
const weekly = JSON.stringify({
  monday: { open: '10:00', close: '12:00' },
  tuesday: { open: '09:00', close: '20:00' },
  wednesday: { open: '09:00', close: '20:00' },
  thursday: { open: '09:00', close: '20:00' },
  friday: { open: '09:00', close: '20:00' },
  saturday: { open: '09:00', close: '14:00' },
  sunday: { open: null, close: null },
})
const MONDAY = '2026-03-16'
const SUNDAY = '2026-03-15'

const routes = [
  [
    'staff booking',
    (date) =>
      staffSlots(
        new NextRequest(`http://localhost/api/appointments/slots?doctorId=d1&date=${date}`)
      ),
  ],
  [
    'patient portal',
    (date) =>
      portalSlots(
        new NextRequest(`http://localhost/api/patient-portal/slots?doctorId=d1&date=${date}`)
      ),
  ],
  [
    'online booking',
    (date) =>
      publicSlots(
        new NextRequest(`http://localhost/api/public/demo/slots?doctorId=d1&date=${date}`),
        {
          params: Promise.resolve({ slug: 'demo' }),
        }
      ),
  ],
]

describe.each(routes)('%s slots with weekly clinic hours', (_name, get) => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.hospital.findUnique).mockResolvedValue({
      id: 'h1',
      workingHours: weekly,
      patientPortalEnabled: true,
    })
    vi.mocked(prisma.holiday.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.staff.findFirst).mockResolvedValue({ id: 'd1' })
    vi.mocked(prisma.staffShift.findUnique).mockResolvedValue(null)
    vi.mocked(prisma.appointment.findMany).mockResolvedValue([])
  })

  it('offers that day’s hours', async () => {
    const res = await get(MONDAY)
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.available).toBe(true)
    const times = body.slots.map((s) => s.time)
    expect(times[0]).toBe('10:00')
    expect(times.at(-1) < '12:00').toBe(true)
    expect(times).not.toContain('09:30')
  })

  // The server runs in UTC: at 11:10 in India its own clock says 05:40.
  it('leaves out the times that have passed on the clinic’s clock', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${MONDAY}T05:40:00Z`) })
    try {
      const free = async (timezone) => {
        vi.mocked(prisma.hospital.findUnique).mockResolvedValue({
          id: 'h1',
          workingHours: weekly,
          timezone,
          patientPortalEnabled: true,
        })
        const body = await (await get(MONDAY)).json()
        return body.slots.filter((s) => s.available).map((s) => s.time)
      }
      expect(await free('Asia/Kolkata')).toEqual(['11:30'])
      expect(await free('UTC')).toEqual(['10:00', '10:30', '11:00', '11:30'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('offers nothing on a day the clinic is closed', async () => {
    const res = await get(SUNDAY)
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body).toMatchObject({ available: false, slots: [] })
    expect(body.reason).toBe('The clinic is closed on this day')
  })

  it('uses the clinic’s hours when a saved shift isn’t two times of day', async () => {
    for (const shift of [
      { startTime: '00:00', endTime: '99:99' },
      { startTime: 'x', endTime: '12:00' },
    ]) {
      vi.mocked(prisma.staffShift.findUnique).mockResolvedValue(shift)
      const open = await (await get(MONDAY)).json()
      expect(open.slots.map((s) => s.time)).toEqual(['10:00', '10:30', '11:00', '11:30'])
      // And on a closed day such a shift doesn't open it.
      expect(await (await get(SUNDAY)).json()).toMatchObject({ available: false, slots: [] })
    }
  })

  it('still offers a doctor’s own shift on a closed day', async () => {
    vi.mocked(prisma.staffShift.findUnique).mockResolvedValue({
      startTime: '10:00',
      endTime: '11:00',
    })
    const res = await get(SUNDAY)
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.slots.map((s) => s.time)).toEqual(['10:00', '10:30'])
    // The shift is looked up for the date's own weekday, Sunday.
    expect(prisma.staffShift.findUnique).toHaveBeenCalledWith({
      where: { staffId_dayOfWeek: { staffId: 'd1', dayOfWeek: 0 } },
    })
  })
})
