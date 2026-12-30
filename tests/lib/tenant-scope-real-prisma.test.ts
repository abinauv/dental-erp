import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ColumnTypeEnum,
  type SqlDriverAdapter,
  type SqlDriverAdapterFactory,
  type SqlQuery,
  type SqlResultSet,
  type Transaction,
} from '@prisma/driver-adapter-utils'
import { Prisma, PrismaClient } from '@/lib/generated/prisma/client'
import { composeTenantClient } from '@/lib/prisma-client'
import {
  beginAuditActor,
  runAsAuditActor,
  runWithCapabilityContext,
  runWithPlatformAdminContext,
  runWithSystemContext,
  runWithTenantContext,
} from '@/lib/audit-context'
import { TenantScopeError, tenantScopeExtension } from '@/lib/tenant-scope'

interface Recorded {
  scope: 'adapter' | 'tx'
  method: 'queryRaw' | 'executeRaw' | 'executeScript' | 'commit' | 'rollback' | 'startTransaction'
  sql?: string
  args?: unknown[]
  detail?: string
}

type RowResponder = (query: SqlQuery, scope: 'adapter' | 'tx') => SqlResultSet | undefined

const EMPTY_RESULT: SqlResultSet = {
  columnNames: [],
  columnTypes: [],
  rows: [],
}

function isSelect(sql: string): boolean {
  return /^\s*(SELECT|WITH)\b/i.test(sql)
}

class RecordingAdapter implements SqlDriverAdapter {
  readonly provider = 'mysql' as const
  readonly adapterName = 'recording-adapter'
  readonly events: Recorded[] = []
  responder: RowResponder | undefined
  affectedRows = 1

  private record(scope: 'adapter' | 'tx', method: Recorded['method'], query?: SqlQuery) {
    this.events.push({
      scope,
      method,
      sql: query?.sql,
      args: query?.args,
    })
  }

  async queryRaw(query: SqlQuery): Promise<SqlResultSet> {
    this.record('adapter', 'queryRaw', query)
    return this.responder?.(query, 'adapter') ?? EMPTY_RESULT
  }

  async executeRaw(query: SqlQuery): Promise<number> {
    this.record('adapter', 'executeRaw', query)
    return this.affectedRows
  }

  async executeScript(script: string): Promise<void> {
    this.events.push({ scope: 'adapter', method: 'executeScript', detail: script })
  }

  async startTransaction(): Promise<Transaction> {
    this.events.push({ scope: 'adapter', method: 'startTransaction' })
    const adapter = this
    return {
      provider: 'mysql',
      adapterName: 'recording-adapter',
      options: { usePhantomQuery: false },
      async queryRaw(query: SqlQuery) {
        adapter.record('tx', 'queryRaw', query)
        return adapter.responder?.(query, 'tx') ?? EMPTY_RESULT
      },
      async executeRaw(query: SqlQuery) {
        adapter.record('tx', 'executeRaw', query)
        return adapter.affectedRows
      },
      async commit() {
        adapter.events.push({ scope: 'tx', method: 'commit' })
      },
      async rollback() {
        adapter.events.push({ scope: 'tx', method: 'rollback' })
      },
    }
  }

  async dispose(): Promise<void> {}

  sqlEvents(pattern: RegExp, method?: Recorded['method']) {
    return this.events.filter(
      (e) => e.sql && pattern.test(e.sql) && (!method || e.method === method)
    )
  }

  selectEvents() {
    return this.events.filter((e) => e.sql && isSelect(e.sql))
  }

  writeEvents() {
    return this.events.filter((e) => e.sql && !isSelect(e.sql))
  }
}

class RecordingAdapterFactory implements SqlDriverAdapterFactory {
  readonly provider = 'mysql' as const
  readonly adapterName = 'recording-adapter'
  constructor(private readonly adapter: RecordingAdapter) {}
  async connect(): Promise<SqlDriverAdapter> {
    return this.adapter
  }
}

let adapter: RecordingAdapter
let prisma: PrismaClient

beforeEach(() => {
  adapter = new RecordingAdapter()
  const base = new PrismaClient({
    adapter: new RecordingAdapterFactory(adapter) as never,
  })
  prisma = composeTenantClient(base)
})

