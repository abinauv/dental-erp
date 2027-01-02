import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import prisma from '@/tests/__mocks__/prisma'

/**
 * The import's check step and the import itself, on the text of a file. They
 * read the file separately, so what the first shows has to be what the second
 * saves.
 */
const mockAuth = vi.hoisted(() => ({ requireAuthAndRole: vi.fn() }))
const mockStorage = vi.hoisted(() => ({ get: vi.fn() }))

vi.mock('@/lib/api-helpers', () => mockAuth)
vi.mock('@/lib/prisma', () => ({ prisma, default: prisma }))
vi.mock('@/lib/storage', async (importOriginal) => ({
  ...((await importOriginal()) as object),
  getStorage: () => mockStorage,
}))

const check = await import('@/app/api/data-import/validate/route')
const commit = await import('@/app/api/data-import/commit/route')

const mapping = { Name: 'firstName', Last: 'lastName', Phone: 'phone', Born: 'dateOfBirth' }
const post = (route: { POST: (req: any) => Promise<Response> }) =>
  route
    .POST(
      new Request('http://localhost/api/data-import', {
        method: 'POST',
        body: JSON.stringify({ jobId: 'job-1', mapping }),
      })
    )
    .then((res) => res.json())

/** What both steps make of a file with these patients. */
async function importFile(country: string, lines: string[]) {
  const file = ['Name,Last,Phone,Born', ...lines].join('\r\n')
  mockStorage.get.mockResolvedValue({ body: Buffer.from(file), size: file.length })
  ;(prisma.hospital.findUnique as any).mockResolvedValue({ country })
  const checked = await post(check)
  const result = await post(commit)
  expect(result).toMatchObject({ success: true, imported: lines.length })

  const created = [
    ...(prisma.patient.create as any).mock.calls.map(([arg]: any) => arg.data),
    ...(prisma.patient.createMany as any).mock.calls.flatMap(([arg]: any) => arg.data),
  ]
  const day = (date: Date | string | null | undefined) =>
    date ? new Date(date).toISOString().slice(0, 10) : null
  const saved = created.map((p: any) => ({ phone: p.phone, born: day(p.dateOfBirth) }))
  expect(
    checked.transformedPreview.map((p: any) => ({ phone: p.phone, born: day(p.dateOfBirth) }))
  ).toEqual(saved)
  return {
    born: saved.map((p) => p.born),
    phones: saved.map((p) => p.phone),
    warnings: checked.errors.filter((e: any) => e.field === 'dateOfBirth'),
  }
}

afterEach(() => {
  vi.useRealTimers()
})

beforeEach(() => {
  vi.resetAllMocks()
  mockAuth.requireAuthAndRole.mockResolvedValue({
    error: null,
    hospitalId: 'hospital-1',
    session: { user: { id: 'user-1', role: 'ADMIN' } },
  })
  ;(prisma.dataImportJob.findFirst as any).mockResolvedValue({
    id: 'job-1',
    hospitalId: 'hospital-1',
    entityType: 'patients',
    filePath: 'hospital-1/imports/test.csv',
    fileType: 'csv',
    fileName: 'test.csv',
  })
  ;(prisma.patient.findMany as any).mockResolvedValue([])
  ;(prisma.$transaction as any).mockImplementation((work: any) => work(prisma))
})

describe('importing dates and phone numbers from a CSV file', () => {
  it('reads the whole column as its clear dates show, whatever the country', async () => {
    for (const country of ['IN', 'US']) {
      vi.mocked(prisma.patient.create).mockClear()
      vi.mocked(prisma.patient.createMany).mockClear()
      const { born, phones, warnings } = await importFile(country, [
        'Asha,Rao,0442345678,03-04-1980',
        'Ravi,Iyer,+919876543210,25-04-1980',
      ])
      expect(born).toEqual(['1980-04-03', '1980-04-25'])
      expect(phones).toEqual(['0442345678', '+919876543210'])
      expect(warnings).toEqual([])
    }
  })

  it('reads a month-first file as month-first', async () => {
    const { born, warnings } = await importFile('IN', [
      'Ann,Lee,5550100001,03/04/1980',
      'Bob,Ray,5550100002,03/14/1980 00:00',
    ])
    expect(born).toEqual(['1980-03-04', '1980-03-14'])
    expect(warnings).toEqual([])
  })

  it.each([
    ['IN', '1980-04-03', '3 April 1980'],
    ['US', '1980-03-04', '4 March 1980'],
  ])('goes by the country (%s) if nothing is clear, and says so', async (country, day, shown) => {
    const { born, warnings } = await importFile(country, [
      'Ann,Lee,5550100001,1975-01-31',
      'Bob,Ray,5550100002,03-04-1980',
    ])
    expect(born).toEqual(['1975-01-31', day])
    expect(warnings).toEqual([
      expect.objectContaining({
        row: 2,
        field: 'dateOfBirth',
        value: '03-04-1980',
        severity: 'warning',
        message: expect.stringContaining(`03-04-1980 is ${shown}`),
      }),
    ])
  })

  it('puts a two-digit birth year in the past, and refuses a birth date in the future', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-02T09:00:00Z') })
    const { born, warnings } = await importFile('IN', [
      'Asha,Rao,9000000001,25-04-49',
      'Ravi,Iyer,9000000002,03-04-27',
      'Mina,Das,9000000003,03-04-2049',
    ])
    expect(born).toEqual(['1949-04-25', '1927-04-03', null])
    expect(warnings).toEqual([
      expect.objectContaining({
        row: 3,
        field: 'dateOfBirth',
        value: '03-04-2049',
        severity: 'warning',
        message: '"03-04-2049" is in the future',
      }),
    ])
  })
})
