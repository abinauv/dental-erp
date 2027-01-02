// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest'
import prisma from '@/tests/__mocks__/prisma'

const auth = vi.hoisted(() => ({ role: 'DOCTOR' }))
// As the real one: a role that isn't on the list gets 403.
vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn(async (roles?: string[]) =>
    !auth.role || (roles && !roles.includes(auth.role))
      ? { error: Response.json({}, { status: auth.role ? 403 : 401 }), hospitalId: null }
      : { error: null, user: { id: 'u1', role: auth.role }, hospitalId: 'h1' }
  ),
  checkPatientLimit: vi.fn(async () => ({ allowed: true })),
}))
vi.mock('@/lib/prisma', () => ({ prisma, default: prisma }))

const { GET, PUT } = await import('@/app/api/patients/[id]/allergies/route')
const { POST } = await import('@/app/api/patients/route')

const ctx = { params: Promise.resolve({ id: 'p1' }) }
const asked = '2027-01-05T09:30:00.000Z'
const penicillin = {
  hasAllergies: true,
  drugAllergies: 'Penicillin',
  foodAllergies: null,
  materialAllergies: null,
  allergiesAskedAt: new Date(asked),
}
const recorded = (medicalHistory) =>
  prisma.patient.findFirst.mockResolvedValue({ id: 'p1', medicalHistory })
const put = (body) =>
  PUT(new Request('http://localhost/x', { method: 'PUT', body: JSON.stringify(body) }), ctx)

beforeEach(() => {
  auth.role = 'DOCTOR'
  prisma.medicalHistory.upsert.mockImplementation(async ({ create }) => create)
  prisma.patient.update.mockResolvedValue({})
})

describe('GET /api/patients/[id]/allergies', () => {
  it('sends what is recorded, for a patient of this clinic', async () => {
    recorded(penicillin)
    const res = await GET(new Request('http://localhost/x'), ctx)
    expect(await res.json()).toEqual({
      allergies: {
        status: 'ALLERGIC',
        drug: 'Penicillin',
        material: null,
        food: null,
        askedAt: asked,
      },
      infections: { hepatitis: false, hepatitisType: null, hiv: false },
      canEdit: true,
    })
    expect(prisma.patient.findFirst.mock.calls[0][0].where).toEqual({ id: 'p1', hospitalId: 'h1' })
  })

  it('says "not recorded" for a patient without a history', async () => {
    recorded(null)
    const body = await (await GET(new Request('http://localhost/x'), ctx)).json()
    expect(body.allergies.status).toBe('NOT_RECORDED')
  })

  it.each([
    ['ADMIN', 200, true],
    ['DOCTOR', 200, true],
    ['RECEPTIONIST', 200, true],
    ['LAB_TECH', 200, false],
    ['ACCOUNTANT', 403, undefined],
  ])('answers %s with %i, may change them: %s', async (role, status, canEdit) => {
    recorded(penicillin)
    auth.role = role
    const res = await GET(new Request('http://localhost/x'), ctx)
    expect(res.status).toBe(status)
    const body = await res.json()
    expect(body.canEdit).toBe(canEdit)
    if (status === 403) {
      expect(body).not.toHaveProperty('allergies')
      expect(body).not.toHaveProperty('infections')
      expect(prisma.patient.findFirst).not.toHaveBeenCalled()
    }
    const saved = await put({ allergies: { status: 'NONE_KNOWN' }, askedAt: asked })
    expect(saved.status).toBe(canEdit ? 200 : 403)
  })

  it('sends the infection risks, and nothing else of the history', async () => {
    recorded({ ...penicillin, hasHepatitis: true, hepatitisType: 'B', hasHiv: false })
    auth.role = 'LAB_TECH'
    const body = await (await GET(new Request('http://localhost/x'), ctx)).json()
    expect(body.infections).toEqual({ hepatitis: true, hepatitisType: 'B', hiv: false })
    const { select } = prisma.patient.findFirst.mock.calls[0][0].select.medicalHistory
    expect(Object.keys(select).sort()).toEqual([
      'allergiesAskedAt',
      'drugAllergies',
      'foodAllergies',
      'hasAllergies',
      'hasHepatitis',
      'hasHiv',
      'hepatitisType',
      'materialAllergies',
    ])
  })

  it('fails loudly: no answer that could pass for "none"', async () => {
    prisma.patient.findFirst.mockResolvedValueOnce(null)
    expect((await GET(new Request('http://localhost/x'), ctx)).status).toBe(404)
    prisma.patient.findFirst.mockRejectedValueOnce(new Error('database away'))
    const res = await GET(new Request('http://localhost/x'), ctx)
    expect(res.status).toBe(500)
    expect((await res.json()).allergies).toBeUndefined()
  })
})