afterEach(async () => {
  await prisma.$disconnect().catch(() => {})
})

const patientData = (overrides: Record<string, unknown> = {}) => ({
  patientId: 'P-1',
  firstName: 'Alice',
  lastName: 'A',
  phone: '9876543210',
  ...overrides,
})

const insertPattern = (model: string) => new RegExp(`INSERT\\s+INTO\\s+\`?${model}\`?`, 'i')

const updatePattern = (model: string) => new RegExp(`UPDATE\\s+\`?${model}\`?`, 'i')

const deletePattern = (model: string) => new RegExp(`DELETE\\s+FROM\\s+\`?${model}\`?`, 'i')

function idRow(id: string): SqlResultSet {
  return {
    columnNames: ['id'],
    columnTypes: [ColumnTypeEnum.Text],
    rows: [[id]],
  }
}

function isPatientIdLookup(sql: string): boolean {
  return (
    /SELECT\s+`?Patient`?\.`?id`?\s+FROM\s+`?Patient`?/i.test(sql) &&
    !/SELECT\s+`?Patient`?\.`?id`?\s*,\s*`?Patient`?\./i.test(sql)
  )
}

async function expectTenantScopeError(fn: () => unknown, code: string) {
  let error: unknown
  try {
    await fn()
  } catch (err) {
    error = err
  }
  expect(error, `expected TenantScopeError(${code})`).toBeInstanceOf(TenantScopeError)
  expect((error as TenantScopeError).code).toBe(code)
  return error as TenantScopeError
}

// ---------------------------------------------------------------------------
// Fail-closed context enforcement
// ---------------------------------------------------------------------------

describe('real Prisma client: fail-closed context enforcement', () => {
  it('rejects clinic-owned queries with no explicit context before touching the database', async () => {
    await expectTenantScopeError(() => prisma.patient.findMany(), 'MISSING_CONTEXT')
    expect(adapter.events).toHaveLength(0)
  })

  it('fails closed for an audit actor without hospitalId', async () => {
    await expectTenantScopeError(
      () => runAsAuditActor({ userId: 'u1', source: 'web' }, () => prisma.patient.findMany()),
      'MISSING_CONTEXT'
    )
    expect(adapter.events).toHaveLength(0)
  })

  it('fails closed after beginAuditActor when authentication never sets a clinic', async () => {
    await expectTenantScopeError(async () => {
      beginAuditActor()
      return prisma.patient.findMany()
    }, 'MISSING_CONTEXT')
    expect(adapter.events).toHaveLength(0)
  })

  it('requires a hospitalId for background system contexts', async () => {
    for (const reason of ['cron', 'queue-worker', 'outbox'] as const) {
      const error = await expectTenantScopeError(
        () => runWithSystemContext({ reason }, () => prisma.patient.findMany()),
        'INVALID_CONTEXT'
      )
      expect(error.message).toMatch(/requires hospitalId/)
    }
    expect(adapter.events).toHaveLength(0)
  })

  it('rejects malformed contexts', async () => {
    await expectTenantScopeError(
      () =>
        runWithSystemContext({ reason: 'not-a-real-reason' as never }, () =>
          prisma.patient.findMany()
        ),
      'INVALID_CONTEXT'
    )
    await expectTenantScopeError(
      () =>
        runWithCapabilityContext(
          { capability: 'not-a-capability' as never, hospitalId: 'h1' },
          () => prisma.patient.findMany()
        ),
      'INVALID_CONTEXT'
    )
    expect(() => runWithTenantContext('', () => prisma.patient.findMany())).toThrow(
      /requires a hospitalId/
    )
    expect(() =>
      runWithCapabilityContext({ capability: 'public-booking', hospitalId: '' }, () =>
        prisma.patient.findMany()
      )
    ).toThrow(/requires a hospitalId/)
    expect(adapter.events).toHaveLength(0)
  })

  it('allows platform-global models without context but not tenant-owned models', async () => {
    await expect(prisma.hospital.findMany()).resolves.toEqual([])
    await expect(prisma.account.findMany()).resolves.toEqual([])
    await expect(prisma.session.findMany()).resolves.toEqual([])
    expect(
      adapter
        .selectEvents()
        .map((e) => e.sql)
        .join('\n')
    ).toMatch(/Hospital/)
    expect(
      adapter
        .selectEvents()
        .map((e) => e.sql)
        .join('\n')
    ).toMatch(/Account/)

    await expectTenantScopeError(() => prisma.user.findMany(), 'MISSING_CONTEXT')
    await expectTenantScopeError(() => prisma.subscription.findMany(), 'MISSING_CONTEXT')
  })
})

