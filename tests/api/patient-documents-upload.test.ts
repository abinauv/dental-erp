import { describe, it, expect, vi, beforeEach } from 'vitest'
import prisma from '@/tests/__mocks__/prisma'
import { CONTENT, uploadedFile } from '@/tests/helpers/files'

const mockAuth = vi.hoisted(() => ({
  requireAuthAndRole: vi.fn(),
}))

const mockStorage = vi.hoisted(() => ({
  name: 'local' as const,
  put: vi.fn(),
  get: vi.fn(),
  delete: vi.fn(),
  exists: vi.fn(),
  getSignedUrl: vi.fn(),
}))

vi.mock('@/lib/api-helpers', () => mockAuth)
vi.mock('@/lib/prisma', () => ({ default: prisma }))
vi.mock('@/lib/storage', async (importOriginal) => {
  const actual = (await importOriginal()) as any
  return { ...actual, getStorage: () => mockStorage }
})
vi.mock('path', async (importOriginal) => {
  const actual = (await importOriginal()) as any
  return { ...actual, default: actual }
})
vi.mock('crypto', async (importOriginal) => {
  const actual = (await importOriginal()) as any
  // A uuid-shaped value: the route builds the storage key from randomUUID(), and
  // the key assertions below check it matches /[0-9a-f-]+/ (i.e. a uuid, not the
  // caller's filename).
  return { ...actual, randomUUID: () => 'abcdef12-3456-7890-abcd-ef1234567890' }
})

const mod = await import('@/app/api/patients/[id]/documents/route')

function makeMockFormDataRequest(fields: Record<string, any>) {
  const formData = new Map<string, any>()
  for (const [k, v] of Object.entries(fields)) formData.set(k, v)
  return {
    formData: vi.fn().mockResolvedValue({ get: (key: string) => formData.get(key) ?? null }),
    url: 'http://localhost/api/patients/p1/documents',
  } as any
}

