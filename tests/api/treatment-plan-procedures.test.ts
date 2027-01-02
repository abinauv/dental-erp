import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: vi.fn(async () => {
    const user = { id: 'u1', role: 'ADMIN' }
    return { error: null, hospitalId: 'h1', user, session: { user } }
  }),
}))
const db = vi.hoisted(() => ({
  patient: { findFirst: vi.fn(async () => ({ id: 'p1' })) },
  procedure: { findMany: vi.fn() },
  treatmentPlan: { findFirst: vi.fn(), create: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ default: db, prisma: db }))

import { POST as createPlan } from '@/app/api/treatment-plans/route'

const request = (body: unknown) =>
  new NextRequest('http://localhost/api/x', { method: 'POST', body: JSON.stringify(body) })

describe('a new treatment plan', () => {
  it('can have the same procedure for several teeth, but none the clinic lacks', async () => {
    db.procedure.findMany.mockResolvedValue([{ id: 'filling', basePrice: 1, defaultDuration: 1 }])
    db.treatmentPlan.create.mockResolvedValue({ id: 't1' })
    const plan = (...procedureIds: string[]) =>
      createPlan(
        request({
          patientId: 'p1',
          title: 'Plan',
          items: procedureIds.map((procedureId) => ({ procedureId })),
        })
      )
    expect((await plan('filling', 'filling')).status).toBe(201)
    expect((await plan('filling', 'unknown')).status).toBe(404)
  })
})