// ---------------------------------------------------------------------------
// Ordinary read/write scoping
// ---------------------------------------------------------------------------

describe('real Prisma client: tenant query scoping', () => {
  it('scopes findMany to the active clinic and neutralizes a conflicting hospitalId filter', async () => {
    const rows = await runWithTenantContext('h1', () =>
      prisma.patient.findMany({
        where: { firstName: 'Alice', hospitalId: 'h2' },
      })
    )
    expect(rows).toEqual([])

    const select = adapter.selectEvents()[0]
    expect(select?.sql).toMatch(/FROM\s+`?Patient`?/i)
    expect(select?.sql).toContain('hospitalId')
    expect(select?.args).toContain('Alice')
    expect(select?.args).toContain('h1')
    expect(select?.args).not.toContain('h2')
  })

  it('scopes findFirst/findUnique and never leaks another clinic', async () => {
    await runWithTenantContext('h1', () =>
      prisma.patient.findFirst({ where: { id: 'p-b', hospitalId: 'h2' } })
    )
    await runWithTenantContext('h1', () => prisma.patient.findUnique({ where: { id: 'p-b' } }))

    const selects = adapter.selectEvents()
    expect(selects).toHaveLength(2)
    for (const query of selects) {
      expect(query.args).toContain('p-b')
      expect(query.args).toContain('h1')
      expect(query.args).not.toContain('h2')
      expect(query.sql).toContain('hospitalId')
    }
  })

  it('scopes updateMany and deleteMany to the active clinic even with a conflicting hospitalId', async () => {
    const updated = await runWithTenantContext('h1', () =>
      prisma.patient.updateMany({
        where: { id: 'p-b', hospitalId: 'h2' },
        data: { firstName: 'Changed' },
      })
    )
    expect(updated.count).toBe(1)

    const update = adapter.sqlEvents(updatePattern('Patient'))[0]
    expect(update?.args).toContain('p-b')
    expect(update?.args).toContain('Changed')
    expect(update?.args).toContain('h1')
    expect(update?.args).not.toContain('h2')
    expect(update?.sql).toContain('hospitalId')

    const deleted = await runWithTenantContext('h1', () =>
      prisma.patient.deleteMany({
        where: { id: 'p-b', hospitalId: 'h2' },
      })
    )
    expect(deleted.count).toBe(1)

    const del = adapter.sqlEvents(deletePattern('Patient'))[0]
    expect(del?.args).toContain('p-b')
    expect(del?.args).toContain('h1')
    expect(del?.args).not.toContain('h2')
    expect(del?.sql).toContain('hospitalId')
  })

  it('scopes User queries to the active clinic in tenant context', async () => {
    await runWithTenantContext('h1', () =>
      prisma.user.findMany({ where: { email: 'staff@clinic.test', hospitalId: 'h2' } })
    )
    const select = adapter.selectEvents()[0]
    expect(select?.sql).toMatch(/FROM\s+`?User`?/i)
    expect(select?.args).toContain('staff@clinic.test')
    expect(select?.args).toContain('h1')
    expect(select?.args).not.toContain('h2')
  })
})

// ---------------------------------------------------------------------------
// Writes, argument validation, and audit logging
// ---------------------------------------------------------------------------

