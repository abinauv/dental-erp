import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mobile Bearer tokens are JWTs and can't be revoked, so a token only says who
// is asking: whether they and their clinic are still active, and what they may
// do, is read from the database on every request.

const mockHeaders = vi.hoisted(() => ({ value: new Headers() }))
const mockFindUnique = vi.hoisted(() => vi.fn())
const mockJwtVerify = vi.hoisted(() => vi.fn())

vi.mock('next/headers', () => ({ headers: async () => mockHeaders.value }))
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: vi.fn().mockResolvedValue(null) } } }))
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findUnique: mockFindUnique } } }))
// Signature checking is jose's job; these tests cover what happens after it.
vi.mock('jose', () => ({ jwtVerify: mockJwtVerify }))

const { getAuthenticatedHospital } = await import('@/lib/api-helpers')

function bearer(claims: Record<string, unknown> = {}) {
  mockHeaders.value = new Headers({ authorization: 'Bearer a.valid.jwt' })
  mockJwtVerify.mockResolvedValue({
    payload: {
      sub: 'user-1',
      aud: 'mobile',
      role: 'DOCTOR',
      hospitalId: 'h1',
      email: 'd@clinic.test',
      staffId: 'staff-1',
      ...claims,
    },
  })
}

const savedUser = {
  email: 'd@clinic.test',
  name: 'Dr. D',
  role: 'DOCTOR',
  hospitalId: 'h1',
  isHospitalAdmin: false,
  isActive: true,
  mustChangePassword: false,
  hospital: { isActive: true },
}

describe('getAuthenticatedHospital with a mobile Bearer token', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('accepts a valid token for an active user in an active clinic', async () => {
    bearer()
    mockFindUnique.mockResolvedValue(savedUser)

    const result = await getAuthenticatedHospital()

    expect(result.error).toBeNull()
    expect(result.hospitalId).toBe('h1')
    expect(result.user).toMatchObject({ id: 'user-1', role: 'DOCTOR', staffId: 'staff-1' })
    expect(mockFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'user-1' } })
    )
  })

  it('takes role, clinic and name from the database, not from the token', async () => {
    bearer({ role: 'ADMIN', hospitalId: 'h-old', isHospitalAdmin: true, name: 'Old name' })
    mockFindUnique.mockResolvedValue({ ...savedUser, role: 'RECEPTIONIST', hospitalId: 'h-new' })

    const result = await getAuthenticatedHospital()

    expect(result.hospitalId).toBe('h-new')
    expect(result.user).toMatchObject({
      role: 'RECEPTIONIST',
      hospitalId: 'h-new',
      isHospitalAdmin: false,
      name: 'Dr. D',
    })
  })

  it('accepts a token from before tokens named an audience', async () => {
    bearer({ aud: undefined })
    mockFindUnique.mockResolvedValue(savedUser)
    expect((await getAuthenticatedHospital()).error).toBeNull()
  })

  it('rejects a token made for something else', async () => {
    bearer({ aud: 'patient-portal' })
    mockFindUnique.mockResolvedValue(savedUser)

    expect((await getAuthenticatedHospital()).error?.status).toBe(401)
  })

  it.each([undefined, '', 5, { not: '' }])('rejects a token whose subject is %j', async (sub) => {
    bearer({ sub })
    // Whatever a lookup with such an id would find.
    mockFindUnique.mockResolvedValue(savedUser)

    expect((await getAuthenticatedHospital()).error?.status).toBe(401)
  })

  it('rejects a still-valid token once the user is deactivated', async () => {
    bearer()
    mockFindUnique.mockResolvedValue({ ...savedUser, isActive: false })

    const result = await getAuthenticatedHospital()

    expect(result.user).toBeNull()
    expect(result.error?.status).toBe(401)
  })

  it('rejects a still-valid token once the clinic is deactivated', async () => {
    bearer()
    mockFindUnique.mockResolvedValue({ ...savedUser, hospital: { isActive: false } })

    expect((await getAuthenticatedHospital()).error?.status).toBe(401)
  })

  it('rejects a token for a user that no longer exists', async () => {
    bearer({ sub: 'gone' })
    mockFindUnique.mockResolvedValue(null)

    expect((await getAuthenticatedHospital()).error?.status).toBe(401)
  })

  it('rejects a token whose signature does not verify, without a lookup', async () => {
    mockHeaders.value = new Headers({ authorization: 'Bearer forged' })
    mockJwtVerify.mockRejectedValue(new Error('signature verification failed'))

    expect((await getAuthenticatedHospital()).error?.status).toBe(401)
    expect(mockFindUnique).not.toHaveBeenCalled()
  })
})
