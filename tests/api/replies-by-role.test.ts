/** What a reply holds can depend on the role that asks. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const state = vi.hoisted(() => ({ role: 'ADMIN' }))
vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn(async () => {
    const user = { id: 'u1', role: state.role, staffId: 'staff-1' }
    return { error: null, hospitalId: 'clinic-1', user, session: { user } }
  }),
}))

const db = vi.hoisted(() => {
  const many = () => ({ findMany: vi.fn(async (): Promise<any[]> => []) })
  return {
    patient: { ...many(), findFirst: vi.fn() },
    appointment: { ...many(), count: vi.fn(async () => 0) },
    treatment: { ...many(), count: vi.fn(async () => 0) },
    invoice: { ...many(), count: vi.fn(async () => 0) },
    document: { ...many(), count: vi.fn(async () => 0) },
    prescription: many(),
    labOrder: many(),
    staff: many(),
    hospital: { findUnique: vi.fn() },
    survey: { findFirst: vi.fn() },
    surveyResponse: many(),
    // Looks up document numbers (lib/record-search)
    $queryRaw: vi.fn(async (..._query: any[]): Promise<any[]> => []),
  }
})
vi.mock('@/lib/prisma', () => ({ default: db, prisma: db }))

const ROLES = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'ACCOUNTANT', 'LAB_TECH']
const ctx = (params: Record<string, string> = { id: 'p1' }) => ({
  params: Promise.resolve(params) as Promise<any>,
})
const get = (query = '') => new NextRequest(`http://localhost/api/x${query}`)

describe('replies by role', () => {
  beforeEach(() => {
    state.role = 'ADMIN'
  })

  it('a patient: charges for the roles that see them, the ID number for fewer', async () => {
    const { GET } = await import('@/app/api/patients/[id]/route')
    db.patient.findFirst.mockResolvedValue({
      id: 'p1',
      aadharNumber: '1234',
      invoices: [{ id: 'i1' }],
      treatments: [{ id: 't1', cost: 500 }],
    })
    for (const role of ROLES) {
      state.role = role
      const { patient } = await (await GET(get(), ctx())).json()
      expect('invoices' in patient, role).toBe(role !== 'LAB_TECH')
      expect('cost' in patient.treatments[0], role).toBe(role !== 'LAB_TECH')
      expect('aadharNumber' in patient, role).toBe(['ADMIN', 'RECEPTIONIST'].includes(role))
    }
  })

  it('the patient timeline: payments for the same roles', async () => {
    const { GET } = await import('@/app/api/patients/[id]/timeline/route')
    db.patient.findFirst.mockResolvedValue({ id: 'p1' })
    for (const role of ROLES) {
      state.role = role
      db.invoice.findMany.mockClear()
      expect((await GET(get(), ctx())).status).toBe(200)
      expect(db.invoice.findMany.mock.calls.length > 0, role).toBe(role !== 'LAB_TECH')
    }
  })

  it('search: only what the role can open', async () => {
    const { GET } = await import('@/app/api/search/route')
    for (const role of ROLES) {
      state.role = role
      for (const table of [db.invoice, db.treatment, db.staff]) table.findMany.mockClear()
      db.$queryRaw.mockClear()
      expect((await GET(get('?q=asha'))).status).toBe(200)
      const searched = [db.invoice, db.treatment, db.staff].map(
        (t) => t.findMany.mock.calls.length > 0
      )
      expect(searched, role).toEqual([
        ['ADMIN', 'RECEPTIONIST', 'ACCOUNTANT'].includes(role),
        ['ADMIN', 'DOCTOR'].includes(role),
        role === 'ADMIN',
      ])
      // Nor are the numbers looked up that the role has no use for.
      const numbers = JSON.stringify(db.$queryRaw.mock.calls)
      expect(['`Invoice`', '`Treatment`'].map((table) => numbers.includes(table))).toEqual(
        searched.slice(0, 2)
      )
    }
  })

  it.each([
    ['clinic settings', () => import('@/app/api/settings/clinic/route')],
    ['onboarding', () => import('@/app/api/onboarding/route')],
  ])('%s: the bank account for admins', async (_name, load) => {
    db.hospital.findUnique.mockResolvedValue({ id: 'clinic-1' })
    const GET = (await load()).GET as (req: NextRequest) => Promise<Response>
    for (const role of ROLES) {
      state.role = role
      db.hospital.findUnique.mockClear()
      await GET(get())
      const { select } = db.hospital.findUnique.mock.calls[0][0]
      expect(select.name).toBe(true)
      expect([select.bankAccountNo, select.bankIfsc], role).toEqual(
        role === 'ADMIN' ? [true, true] : [false, false]
      )
    }
  })

  it('an anonymous survey: no patient, and never an address', async () => {
    const { GET } = await import('@/app/api/communications/surveys/[id]/responses/route')
    db.surveyResponse.findMany.mockResolvedValue([{ id: 'r1', patientId: 'p1', answers: '[]' }])
    for (const isAnonymous of [true, false]) {
      db.survey.findFirst.mockResolvedValue({ id: 's1', isAnonymous })
      const body = JSON.stringify(await (await GET(get(), ctx())).json())
      expect(body.includes('"p1"')).toBe(!isAnonymous)
    }
    const [args] = db.surveyResponse.findMany.mock.calls[0] as unknown as [any]
    expect(args.omit).toEqual({ ipAddress: true, userAgent: true })
  })
})

describe('appointments', () => {
  it('a calendar view needs its date', async () => {
    const { GET } = await import('@/app/api/appointments/route')
    for (const view of ['day', 'week', 'month']) {
      expect((await GET(get(`?view=${view}`))).status).toBe(400)
      expect((await GET(get(`?view=${view}&date=2027-01-04`))).status).toBe(200)
    }
  })
})