describe('real Prisma client: create/createMany scoping and validation', () => {
  it('forces authenticated hospitalId on create, rejects overrides, and writes an audit entry', async () => {
    await runWithTenantContext(
      'h1',
      () =>
        prisma.patient.create({
          data: patientData({ hospitalId: 'h2' }) as never,
        }),
      { userId: 'u1', source: 'web' }
    )

    const insert = adapter.sqlEvents(insertPattern('Patient'))[0]
    expect(insert).toBeDefined()
    expect(insert.args).toContain('h1')
    expect(insert.args).not.toContain('h2')
    expect(insert.args).toContain('P-1')

    const auditInsert = adapter
      .sqlEvents(insertPattern('AuditLog'))
      .find((e) => e.args?.includes('CREATE'))
    expect(auditInsert).toBeDefined()
    expect(auditInsert?.args).toContain('h1')
    expect(auditInsert?.args).toContain('Patient')
    expect(auditInsert?.args).toContain('u1')
    expect(auditInsert?.args).toContain('web')
  })

  it('forces the hospital relation to the active clinic on checked-style create', async () => {
    adapter.responder = (query, scope) => {
      if (
        scope === 'tx' &&
        /SELECT\s+`?Hospital`?\.`?id`?\s+FROM\s+`?Hospital`?/i.test(query.sql) &&
        query.args?.includes('h1')
      ) {
        return idRow('h1')
      }
      return undefined
    }
    await runWithTenantContext('h1', () =>
      prisma.patient.create({
        data: {
          patientId: 'P-2',
          firstName: 'Bob',
          lastName: 'B',
          phone: '9999999999',
          hospital: { connect: { id: 'h2' } },
        } as never,
      })
    )

    const insert = adapter.sqlEvents(insertPattern('Patient'))[0]
    expect(insert).toBeDefined()
    expect(insert.args).toContain('h1')
    expect(insert.args).not.toContain('h2')
    expect(insert).toBeDefined()
    expect(insert.args).toContain('h1')
    expect(insert.args).not.toContain('h2')
  })

  it('scopes every createMany row, injects no where, and audits each created row', async () => {
    adapter.affectedRows = 2
    const result = await runWithTenantContext('h1', () =>
      prisma.patient.createMany({
        data: [
          patientData({ patientId: 'P-1', hospitalId: 'h2' }),
          patientData({ patientId: 'P-2', firstName: 'Bob' }),
        ] as never,
      })
    )
    expect(result.count).toBe(2)

    const insert =
      adapter.sqlEvents(insertPattern('Patient'), 'queryRaw')[0] ??
      adapter.sqlEvents(insertPattern('Patient'))[0]
    expect(insert).toBeDefined()
    expect(insert.sql).not.toMatch(/\bWHERE\b/i)
    expect(insert.args).toContain('P-1')
    expect(insert.args).toContain('P-2')
    expect(insert.args?.filter((v) => v === 'h1').length).toBeGreaterThanOrEqual(2)
    expect(insert.args).not.toContain('h2')

    const auditEntries = adapter.sqlEvents(insertPattern('AuditLog')).flatMap((e) => e.args ?? [])
    expect(
      adapter
        .sqlEvents(insertPattern('AuditLog'))
        .reduce((count, e) => count + (e.args?.filter((a) => a === 'CREATE').length ?? 0), 0)
    ).toBe(2)
    expect(auditEntries.filter((v) => v === 'Patient').length).toBeGreaterThanOrEqual(2)
  })

  it('keeps real Prisma validation errors for invalid create/createMany data and does not execute SQL', async () => {
    await expect(
      runWithTenantContext('h1', () =>
        prisma.patient.create({ data: { firstName: 'MissingFields' } as never })
      )
    ).rejects.toBeInstanceOf(Prisma.PrismaClientValidationError)
    expect(adapter.events).toHaveLength(0)

    await expect(
      runWithTenantContext('h1', () =>
        prisma.patient.create({ data: { ...patientData(), notAField: 'x' } as never })
      )
    ).rejects.toBeInstanceOf(Prisma.PrismaClientValidationError)
    expect(adapter.events).toHaveLength(0)

    await expect(
      runWithTenantContext('h1', () =>
        prisma.patient.createMany({
          data: [patientData(), { firstName: 'MissingRequired' }] as never,
        })
      )
    ).rejects.toBeInstanceOf(Prisma.PrismaClientValidationError)
    expect(adapter.events).toHaveLength(0)

    await expect(
      runWithTenantContext('h1', () =>
        prisma.patient.updateMany({
          where: { id: 'p1' },
          data: { age: 'not-an-int' } as never,
        })
      )
    ).rejects.toBeInstanceOf(Prisma.PrismaClientValidationError)
    // The audit hook reads the rows before a bulk update; that scoped read is
    // safe, but no write SQL may run for invalid input.
    expect(adapter.writeEvents()).toHaveLength(0)
  })

  it('scopes createManyAndReturn operation in the extension (MySQL generated client does not expose it)', async () => {
    const extension = tenantScopeExtension()
    const handler = extension.query.$allModels.$allOperations
    const scoped = await runAsAuditActor({ hospitalId: 'h1' }, () =>
      handler({
        model: 'Patient',
        operation: 'createManyAndReturn',
        args: {
          data: [
            { patientId: 'P-1', firstName: 'A', hospitalId: 'h2' },
            { patientId: 'P-2', firstName: 'B' },
          ],
          select: { id: true },
        },
        query: async (args: unknown) => args,
      })
    )
    expect(scoped).not.toHaveProperty('where')
    expect((scoped as { select?: unknown }).select).toEqual({ id: true })
    const rows = (scoped as { data: Array<Record<string, unknown>> }).data
    expect(rows).toEqual([
      { patientId: 'P-1', firstName: 'A', hospitalId: 'h1' },
      { patientId: 'P-2', firstName: 'B', hospitalId: 'h1' },
    ])
  })
})

