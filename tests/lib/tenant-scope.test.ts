import { describe, it, expect } from 'vitest'
import { runAsAuditActor } from '@/lib/audit-context'
import { tenantScopeExtension } from '@/lib/tenant-scope'

async function call(handler: any, params: any) {
  return await handler(params)
}

describe('tenant-scope extension', () => {
  it('adds hospitalId to where for clinic-owned models', async () => {
    const ext = tenantScopeExtension()
    const handler = ext.query.$allOperations.$allOperations
    await runAsAuditActor({ hospitalId: 'h1' }, async () => {
      const seen: any[] = []
      const result = await call(handler, {
        model: 'Patient',
        operation: 'findMany',
        args: { where: { status: 'ACTIVE' } },
        query: async (args: any) => {
          seen.push(args)
          return args
        },
      })
      expect(result.where).toMatchObject({ status: 'ACTIVE', hospitalId: 'h1' })
      expect(seen).toHaveLength(1)
    })
  })

  it('skips platform-global models', async () => {
    const ext = tenantScopeExtension()
    const handler = ext.query.$allOperations.$allOperations
    await runAsAuditActor({ hospitalId: 'h1' }, async () => {
      const result = await call(handler, {
        model: 'Hospital',
        operation: 'findMany',
        args: { where: { slug: 'x' } },
        query: async (args: any) => args,
      })
      expect(result.where).toEqual({ slug: 'x' })
    })
  })

  it('adds hospitalId to create data', async () => {
    const ext = tenantScopeExtension()
    const handler = ext.query.$allOperations.$allOperations
    await runAsAuditActor({ hospitalId: 'h1' }, async () => {
      const result = await call(handler, {
        model: 'Patient',
        operation: 'create',
        args: { data: { firstName: 'A' } },
        query: async (args: any) => args,
      })
      expect(result.data).toMatchObject({ firstName: 'A', hospitalId: 'h1' })
    })
  })

  it('forces the hospital relation to the current tenant on checked-style create', async () => {
    const ext = tenantScopeExtension()
    const handler = ext.query.$allOperations.$allOperations
    await runAsAuditActor({ hospitalId: 'h1' }, async () => {
      const result = await call(handler, {
        model: 'Patient',
        operation: 'create',
        args: { data: { firstName: 'A', hospital: { connect: { id: 'other' } } } },
        query: async (args: any) => args,
      })
      expect(result.data.hospital).toEqual({ connect: { id: 'h1' } })
      expect(result.data).not.toHaveProperty('hospitalId')
    })
  })

  it('does not add hospitalId to update data unless already present', async () => {
    const ext = tenantScopeExtension()
    const handler = ext.query.$allOperations.$allOperations
    await runAsAuditActor({ hospitalId: 'h1' }, async () => {
      const result = await call(handler, {
        model: 'Patient',
        operation: 'update',
        args: { where: { id: 'p1' }, data: { firstName: 'B' } },
        query: async (args: any) => args,
      })
      expect(result.data).toEqual({ firstName: 'B' })
      expect(result.where).toMatchObject({ id: 'p1', hospitalId: 'h1' })
    })
  })
})
