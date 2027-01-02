// GET /api/patients/[id]/documents/[documentId]?download=true
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import prisma from '@/tests/__mocks__/prisma'

const h = vi.hoisted(() => ({ get: vi.fn() }))

vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn(async () => ({ error: null, hospitalId: 'h1' })),
}))
vi.mock('@/lib/prisma', () => ({ prisma, default: prisma }))
vi.mock('@/lib/storage', async (importOriginal) => ({
  ...((await importOriginal()) as any),
  getStorage: () => ({ get: h.get }),
}))

import { GET } from '@/app/api/patients/[id]/documents/[documentId]/route'

const download = () =>
  GET(new NextRequest('http://localhost/api/patients/p1/documents/d1?download=true'), {
    params: Promise.resolve({ id: 'p1', documentId: 'd1' }),
  })

function document(originalName: string, fileType = 'image/png') {
  ;(prisma.document.findFirst as any).mockResolvedValue({
    id: 'd1',
    originalName,
    fileType,
    filePath: 'h1/documents/p1/x.png',
  })
}

describe('downloading a patient’s document', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.get.mockResolvedValue({ body: Buffer.from('bytes'), contentType: 'image/png', size: 5 })
  })

  it('works for a name in any script', async () => {
    document('एक्स-रे "1".png')
    const res = await download()
    expect(res.status).toBe(200)
    const disposition = res.headers.get('Content-Disposition')!
    expect(disposition).toMatch(/^attachment; filename="[^"]*"; /)
    expect(decodeURIComponent(disposition.split("filename*=UTF-8''")[1])).toBe('एक्स-रे "1".png')
  })

  it('goes by the stored file’s type, not by the one that was recorded', async () => {
    document('x.png', 'text/html')
    const res = await download()
    expect(res.headers.get('Content-Type')).toBe('image/png')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
  })
})