// ---------------------------------------------------------------------------
// Relation ownership validation and nested writes
// ---------------------------------------------------------------------------

describe('real Prisma client: cross-tenant relation ownership', () => {
  function responderWithPatients(
    patients: Array<{ id: string; hospitalId: string }>,
    scope?: 'adapter' | 'tx'
  ): RowResponder {
    return (query, queryScope) => {
      if (scope && queryScope !== scope) return undefined
      if (!isPatientIdLookup(query.sql)) return undefined
      const args = query.args ?? []
      for (const patient of patients) {
        if (args.includes(patient.id) && args.includes(patient.hospitalId)) {
          return idRow(patient.id)
        }
      }
      return undefined
    }
  }

  it('rejects creating a child that references a patient from another clinic', async () => {
    adapter.responder = responderWithPatients([{ id: 'p-b', hospitalId: 'h2' }])

    await expectTenantScopeError(
      () =>
        runWithTenantContext('h1', () =>
          prisma.medicalHistory.create({
            data: { patientId: 'p-b' },
          })
        ),
      'CROSS_TENANT_REFERENCE'
    )

    expect(adapter.sqlEvents(insertPattern('MedicalHistory'))).toHaveLength(0)
    const lookup = adapter.selectEvents()[0]
    expect(lookup?.sql).toMatch(/FROM\s+`?Patient`?/i)
    expect(lookup?.args).toContain('p-b')
    expect(lookup?.args).toContain('h1')
    expect(lookup?.args).not.toContain('h2')
  })

  it('rejects a nested connect to a record owned by another clinic', async () => {
    adapter.responder = responderWithPatients([{ id: 'p-b', hospitalId: 'h2' }])

    await expectTenantScopeError(
      () =>
        runWithTenantContext('h1', () =>
          prisma.medicalHistory.create({
            data: {
              patient: { connect: { id: 'p-b' } },
              hospital: { connect: { id: 'h1' } },
            } as never,
          })
        ),
      'CROSS_TENANT_REFERENCE'
    )

    expect(adapter.sqlEvents(insertPattern('MedicalHistory'))).toHaveLength(0)
  })

  it('allows a same-clinic reference after verifying ownership and scopes the child row', async () => {
    adapter.responder = responderWithPatients([{ id: 'p-own', hospitalId: 'h1' }])

    await runWithTenantContext('h1', () =>
      prisma.medicalHistory.create({
        data: { patientId: 'p-own' },
      })
    )

    const lookup = adapter.selectEvents()[0]
    expect(lookup?.args).toContain('p-own')
    expect(lookup?.args).toContain('h1')

    const insert = adapter.sqlEvents(insertPattern('MedicalHistory'))[0]
    expect(insert).toBeDefined()
    expect(insert.args).toContain('h1')
    expect(insert.args).toContain('p-own')
  })

  it('scopes nested creates and validates real Prisma input for them', async () => {
    adapter.responder = (query, scope) => {
      if (
        scope === 'tx' &&
        /SELECT\s+`?Hospital`?\.`?id`?\s+FROM\s+`?Hospital`?/i.test(query.sql) &&
        query.args?.includes('h1')
      ) {
        return idRow('h1')
      }
      return undefined
    }
    await runWithTenantContext('h1', () =>
      prisma.patient.create({
        data: {
          ...patientData({ patientId: 'P-nested' }),
          medicalHistory: { create: { hasDiabetes: true } },
        } as never,
      })
    )

    const patientInsert = adapter.sqlEvents(insertPattern('Patient'))[0]
    const historyInsert = adapter.sqlEvents(insertPattern('MedicalHistory'))[0]
    expect(patientInsert?.args).toContain('h1')
    expect(historyInsert?.args).toContain('h1')
    expect(patientInsert?.args).not.toContain('h2')
    expect(historyInsert?.args).not.toContain('h2')

    const before = adapter.events.length
    await expect(
      runWithTenantContext('h1', () =>
        prisma.patient.create({
          data: {
            ...patientData({ patientId: 'P-invalid' }),
            medicalHistory: { create: { smokingStatus: 'NOT_VALID' } },
          } as never,
        })
      )
    ).rejects.toBeInstanceOf(Prisma.PrismaClientValidationError)
    expect(adapter.events).toHaveLength(before)
  })
})

