import { currentAuditActor } from './audit-context'

/**
 * Prisma query extension that adds a request-scoped `hospitalId` to every
 * clinic-owned model.
 *
 * The platform-global models (auth/session/sign-in tables, Hospital,
 * Subscription, SubscriptionPayment) are skipped: they are global records,
 * not per-clinic rows.
 */

export const PLATFORM_GLOBAL_MODELS: ReadonlySet<string> = new Set([
  'Hospital',
  'Subscription',
  'SubscriptionPayment',
  'User',
  'Account',
  'Session',
  'VerificationToken',
  'BaSession',
  'BaAccount',
  'BaVerification',
])

export function isTenantScopedModel(model: string | undefined | null): boolean {
  return !!model && !PLATFORM_GLOBAL_MODELS.has(model)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function scopeCreateData(data: unknown, tenantId: string): unknown {
  if (!isPlainObject(data)) return data
  if (isPlainObject(data.hospital)) {
    const out = { ...data }
    delete out.hospitalId
    out.hospital = { connect: { id: tenantId } }
    return out
  }
  return { ...data, hospitalId: tenantId }
}

function scopeUpdateData(data: unknown, tenantId: string): unknown {
  if (!isPlainObject(data)) return data
  const out = { ...data }
  if (isPlainObject(out.hospital)) {
    out.hospital = { connect: { id: tenantId } }
    delete out.hospitalId
  }
  if ('hospitalId' in out) out.hospitalId = tenantId
  return out
}

function scopeData(data: unknown, operation: string, tenantId: string): unknown {
  if (Array.isArray(data)) {
    return data.map((row) =>
      operation.startsWith('update')
        ? scopeUpdateData(row, tenantId)
        : scopeCreateData(row, tenantId)
    )
  }
  if (isPlainObject(data) && isPlainObject(data.data)) {
    return { ...data, data: scopeData(data.data, operation, tenantId) }
  }
  return operation.startsWith('update')
    ? scopeUpdateData(data, tenantId)
    : scopeCreateData(data, tenantId)
}

export function scopeTenantArgs(args: unknown, operation: string, tenantId: string): unknown {
  if (!isPlainObject(args)) return args
  const out: Record<string, unknown> = { ...args }
  const op = operation
  if (isPlainObject(out.where)) {
    out.where = { ...(out.where as object), hospitalId: tenantId }
  } else if (op !== 'create') {
    out.where = { hospitalId: tenantId }
  }
  if (op === 'create' || op === 'createMany') {
    out.data = scopeData(out.data, op, tenantId)
  } else if (op === 'update' || op === 'updateMany') {
    out.data = scopeData(out.data, op, tenantId)
  } else if (op === 'upsert') {
    if (isPlainObject(out.create)) out.create = scopeCreateData(out.create, tenantId)
    if (isPlainObject(out.update)) out.update = scopeUpdateData(out.update, tenantId)
  }
  return out
}

export function tenantHospitalId(): string | undefined {
  return currentAuditActor()?.hospitalId
}

export function tenantScopeExtension() {
  return {
    name: 'tenant-scope',
    query: {
      $allOperations: {
        async $allOperations(params: Record<string, unknown>) {
          const model = params.model as string | undefined
          if (!isTenantScopedModel(model)) return params.query(params.args)
          const tenantId = tenantHospitalId()
          if (!tenantId) return params.query(params.args)
          const operation = params.operation as string
          const args = params.args as Record<string, unknown>
          const scoped = scopeTenantArgs(args, operation, tenantId)
          return params.query(scoped)
        },
      },
    },
  }
}
