import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn(async () => ({ error: null, hospitalId: 'clinic-1', user: {} })),
}))

const table = vi.hoisted(() => ({
  findMany: vi.fn(),
  findFirst: vi.fn(),
  create: vi.fn(),
  updateMany: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: { insuranceProviderMaster: table } }))

import { GET as list, POST } from '@/app/api/insurance-providers/route'
import { GET, PUT } from '@/app/api/insurance-providers/[id]/route'

const row = { id: 'i1', name: 'Insurer', portalUsername: 'clinic', portalPassword: 'a-secret' }
const ctx = { params: Promise.resolve({ id: 'i1' }) }
const request = (method = 'GET', body?: unknown) =>
  new NextRequest('http://localhost/api/insurance-providers', {
    method,
    ...(body !== undefined && { body: JSON.stringify(body) }),
  })

describe('the saved insurer portal password', () => {
  beforeEach(() => {
    table.findMany.mockResolvedValue([row, { ...row, id: 'i2', portalPassword: null }])
    table.findFirst.mockResolvedValue(row)
    table.create.mockResolvedValue(row)
    table.updateMany.mockResolvedValue({ count: 1 })
  })

  it('stays on the server; the reply says whether there is one', async () => {
    const replies = [
      await (await list(request())).json(),
      await (await GET(request(), ctx)).json(),
      await (await POST(request('POST', row))).json(),
    ]
    expect(JSON.stringify(replies)).not.toContain('a-secret')
    expect(JSON.stringify(replies)).not.toContain('"portalPassword"')
    expect(replies[0].map((p: any) => p.hasPortalPassword)).toEqual([true, false])
    expect(replies[1]).toMatchObject({ portalUsername: 'clinic', hasPortalPassword: true })
  })

  const saved = () => table.updateMany.mock.calls[0][0].data

  it('is kept when the form’s field is left blank', async () => {
    await PUT(request('PUT', { name: 'New name', portalPassword: '' }), ctx)
    expect(saved()).toEqual({ name: 'New name' })
  })

  it('is replaced by a new one, and removed with null', async () => {
    await PUT(request('PUT', { portalPassword: ' new ' }), ctx)
    expect(saved()).toEqual({ portalPassword: 'new' })
    table.updateMany.mockClear()
    await PUT(request('PUT', { portalPassword: null }), ctx)
    expect(saved()).toEqual({ portalPassword: null })
  })
})
