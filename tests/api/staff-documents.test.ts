// A staff member's papers (contracts, ID proofs): listed for admins and for the
// person they're about.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import prisma from '@/tests/__mocks__/prisma'

const mockAuth = vi.hoisted(() => ({ requireAuthAndRole: vi.fn() }))
const mockStorage = vi.hoisted(() => ({ put: vi.fn(), delete: vi.fn() }))

vi.mock('@/lib/api-helpers', () => mockAuth)
vi.mock('@/lib/prisma', () => ({ prisma, default: prisma }))
vi.mock('@/lib/storage', async (importOriginal) => ({
  ...((await importOriginal()) as any),
  getStorage: () => mockStorage,
}))

import { GET } from '@/app/api/staff/[id]/documents/route'

const ctx = { params: Promise.resolve({ id: 's1' }) }
const signedInAs = (role: string, staffId?: string) =>
  mockAuth.requireAuthAndRole.mockResolvedValue({
    error: null,
    hospitalId: 'h1',
    user: { id: 'u1', role, staffId },
  })

beforeEach(() => {
  vi.clearAllMocks()
  mockStorage.put.mockResolvedValue(undefined)
  mockStorage.delete.mockResolvedValue(undefined)
  ;(prisma.staff.findFirst as any).mockResolvedValue({ id: 's1' })
  signedInAs('ADMIN')
})

describe('GET /api/staff/[id]/documents', () => {
  beforeEach(() => {
    ;(prisma.staffDocument.findMany as any).mockResolvedValue([{ id: 'd1' }])
  })

  it('lists them for an admin and for the person themself', async () => {
    for (const [role, staffId] of [
      ['ADMIN', undefined],
      ['RECEPTIONIST', 's1'],
    ] as const) {
      signedInAs(role, staffId)
      expect((await GET({} as any, ctx)).status).toBe(200)
    }
  })

  it('refuses everyone else, before looking anything up', async () => {
    for (const [role, staffId] of [
      ['DOCTOR', 's2'],
      ['ACCOUNTANT', undefined],
    ] as const) {
      signedInAs(role, staffId)
      expect((await GET({} as any, ctx)).status).toBe(403)
    }
    expect(prisma.staff.findFirst).not.toHaveBeenCalled()
    expect(prisma.staffDocument.findMany).not.toHaveBeenCalled()
  })
})
