import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const state = vi.hoisted(() => ({ role: 'ADMIN' }))
vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn(async () => {
    const user = { id: 'u1', role: state.role }
    return { error: null, hospitalId: 'h1', user, session: { user } }
  }),
}))
const db = vi.hoisted(() => ({
  patient: { findFirst: vi.fn(), update: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ default: db, prisma: db }))

import { PUT as editPatient } from '@/app/api/patients/[id]/route'

const request = (body: unknown) =>
  new NextRequest('http://localhost/api/x', { method: 'PUT', body: JSON.stringify(body) })

beforeEach(() => {
  db.patient.findFirst.mockResolvedValue({ id: 'p1' })
  db.patient.update.mockReset().mockResolvedValue({ id: 'p1' })
})

describe('editing a patient', () => {
  const edit = {
    firstName: 'A',
    lastName: 'B',
    aadharNumber: '999988887777',
    age: 41,
    referredBy: 'Dr. Rao',
  }
  const save = async (role: string) => {
    state.role = role
    await editPatient(request(edit), { params: Promise.resolve({ id: 'p1' }) })
    return db.patient.update.mock.calls[0][0].data
  }

  it('saves the ID number, the age and who referred them', async () => {
    expect(await save('RECEPTIONIST')).toMatchObject(edit)
  })

  it('leaves the ID number alone for a role that is not shown it', async () => {
    const data = await save('DOCTOR')
    expect(data).toMatchObject({ age: 41, referredBy: 'Dr. Rao' })
    expect(data).not.toHaveProperty('aadharNumber')
  })
})