// ---------------------------------------------------------------------------
// Explicit system, capability, platform-admin contexts and raw SQL
// ---------------------------------------------------------------------------

describe('real Prisma client: explicit background and public contexts', () => {
  it('keeps a background worker pinned to one clinic and denies global unscoped access', async () => {
    await expectTenantScopeError(
      () => runWithSystemContext({ reason: 'queue-worker' }, () => prisma.patient.findMany()),
      'INVALID_CONTEXT'
    )

    await runWithSystemContext({ reason: 'queue-worker', hospitalId: 'h1' }, () =>
      prisma.patient.updateMany({
        where: { hospitalId: 'h2' },
        data: { firstName: 'Worker' },
      })
    )
    const update = adapter.sqlEvents(updatePattern('Patient'))[0]
    expect(update?.args).toContain('h1')
    expect(update?.args).toContain('Worker')
    expect(update?.args).not.toContain('h2')

    expect(() =>
      runWithSystemContext({ reason: 'queue-worker', hospitalId: 'h1' }, () =>
        runWithSystemContext({ reason: 'queue-worker', hospitalId: 'h2' }, () =>
          prisma.patient.findMany()
        )
      )
    ).toThrow(/Refusing to switch hospital context/)
  })

  it('allows narrow global auth lookups for User but forbids writes and other models', async () => {
    await runWithSystemContext({ reason: 'user-lookup' }, () =>
      prisma.user.findFirst({ where: { email: 'staff@clinic.test' } })
    )
    const select = adapter.selectEvents()[0]
    expect(select?.sql).toMatch(/FROM\s+`?User`?/i)
    expect(select?.args).toContain('staff@clinic.test')
    expect(select?.args).not.toContain('h1')

    const before = adapter.events.length
    await expectTenantScopeError(
      () =>
        runWithSystemContext({ reason: 'user-lookup' }, () =>
          prisma.user.updateMany({
            where: { email: 'staff@clinic.test' },
            data: { isActive: false },
          })
        ),
      'CONTEXT_NOT_ALLOWED'
    )
    await expectTenantScopeError(
      () => runWithSystemContext({ reason: 'user-lookup' }, () => prisma.patient.findMany()),
      'CONTEXT_NOT_ALLOWED'
    )
    expect(adapter.events).toHaveLength(before)
  })

  it('restricts public capability tokens to allowlisted models and the resolved clinic', async () => {
    await runWithCapabilityContext({ capability: 'email-tracking', hospitalId: 'h1' }, () =>
      prisma.emailLog.findFirst({
        where: { trackingId: 'track-1', hospitalId: 'h2' },
      })
    )
    const select = adapter.selectEvents()[0]
    expect(select?.sql).toMatch(/FROM\s+`?EmailLog`?/i)
    expect(select?.args).toContain('track-1')
    expect(select?.args).toContain('h1')
    expect(select?.args).not.toContain('h2')

    const before = adapter.events.length
    await expectTenantScopeError(
      () =>
        runWithCapabilityContext({ capability: 'email-tracking', hospitalId: 'h1' }, () =>
          prisma.patient.findMany()
        ),
      'MODEL_NOT_ALLOWED'
    )
    expect(adapter.events).toHaveLength(before)

    expect(() =>
      runWithCapabilityContext({ capability: 'email-tracking', hospitalId: 'h1' }, () =>
        runWithCapabilityContext({ capability: 'payment-link', hospitalId: 'h2' }, () =>
          prisma.invoice.findMany()
        )
      )
    ).toThrow(/Refusing to switch hospital context/)
  })

  it('keeps capability-lookup reads narrow and denies writes', async () => {
    await runWithSystemContext({ reason: 'capability-lookup' }, () =>
      prisma.emailLog.findFirst({ where: { trackingId: 'track-1' } })
    )
    expect(adapter.selectEvents()[0]?.args).toContain('track-1')

    const before = adapter.events.length
    await expectTenantScopeError(
      () =>
        runWithSystemContext({ reason: 'capability-lookup' }, () =>
          prisma.emailLog.updateMany({
            where: { trackingId: 'track-1' },
            data: { openedAt: new Date() },
          })
        ),
      'CONTEXT_NOT_ALLOWED'
    )
    expect(adapter.events).toHaveLength(before)
  })

  it('requires explicit platform-admin context and rejects empty credentials', async () => {
    expect(() =>
      runWithPlatformAdminContext({ adminId: '', reason: 'support' }, () =>
        prisma.patient.findMany()
      )
    ).toThrow(/requires adminId and reason/)
    expect(adapter.events).toHaveLength(0)

    await runWithPlatformAdminContext({ adminId: 'admin-1', reason: 'support-ticket' }, () =>
      prisma.patient.findMany({ where: { hospitalId: 'h2' } })
    )
    const select = adapter.selectEvents()[0]
    expect(select?.args).toContain('h2')
  })

  it('allows the internal audit writer to insert AuditLog entries globally', async () => {
    await runWithSystemContext({ reason: 'audit-write' }, () =>
      prisma.auditLog.create({
        data: {
          hospitalId: 'h1',
          action: 'LOGIN',
          entityType: 'User',
          entityId: 'u1',
        },
      })
    )
    const insert = adapter.sqlEvents(insertPattern('AuditLog'))[0]
    expect(insert).toBeDefined()
    expect(insert.args).toContain('LOGIN')

    const before = adapter.events.length
    await expectTenantScopeError(
      () =>
        runWithSystemContext({ reason: 'audit-write' }, () =>
          prisma.auditLog.findMany({ where: { hospitalId: 'h1' } })
        ),
      'CONTEXT_NOT_ALLOWED'
    )
    expect(adapter.events).toHaveLength(before)
  })
})

