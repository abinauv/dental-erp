// A staff member's papers (contracts, ID proofs): listed for admins and for the
// person they're about, and stored as what the file really is.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import prisma from '@/tests/__mocks__/prisma'
import { CONTENT, uploadedFile } from '@/tests/helpers/files'

const mockAuth = vi.hoisted(() => ({ requireAuthAndRole: vi.fn() }))
const mockStorage = vi.hoisted(() => ({ put: vi.fn(), delete: vi.fn() }))

vi.mock('@/lib/api-helpers', () => mockAuth)
vi.mock('@/lib/prisma', () => ({ prisma, default: prisma }))
vi.mock('@/lib/storage', async (importOriginal) => ({
  ...((await importOriginal()) as any),
  getStorage: () => mockStorage,
}))

import { GET, POST } from '@/app/api/staff/[id]/documents/route'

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

describe('POST /api/staff/[id]/documents', () => {
  const upload = (file: unknown) =>
    POST(
      {
        formData: async () => ({ get: (key: string) => (key === 'file' ? file : null) }),
      } as any,
      ctx
    )

  it('goes by what the file holds, not by the type and name the browser sends', async () => {
    ;(prisma.staffDocument.create as any).mockResolvedValue({ id: 'd1' })
    const res = await upload(uploadedFile('contract.html', 'text/html', CONTENT.docx))

    expect(res.status).toBe(200)
    const [key, body, { contentType }] = mockStorage.put.mock.calls[0]
    expect(key).toMatch(/^h1\/staff\/s1\/[0-9a-f-]{36}\.docx$/)
    expect(Buffer.from(CONTENT.docx).equals(body)).toBe(true)
    expect(contentType).toContain('wordprocessingml')
    expect((prisma.staffDocument.create as any).mock.calls[0][0].data).toMatchObject({
      staffId: 's1',
      hospitalId: 'h1',
      originalName: 'contract.docx',
      fileType: contentType,
      filePath: key,
    })
  })

  it.each([
    ['a web page', CONTENT.html],
    ['an SVG', CONTENT.svg],
    ['another zip', CONTENT.zip],
  ])('refuses %s sent as a PDF', async (_what, content) => {
    const res = await upload(uploadedFile('contract.pdf', 'application/pdf', content))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('not allowed')
    expect(mockStorage.put).not.toHaveBeenCalled()
  })

  it('refuses a file over 10 MB without reading it', async () => {
    const file = {
      ...uploadedFile('contract.pdf', 'application/pdf', CONTENT.pdf, 11 * 1024 * 1024),
      arrayBuffer: vi.fn(),
    }
    const res = await upload(file)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('10MB')
    expect(file.arrayBuffer).not.toHaveBeenCalled()
  })
})
