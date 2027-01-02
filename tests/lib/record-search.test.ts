import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))

import { prisma } from '@/lib/prisma'
import { numberMatches, patientMatches, SEARCH_ID_LIMIT } from '@/lib/record-search'

const ids = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `id${i}` }))

describe('record search', () => {
  beforeEach(() => vi.clearAllMocks())

  it('finds records by the patients that match, in the clinic only', async () => {
    vi.mocked(prisma.patient.findMany).mockResolvedValue(ids(2) as any)
    expect(await patientMatches('h1', 'asha', ['firstName', 'phone'])).toEqual({
      patientId: { in: ['id0', 'id1'] },
    })
    expect(prisma.patient.findMany).toHaveBeenCalledWith({
      where: {
        hospitalId: 'h1',
        OR: [{ firstName: { contains: 'asha' } }, { phone: { contains: 'asha' } }],
      },
      select: { id: true },
      take: SEARCH_ID_LIMIT + 1,
    })
  })

  it('leaves it to the database when very many patients match', async () => {
    vi.mocked(prisma.patient.findMany).mockResolvedValue(ids(SEARCH_ID_LIMIT + 1) as any)
    expect(await patientMatches('h1', 'a', ['firstName', 'lastName'])).toEqual({
      patient: { OR: [{ firstName: { contains: 'a' } }, { lastName: { contains: 'a' } }] },
    })
  })

  it('finds records by number, passing the text as a value and never as SQL', async () => {
    const typed = 'x%" OR 1=1'
    vi.mocked(prisma.$queryRaw).mockResolvedValue(ids(1))
    expect(await numberMatches('Invoice', 'h1', typed)).toEqual({ id: { in: ['id0'] } })
    const [text, ...values] = vi.mocked(prisma.$queryRaw).mock.calls[0] as unknown as [
      string[],
      ...unknown[],
    ]
    expect(text.join('?')).not.toContain('1=1')
    expect(values).toContain(typed)
    expect(values).toContain('h1')
  })

  it('leaves it to the database when very many numbers match', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue(ids(SEARCH_ID_LIMIT + 1))
    expect(await numberMatches('Appointment', 'h1', 'APT')).toEqual({
      appointmentNo: { contains: 'APT' },
    })
  })

  it('matches nothing when nothing matches', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([])
    vi.mocked(prisma.patient.findMany).mockResolvedValue([])
    expect(await numberMatches('Treatment', 'h1', 'zzz')).toEqual({ id: { in: [] } })
    expect(await patientMatches('h1', 'zzz', ['phone'])).toEqual({ patientId: { in: [] } })
  })
})