describe('real Prisma client: raw SQL guard', () => {
  beforeEach(() => {
    adapter.responder = (query) => {
      if (/SELECT 1 AS x/i.test(query.sql)) {
        return {
          columnNames: ['x'],
          columnTypes: [ColumnTypeEnum.Int32],
          rows: [[1]],
        }
      }
      return undefined
    }
  })

  it('denies raw SQL without context and in tenant context', async () => {
    await expectTenantScopeError(() => prisma.$queryRawUnsafe('SELECT 1 AS x'), 'MISSING_CONTEXT')
    await expectTenantScopeError(
      () => runWithTenantContext('h1', () => prisma.$queryRawUnsafe('SELECT 1 AS x')),
      'RAW_SQL_DENIED'
    )
    expect(adapter.events).toHaveLength(0)
  })

  it('allows raw SQL only in explicit system contexts permitted by policy', async () => {
    const rows = await runWithSystemContext({ reason: 'healthcheck' }, () =>
      prisma.$queryRawUnsafe('SELECT 1 AS x')
    )
    expect(rows).toHaveLength(1)
    expect(Number((rows as Array<{ x: unknown }>)[0].x)).toBe(1)

    await expectTenantScopeError(
      () =>
        runWithSystemContext({ reason: 'reporting' }, () =>
          prisma.$queryRawUnsafe('SELECT 1 AS x')
        ),
      'INVALID_CONTEXT'
    )

    await runWithSystemContext({ reason: 'reporting', hospitalId: 'h1' }, () =>
      prisma.$queryRawUnsafe('SELECT 1 AS x')
    )
    expect(adapter.selectEvents().some((e) => /SELECT 1 AS x/i.test(e.sql ?? ''))).toBe(true)
  })

  it('guards raw SQL inside interactive transactions', async () => {
    await expectTenantScopeError(
      () =>
        runWithTenantContext('h1', () =>
          prisma.$transaction(async (tx) => tx.$queryRawUnsafe('SELECT 1 AS x'))
        ),
      'RAW_SQL_DENIED'
    )
  })
})