describe('PUT /api/patients/[id]/allergies', () => {
  it('records the substance, and the date', async () => {
    recorded(null)
    const res = await put({
      allergies: { status: 'ALLERGIC', material: 'Latex' },
      askedAt: null,
    })
    expect(res.status).toBe(200)
    const { where, create, update } = prisma.medicalHistory.upsert.mock.calls[0][0]
    expect(where).toEqual({ patientId: 'p1' })
    expect(create).toEqual({ patientId: 'p1', ...update })
    expect(update).toEqual({
      hasAllergies: true,
      drugAllergies: null,
      foodAllergies: null,
      materialAllergies: 'Latex',
      allergiesAskedAt: expect.any(Date),
    })
    expect((await res.json()).allergies).toMatchObject({ status: 'ALLERGIC', material: 'Latex' })
  })

  it('touches only the allergies of an existing history', async () => {
    recorded(penicillin)
    await put({ allergies: { status: 'NONE_KNOWN' }, askedAt: asked })
    expect(Object.keys(prisma.medicalHistory.upsert.mock.calls[0][0].update).sort()).toEqual([
      'allergiesAskedAt',
      'drugAllergies',
      'foodAllergies',
      'hasAllergies',
      'materialAllergies',
    ])
  })

  it('wants the substance', async () => {
    recorded(null)
    const res = await put({ allergies: { status: 'ALLERGIC', drug: 'none' }, askedAt: null })
    expect(res.status).toBe(400)
    expect(prisma.medicalHistory.upsert).not.toHaveBeenCalled()
    expect((await put({ askedAt: null })).status).toBe(400)
    expect((await PUT(new Request('http://localhost/x', { method: 'PUT' }), ctx)).status).toBe(400)
  })

  it('does not overwrite what somebody else recorded in the meantime', async () => {
    recorded(penicillin)
    const res = await put({ allergies: { status: 'NONE_KNOWN' }, askedAt: null })
    expect(res.status).toBe(409)
    expect((await res.json()).allergies).toMatchObject({ status: 'ALLERGIC', drug: 'Penicillin' })
    expect(prisma.medicalHistory.upsert).not.toHaveBeenCalled()
  })

  it('leaves another clinic’s patient alone', async () => {
    prisma.patient.findFirst.mockResolvedValueOnce(null)
    expect((await put({ allergies: { status: 'NONE_KNOWN' }, askedAt: null })).status).toBe(404)
    expect(prisma.medicalHistory.upsert).not.toHaveBeenCalled()
    expect(prisma.patient.update).not.toHaveBeenCalled()
  })
})

describe('POST /api/patients with allergies', () => {
  const create = async (body) => {
    prisma.patient.findFirst.mockResolvedValue(null)
    prisma.patient.create.mockResolvedValue({ id: 'p2' })
    const res = await POST(
      new Request('http://localhost/api/patients', {
        method: 'POST',
        body: JSON.stringify({ firstName: 'Kavya', lastName: 'I', phone: '1', ...body }),
      })
    )
    return { res, history: prisma.patient.create.mock.calls[0]?.[0].data.medicalHistory }
  }

  it('records what the patient answered', async () => {
    const { res, history } = await create({ allergies: { status: 'ALLERGIC', drug: 'Aspirin' } })
    expect(res.status).toBe(201)
    expect(history.create).toMatchObject({ hasAllergies: true, drugAllergies: 'Aspirin' })
    expect(history.create.allergiesAskedAt).toBeInstanceOf(Date)
  })

  it('leaves nothing behind when nobody asked', async () => {
    expect((await create({ allergies: { status: 'NOT_RECORDED' } })).history).toBeUndefined()
  })

  it('keeps a medical history that comes with it', async () => {
    const { history } = await create({
      medicalHistory: { hasDiabetes: true, hasAllergies: true },
      allergies: { status: 'NOT_RECORDED' },
    })
    expect(history.create).toEqual({ hasDiabetes: true, hasAllergies: true })
  })

  it('takes them only from those who ask the patient', async () => {
    for (const role of ['LAB_TECH', 'ACCOUNTANT']) {
      auth.role = role
      const { res, history } = await create({ allergies: { status: 'NONE_KNOWN' } })
      expect(res.status).toBe(403)
      expect(history).toBeUndefined()
      expect((await create({})).res.status).toBe(201)
      prisma.patient.create.mockClear()
    }
  })

  it('refuses an allergy without a substance', async () => {
    const { res, history } = await create({ allergies: { status: 'ALLERGIC' } })
    expect(res.status).toBe(400)
    expect(history).toBeUndefined()
  })
})