describe('POST /api/patients/[id]/documents', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuth.requireAuthAndRole.mockResolvedValue({
      error: null,
      hospitalId: 'hospital-1',
      session: { user: { id: 'user-1', role: 'ADMIN' } },
      user: { id: 'user-1', name: 'Admin', role: 'ADMIN' },
    })
  })

  it('uploads a document and creates record', async () => {
    ;(prisma.patient.findFirst as any).mockResolvedValue({ id: 'p1', hospitalId: 'hospital-1' })
    ;(prisma.document.create as any).mockResolvedValue({
      id: 'doc-1',
      fileName: 'abcdef12-3456-7890-abcd-ef1234567890.pdf',
      originalName: 'report.pdf',
      documentType: 'REPORT',
    })

    const mockFile = uploadedFile('report.pdf', 'application/pdf', CONTENT.pdf)

    const req = makeMockFormDataRequest({
      file: mockFile,
      documentType: 'REPORT',
      description: 'Blood report',
    })
    const ctx = { params: Promise.resolve({ id: 'p1' }) }
    const res = await mod.POST(req, ctx)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.document.originalName).toBe('report.pdf')
    expect(prisma.document.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          patientId: 'p1',
          hospitalId: 'hospital-1',
          documentType: 'REPORT',
        }),
      })
    )
  })

  it('stores the document under a tenant-prefixed key and records that key', async () => {
    ;(prisma.patient.findFirst as any).mockResolvedValue({ id: 'p1', hospitalId: 'hospital-1' })
    ;(prisma.document.create as any).mockResolvedValue({ id: 'doc-1' })

    const mockFile = uploadedFile('report.pdf', 'application/pdf', CONTENT.pdf)

    await mod.POST(makeMockFormDataRequest({ file: mockFile, documentType: 'REPORT' }), {
      params: Promise.resolve({ id: 'p1' }),
    })

    const [key, body, options] = mockStorage.put.mock.calls[0] as any[]
    expect(key).toMatch(/^hospital-1\/documents\/p1\/[0-9a-f-]+\.pdf$/)
    expect(body).toBeInstanceOf(Buffer)
    expect(options).toEqual({ contentType: 'application/pdf' })

    // Previously "/uploads/hospital-1/documents/p1/...", which only meant
    // anything relative to one particular filesystem layout.
    expect((prisma.document.create as any).mock.calls[0][0].data.filePath).toBe(key)
  })

  it('does not let the uploaded filename shape the stored key', async () => {
    ;(prisma.patient.findFirst as any).mockResolvedValue({ id: 'p1', hospitalId: 'hospital-1' })
    ;(prisma.document.create as any).mockResolvedValue({ id: 'doc-1' })

    const mockFile = uploadedFile('../../../etc/passwd.png', 'image/png', CONTENT.png)

    await mod.POST(makeMockFormDataRequest({ file: mockFile, documentType: 'XRAY' }), {
      params: Promise.resolve({ id: 'p1' }),
    })

    // The stem is a UUID and the extension follows from the content, so nothing
    // from "../../../etc/passwd.png" survives into the key.
    const [key] = mockStorage.put.mock.calls[0] as any[]
    expect(key).toMatch(/^hospital-1\/documents\/p1\/[0-9a-f-]+\.png$/)
  })

  it('goes by what the file holds, not by the type and name the browser sends', async () => {
    ;(prisma.patient.findFirst as any).mockResolvedValue({ id: 'p1', hospitalId: 'hospital-1' })
    ;(prisma.document.create as any).mockResolvedValue({ id: 'doc-1' })

    const res = await mod.POST(
      makeMockFormDataRequest({
        file: uploadedFile('folder/scan.html', 'text/html', CONTENT.png),
        documentType: 'XRAY',
      }),
      { params: Promise.resolve({ id: 'p1' }) }
    )

    expect(res.status).toBe(200)
    const [key, , options] = mockStorage.put.mock.calls[0] as any[]
    expect(key).toMatch(/\.png$/)
    expect(options).toEqual({ contentType: 'image/png' })
    expect((prisma.document.create as any).mock.calls[0][0].data).toMatchObject({
      fileType: 'image/png',
      originalName: 'scan.png',
      fileName: expect.stringMatching(/\.png$/),
    })
  })

  it.each([
    ['a web page', CONTENT.html],
    ['an SVG', CONTENT.svg],
    ['another zip', CONTENT.zip],
    ['an empty file', new Uint8Array()],
  ])('refuses %s sent as a PDF', async (_what, content) => {
    ;(prisma.patient.findFirst as any).mockResolvedValue({ id: 'p1', hospitalId: 'hospital-1' })

    const res = await mod.POST(
      makeMockFormDataRequest({
        file: uploadedFile('report.pdf', 'application/pdf', content),
        documentType: 'REPORT',
      }),
      { params: Promise.resolve({ id: 'p1' }) }
    )

    expect(res.status).toBe(400)
    expect(mockStorage.put).not.toHaveBeenCalled()
    expect(prisma.document.create).not.toHaveBeenCalled()
  })

  it('takes only a treatment of this patient', async () => {
    ;(prisma.patient.findFirst as any).mockResolvedValue({ id: 'p1', hospitalId: 'hospital-1' })
    ;(prisma.document.create as any).mockResolvedValue({ id: 'doc-1' })
    const upload = () =>
      mod.POST(
        makeMockFormDataRequest({
          file: uploadedFile('x.png', 'image/png', CONTENT.png),
          documentType: 'XRAY',
          treatmentId: 't1',
        }),
        { params: Promise.resolve({ id: 'p1' }) }
      )

    ;(prisma.treatment.findFirst as any).mockResolvedValue(null)
    expect((await upload()).status).toBe(404)
    expect(mockStorage.put).not.toHaveBeenCalled()
    expect((prisma.treatment.findFirst as any).mock.calls[0][0].where).toEqual({
      id: 't1',
      hospitalId: 'hospital-1',
      patientId: 'p1',
    })

    ;(prisma.treatment.findFirst as any).mockResolvedValue({ id: 't1' })
    expect((await upload()).status).toBe(200)
    expect((prisma.document.create as any).mock.calls[0][0].data.treatmentId).toBe('t1')
  })

  it('removes the stored file when the database row cannot be written', async () => {
    // Otherwise the bytes survive with nothing pointing at them: invisible in
    // the UI, undeletable through it, and still occupying storage. An invalid
    // documentType is enough to trigger this.
    ;(prisma.patient.findFirst as any).mockResolvedValue({ id: 'p1', hospitalId: 'hospital-1' })
    ;(prisma.document.create as any).mockRejectedValue(new Error('Invalid value for documentType'))

    const mockFile = uploadedFile('report.pdf', 'application/pdf', CONTENT.pdf)

    const res = await mod.POST(
      makeMockFormDataRequest({ file: mockFile, documentType: 'NOT_A_REAL_TYPE' }),
      { params: Promise.resolve({ id: 'p1' }) }
    )

    expect(res.status).toBe(500)
    const [putKey] = mockStorage.put.mock.calls[0] as any[]
    expect(mockStorage.delete).toHaveBeenCalledWith(putKey)
  })

  it('still reports the original failure if the cleanup also fails', async () => {
    ;(prisma.patient.findFirst as any).mockResolvedValue({ id: 'p1', hospitalId: 'hospital-1' })
    ;(prisma.document.create as any).mockRejectedValue(new Error('database is down'))
    mockStorage.delete.mockRejectedValue(new Error('bucket unreachable'))

    const mockFile = uploadedFile('report.pdf', 'application/pdf', CONTENT.pdf)

    const res = await mod.POST(
      makeMockFormDataRequest({ file: mockFile, documentType: 'LAB_REPORT' }),
      { params: Promise.resolve({ id: 'p1' }) }
    )

    expect(res.status).toBe(500)
    // The cause the caller needs is the database error, not the tidy-up.
    expect((await res.json()).error).toContain('database is down')
  })

  it('returns 404 when patient not found', async () => {
    ;(prisma.patient.findFirst as any).mockResolvedValue(null)

    const mockFile = { name: 'x.pdf', type: 'application/pdf', size: 100, arrayBuffer: vi.fn() }
    const req = makeMockFormDataRequest({ file: mockFile, documentType: 'REPORT' })
    const ctx = { params: Promise.resolve({ id: 'p-unknown' }) }
    const res = await mod.POST(req, ctx)
    expect(res.status).toBe(404)
  })

  it('returns 400 when no file provided', async () => {
    ;(prisma.patient.findFirst as any).mockResolvedValue({ id: 'p1', hospitalId: 'hospital-1' })

    const req = makeMockFormDataRequest({ documentType: 'REPORT' })
    const ctx = { params: Promise.resolve({ id: 'p1' }) }
    const res = await mod.POST(req, ctx)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toContain('No file')
  })

  it('returns 400 when documentType missing', async () => {
    ;(prisma.patient.findFirst as any).mockResolvedValue({ id: 'p1', hospitalId: 'hospital-1' })
    const mockFile = uploadedFile('x.pdf', 'application/pdf', CONTENT.pdf)

    const req = makeMockFormDataRequest({ file: mockFile })
    const ctx = { params: Promise.resolve({ id: 'p1' }) }
    const res = await mod.POST(req, ctx)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toContain('Document type')
  })

  it('returns 400 for disallowed file type', async () => {
    ;(prisma.patient.findFirst as any).mockResolvedValue({ id: 'p1', hospitalId: 'hospital-1' })
    const mockFile = uploadedFile('notes.zip', 'application/zip', CONTENT.zip)

    const req = makeMockFormDataRequest({ file: mockFile, documentType: 'REPORT' })
    const ctx = { params: Promise.resolve({ id: 'p1' }) }
    const res = await mod.POST(req, ctx)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toContain('not allowed')
  })

  it('returns 400 for oversized file (>10MB)', async () => {
    ;(prisma.patient.findFirst as any).mockResolvedValue({ id: 'p1', hospitalId: 'hospital-1' })
    const mockFile = {
      name: 'big.pdf',
      type: 'application/pdf',
      size: 11 * 1024 * 1024,
      arrayBuffer: vi.fn(),
    }

    const req = makeMockFormDataRequest({ file: mockFile, documentType: 'REPORT' })
    const ctx = { params: Promise.resolve({ id: 'p1' }) }
    const res = await mod.POST(req, ctx)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toContain('10MB')
  })

  it('returns 401 when not authenticated', async () => {
    mockAuth.requireAuthAndRole.mockResolvedValue({
      error: Response.json({ error: 'Unauthorized' }, { status: 401 }),
      hospitalId: null,
      user: null,
    })

    const req = makeMockFormDataRequest({})
    const ctx = { params: Promise.resolve({ id: 'p1' }) }
    const res = await mod.POST(req, ctx)
    expect(res.status).toBe(401)
  })
})
