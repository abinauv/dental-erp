// A web session says who is asking. The session cookie caches the user for
// minutes, so what they may do is read from the database on every request.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ getSession: vi.fn(), findUnique: vi.fn() }))

vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: h.getSession } } }))
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findUnique: h.findUnique } } }))

import { getAuthenticatedHospital, requireAuthAndRole } from '@/lib/api-helpers'

const savedUser = {
  role: 'ADMIN',
  hospitalId: 'h1',
  isHospitalAdmin: true,
  isActive: true,
  mustChangePassword: false,
  hospital: { isActive: true },
}

describe('a web session', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.getSession.mockResolvedValue({
      user: {
        id: 'u1',
        email: 'a@clinic.test',
        name: 'A',
        role: 'ADMIN',
        hospitalId: 'h1',
        isHospitalAdmin: true,
        staffId: 's1',
      },
    })
    h.findUnique.mockResolvedValue(savedUser)
  })

  it('gives the user as the rest of the app expects them', async () => {
    const { error, user, hospitalId } = await getAuthenticatedHospital()
    expect(error).toBeNull()
    expect(hospitalId).toBe('h1')
    expect(user).toEqual({
      id: 'u1',
      email: 'a@clinic.test',
      name: 'A',
      role: 'ADMIN',
      staffId: 's1',
      hospitalId: 'h1',
      isHospitalAdmin: true,
    })
    expect(h.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'u1' } }))
  })

  it('follows a change of role at once', async () => {
    h.findUnique.mockResolvedValue({ ...savedUser, role: 'RECEPTIONIST', isHospitalAdmin: false })
    expect((await requireAuthAndRole(['ADMIN'])).error?.status).toBe(403)
    expect((await requireAuthAndRole(['RECEPTIONIST'])).user).toMatchObject({
      role: 'RECEPTIONIST',
      isHospitalAdmin: false,
    })
  })

  it('follows a move to another clinic at once', async () => {
    h.findUnique.mockResolvedValue({ ...savedUser, hospitalId: 'h2' })
    const { user, hospitalId } = await requireAuthAndRole()
    expect(hospitalId).toBe('h2')
    expect(user?.hospitalId).toBe('h2')
  })

  it('ends when the account or its clinic is deactivated or gone', async () => {
    const closed = { ...savedUser, hospital: { isActive: false } }
    for (const user of [{ ...savedUser, isActive: false }, closed, null]) {
      h.findUnique.mockResolvedValue(user)
      const result = await requireAuthAndRole()
      expect(result.error?.status).toBe(401)
      expect(result.hospitalId).toBeNull()
    }
  })
})