// ---------------------------------------------------------------------------
// Transactions
// ---------------------------------------------------------------------------

describe('real Prisma client: transactions retain context', () => {
  it('keeps tenant context and validates references inside an interactive transaction', async () => {
    adapter.responder = (query, scope) => {
      if (
        scope === 'tx' &&
        isPatientIdLookup(query.sql) &&
        query.args?.includes('p-new') &&
        query.args?.includes('h1')
      ) {
        return idRow('p-new')
      }
      return undefined
    }

    await runWithTenantContext('h1', () =>
      prisma.$transaction(async (tx) => {
        await tx.patient.create({
          data: patientData({ patientId: 'P-new', hospitalId: 'h2' }) as never,
        })
        await tx.medicalHistory.create({ data: { patientId: 'p-new' } })
      })
    )

    expect(adapter.events.some((e) => e.method === 'startTransaction')).toBe(true)
    expect(adapter.events.some((e) => e.scope === 'tx' && e.method === 'commit')).toBe(true)

    const txPatientInsert = adapter.sqlEvents(insertPattern('Patient'))[0]
    expect(txPatientInsert?.args).toContain('h1')
    expect(txPatientInsert?.args).not.toContain('h2')

    const txHistoryInsert = adapter.sqlEvents(insertPattern('MedicalHistory'))[0]
    expect(txHistoryInsert?.scope).toBe('tx')
    expect(txHistoryInsert?.args).toContain('h1')
    expect(txHistoryInsert?.args).toContain('p-new')

    const auditInsert = adapter
      .sqlEvents(insertPattern('AuditLog'))
      .find((e) => e.args?.includes('CREATE'))
    expect(auditInsert).toBeDefined()
    const commitIndex = adapter.events.findIndex((e) => e.method === 'commit')
    const auditIndex = adapter.events.findIndex(
      (e) => e.sql && insertPattern('AuditLog').test(e.sql)
    )
    expect(commitIndex).toBeGreaterThan(-1)
    expect(auditIndex).toBeGreaterThan(commitIndex)
  })

  it('keeps tenant context across a batch transaction', async () => {
    adapter.responder = (query) => {
      if (
        isPatientIdLookup(query.sql) &&
        query.args?.includes('p-own') &&
        query.args?.includes('h1')
      ) {
        return idRow('p-own')
      }
      return undefined
    }

    await runWithTenantContext('h1', () =>
      prisma.$transaction([
        prisma.patient.create({
          data: patientData({ patientId: 'P-batch', hospitalId: 'h2' }) as never,
        }),
        prisma.medicalHistory.create({ data: { patientId: 'p-own' } }),
      ])
    )

    const patientInsert = adapter.sqlEvents(insertPattern('Patient'))[0]
    const historyInsert = adapter.sqlEvents(insertPattern('MedicalHistory'))[0]
    expect(patientInsert?.args).toContain('h1')
    expect(patientInsert?.args).not.toContain('h2')
    expect(historyInsert?.args).toContain('h1')
    expect(historyInsert?.args).toContain('p-own')

    const txEvents = adapter.events.filter((e) => e.scope === 'tx')
    expect(txEvents.length).toBeGreaterThan(0)
    expect(adapter.events.some((e) => e.method === 'startTransaction')).toBe(true)
    expect(adapter.events.some((e) => e.scope === 'tx' && e.method === 'commit')).toBe(true)
  })
})
