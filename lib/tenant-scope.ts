import {
  currentExecutionContext,
  currentTransactionClient,
  type ExecutionContext,
} from './audit-context'
import { PLATFORM_GLOBAL_MODELS, TENANT_MODEL_RELATIONS } from './tenant-model-meta'

export { PLATFORM_GLOBAL_MODELS }

/**
 * Prisma query extension that enforces explicit tenant context and adds a
 * request-scoped `hospitalId` to every clinic-owned model.
 *
 * Security model:
 * - Missing or malformed context fails closed on tenant-owned models.
 * - Authenticated clinic requests run in `tenant` context.
 * - Background jobs/cron/workers enter one explicit, audited `system` context
 *   per hospital (or a narrow global lookup context for auth/token resolution).
 * - Verified public workflows enter a restricted `capability` context pinned to
 *   the resolved clinic and limited to the models that workflow needs.
 * - `platform-admin` is reserved and currently unused.
 * - Raw SQL is denied unless an explicit system context permits it.
 */

export type TenantScopeErrorCode =
  | 'MISSING_CONTEXT'
  | 'INVALID_CONTEXT'
  | 'CONTEXT_NOT_ALLOWED'
  | 'MODEL_NOT_ALLOWED'
  | 'RAW_SQL_DENIED'
  | 'REFERENCE_VALIDATOR_UNAVAILABLE'
  | 'CROSS_TENANT_REFERENCE'
  | 'UNSUPPORTED_RELATION_CONNECT'

export class TenantScopeError extends Error {
  code: TenantScopeErrorCode
  constructor(code: TenantScopeErrorCode, message: string) {
    super(message)
    this.name = 'TenantScopeError'
    this.code = code
  }
}

export function isTenantScopedModel(model: string | undefined | null): model is string {
  return !!model && !PLATFORM_GLOBAL_MODELS.has(model)
}

type Operation = string

const READ_OPERATIONS = new Set([
  'findMany',
  'findFirst',
  'findFirstOrThrow',
  'findUnique',
  'findUniqueOrThrow',
  'count',
  'aggregate',
  'groupBy',
])
const WRITE_OPERATIONS = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
])
const WHERE_OPERATIONS = new Set([
  ...READ_OPERATIONS,
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
])
const RAW_OPERATIONS = new Set([
  'queryRaw',
  '$queryRaw',
  'queryRawTyped',
  '$queryRawTyped',
  'queryRawUnsafe',
  '$queryRawUnsafe',
  'executeRaw',
  '$executeRaw',
  'executeRawUnsafe',
  '$executeRawUnsafe',
  'runCommandRaw',
  '$runCommandRaw',
])

const RAW_SQL_METHODS = new Set([
  '$queryRaw',
  '$queryRawTyped',
  '$queryRawUnsafe',
  '$executeRaw',
  '$executeRawUnsafe',
  '$runCommandRaw',
])

// ---------------------------------------------------------------------------
// Explicit context policies
// ---------------------------------------------------------------------------

interface SystemPolicy {
  /** Allowed when a system context has no hospitalId (cross-clinic lookups). */
  globalModels?: ReadonlySet<string>
  /** Operations allowed in the global (no-hospital) branch. Omitted = all. */
  globalOperations?: ReadonlySet<string>
  /** Models allowed when a system context is pinned to a hospital. */
  scopedModels?: 'all' | ReadonlySet<string>
  /** Whether raw SQL is permitted. */
  rawSql?: boolean
  /** Raw SQL additionally requires a hospitalId (reporting/business queries). */
  rawNeedsHospital?: boolean
  requiresHospital?: boolean
  skipReferenceValidation?: boolean
}

const CAPABILITY_MODELS: Readonly<Record<string, ReadonlySet<string>>> = {
  // Patient portal OTP send/verify also writes SMSLog/Setting for the OTP SMS.
  'patient-otp': new Set(['Patient', 'PatientOTP', 'Setting', 'SMSLog']),
  'public-booking': new Set(['Patient', 'Staff', 'StaffShift', 'User', 'Appointment', 'Holiday']),
  'payment-link': new Set([
    'PaymentLink',
    'Invoice',
    'InvoiceItem',
    'Patient',
    'Payment',
    'PaymentGatewayConfig',
  ]),
  'staff-invite': new Set(['StaffInvite', 'User', 'Staff', 'Setting']),
  'email-tracking': new Set(['EmailLog']),
}

const SYSTEM_POLICIES: Readonly<Record<string, SystemPolicy>> = {
  // Better Auth credential/session/password-reset paths: global User lookup and
  // maintenance of the account they authenticated. Auth tables are platform
  // global and bypass model scoping.
  auth: {
    globalModels: new Set(['User']),
    scopedModels: new Set(['User']),
  },
  'mobile-token': {
    globalModels: new Set(['User']),
    globalOperations: READ_OPERATIONS,
    scopedModels: new Set(['User']),
  },
  'user-lookup': {
    globalModels: new Set(['User']),
    globalOperations: READ_OPERATIONS,
    scopedModels: new Set(['User']),
  },
  // Resolve a public token/slug before entering the matching capability context.
  'capability-lookup': {
    globalModels: new Set([
      'StaffInvite',
      'PaymentLink',
      'EmailLog',
      'PushDevice',
      'PatientOTP',
      'Hospital',
    ]),
    globalOperations: READ_OPERATIONS,
    scopedModels: new Set([
      'StaffInvite',
      'PaymentLink',
      'EmailLog',
      'PushDevice',
      'PatientOTP',
      'Hospital',
    ]),
  },
  // Webhook signature needs to find the reserved payment by gateway order id
  // before the hospital is known. Read-only, Payment only.
  'payment-webhook-lookup': {
    globalModels: new Set(['Payment']),
    globalOperations: new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow']),
    scopedModels: new Set(['Payment']),
  },
  // Internal audit writer only.
  'audit-write': {
    globalModels: new Set(['AuditLog']),
    globalOperations: new Set(['create', 'createMany']),
    scopedModels: new Set(['AuditLog']),
    skipReferenceValidation: true,
  },
  healthcheck: {
    globalModels: new Set(),
    scopedModels: new Set(),
    rawSql: true,
  },
  reporting: {
    scopedModels: 'all',
    rawSql: true,
    rawNeedsHospital: true,
    requiresHospital: true,
  },
  cron: {
    scopedModels: 'all',
    rawSql: true,
    rawNeedsHospital: true,
    requiresHospital: true,
  },
  outbox: {
    scopedModels: 'all',
    requiresHospital: true,
  },
  'communication-trigger': {
    scopedModels: 'all',
    requiresHospital: true,
  },
  'queue-worker': {
    scopedModels: 'all',
    requiresHospital: true,
  },
  'payment-webhook': {
    scopedModels: 'all',
    requiresHospital: true,
  },
  signup: {
    scopedModels: 'all',
    requiresHospital: true,
  },
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function validateContext(context: ExecutionContext | undefined): ExecutionContext | undefined {
  if (context === undefined) return undefined
  if (!isPlainObject(context) || !nonEmptyString((context as { kind?: unknown }).kind)) {
    throw new TenantScopeError('INVALID_CONTEXT', 'Invalid execution context')
  }
  switch (context.kind) {
    case 'tenant':
      if (!nonEmptyString(context.hospitalId)) {
        throw new TenantScopeError('INVALID_CONTEXT', 'Tenant context requires hospitalId')
      }
      return context
    case 'capability':
      if (
        !nonEmptyString(context.capability) ||
        !Object.prototype.hasOwnProperty.call(CAPABILITY_MODELS, context.capability) ||
        !nonEmptyString(context.hospitalId)
      ) {
        throw new TenantScopeError('INVALID_CONTEXT', 'Invalid capability context')
      }
      return context
    case 'system': {
      if (
        !nonEmptyString(context.reason) ||
        !Object.prototype.hasOwnProperty.call(SYSTEM_POLICIES, context.reason)
      ) {
        throw new TenantScopeError('INVALID_CONTEXT', 'Unknown system context reason')
      }
      const policy = SYSTEM_POLICIES[context.reason]
      if (context.hospitalId !== undefined && !nonEmptyString(context.hospitalId)) {
        throw new TenantScopeError('INVALID_CONTEXT', 'System hospitalId must be non-empty')
      }
      if (policy.requiresHospital && !context.hospitalId) {
        throw new TenantScopeError(
          'INVALID_CONTEXT',
          `System context "${context.reason}" requires hospitalId`
        )
      }
      return context
    }
    case 'platform-admin':
      if (!nonEmptyString(context.adminId) || !nonEmptyString(context.reason)) {
        throw new TenantScopeError('INVALID_CONTEXT', 'Invalid platform-admin context')
      }
      return context
    default:
      throw new TenantScopeError('INVALID_CONTEXT', 'Unknown execution context kind')
  }
}

// ---------------------------------------------------------------------------
// Scoping
// ---------------------------------------------------------------------------

/** Force the model's own hospital ownership on a create/update data object. */
function scopeOwnHospital(
  data: Record<string, unknown>,
  model: string | undefined,
  tenantId: string,
  mode: 'create' | 'update'
): Record<string, unknown> {
  if (!model || !isTenantScopedModel(model)) return data
  if (mode === 'create') {
    // Prisma's checked CreateInput takes the `hospital` relation (and any other
    // relations), while UncheckedCreateInput takes scalar FK fields and no
    // relations. Adding `hospitalId` to a checked-shaped payload produces a
    // mixed input that Prisma rejects, so keep it in the shape the caller used.
    const relations = TENANT_MODEL_RELATIONS[model] ?? {}
    const hasOtherRelation = Object.keys(relations).some(
      (key) => key !== 'hospital' && isPlainObject(data[key])
    )
    if (Object.prototype.hasOwnProperty.call(data, 'hospital') || hasOtherRelation) {
      // Never let data.hospital connect/create/disconnect another hospital.
      data.hospital = { connect: { id: tenantId } }
      delete data.hospitalId
      return data
    }
    data.hospitalId = tenantId
    return data
  }
  // Update: only rewrite ownership if the caller tried to touch it; never add.
  if (Object.prototype.hasOwnProperty.call(data, 'hospital')) {
    data.hospital = { connect: { id: tenantId } }
    delete data.hospitalId
  }
  if (Object.prototype.hasOwnProperty.call(data, 'hospitalId')) {
    data.hospitalId = tenantId
  }
  return data
}

const RELATION_OP_KEYS = new Set([
  'create',
  'createMany',
  'connect',
  'connectOrCreate',
  'disconnect',
  'set',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
])

function mapMaybeArray<T>(value: unknown, fn: (item: unknown) => T): unknown {
  return Array.isArray(value) ? value.map(fn) : fn(value)
}

function scopeNestedCreateMany(value: unknown, targetModel: string, tenantId: string): unknown {
  // Prisma nested createMany accepts { data: [...] } (and older shapes accept a
  // plain object/array). Never inject `where`.
  if (Array.isArray(value)) {
    return value.map((row) => scopeCreateData(row, targetModel, tenantId))
  }
  if (isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, 'data')) {
    return {
      ...value,
      data: mapMaybeArray(value.data, (row) => scopeCreateData(row, targetModel, tenantId)),
    }
  }
  return scopeCreateData(value, targetModel, tenantId)
}

function scopeWhereObject(where: unknown, tenantId: string): Record<string, unknown> {
  return { ...(isPlainObject(where) ? where : {}), hospitalId: tenantId }
}

function scopeRelationWrite(
  value: Record<string, unknown>,
  targetModel: string,
  tenantId: string
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...value }

  if ('create' in out) {
    out.create = mapMaybeArray(out.create, (row) => scopeCreateData(row, targetModel, tenantId))
  }
  if ('createMany' in out) {
    out.createMany = scopeNestedCreateMany(out.createMany, targetModel, tenantId)
  }
  if ('connectOrCreate' in out) {
    out.connectOrCreate = mapMaybeArray(out.connectOrCreate, (item) => {
      if (!isPlainObject(item)) return item
      const copy = { ...item }
      if ('create' in copy) {
        copy.create = scopeCreateData(copy.create, targetModel, tenantId)
      }
      return copy
    })
  }
  if ('update' in out) {
    out.update = mapMaybeArray(out.update, (item) => {
      if (!isPlainObject(item)) return item
      const copy = { ...item }
      if ('where' in copy) copy.where = scopeWhereObject(copy.where, tenantId)
      if ('data' in copy) {
        copy.data = scopeUpdateData(copy.data, targetModel, tenantId)
      } else {
        return scopeUpdateData(copy, targetModel, tenantId)
      }
      return copy
    })
  }
  if ('updateMany' in out) {
    out.updateMany = mapMaybeArray(out.updateMany, (item) => {
      if (!isPlainObject(item)) return item
      const copy = { ...item }
      if ('where' in copy) copy.where = scopeWhereObject(copy.where, tenantId)
      if ('data' in copy) copy.data = scopeUpdateData(copy.data, targetModel, tenantId)
      return copy
    })
  }
  if ('upsert' in out) {
    out.upsert = mapMaybeArray(out.upsert, (item) => {
      if (!isPlainObject(item)) return item
      const copy = { ...item }
      if ('where' in copy) copy.where = scopeWhereObject(copy.where, tenantId)
      if ('create' in copy) copy.create = scopeCreateData(copy.create, targetModel, tenantId)
      if ('update' in copy) copy.update = scopeUpdateData(copy.update, targetModel, tenantId)
      return copy
    })
  }
  if ('deleteMany' in out) {
    out.deleteMany = mapMaybeArray(out.deleteMany, (item) => {
      if (!isPlainObject(item)) return item
      if ('where' in item) return { ...item, where: scopeWhereObject(item.where, tenantId) }
      if (typeof item.id === 'string') {
        return { id: item.id, where: { id: item.id, hospitalId: tenantId } }
      }
      return item
    })
  }
  if ('delete' in out) {
    out.delete = mapMaybeArray(out.delete, (item) => {
      if (!isPlainObject(item)) return item
      if ('where' in item) return { ...item, where: scopeWhereObject(item.where, tenantId) }
      if (typeof item.id === 'string') {
        return { id: item.id, where: { id: item.id, hospitalId: tenantId } }
      }
      return item
    })
  }
  if ('disconnect' in out && isPlainObject(out.disconnect)) {
    // Disconnecting a specific related row must target a row in this clinic;
    // validation checks its id.
    const d = out.disconnect
    if (!('where' in d) && typeof d.id === 'string') {
      out.disconnect = { ...d, where: { id: d.id, hospitalId: tenantId } }
    } else if ('where' in d) {
      out.disconnect = { ...d, where: scopeWhereObject(d.where, tenantId) }
    }
  }
  return out
}

function scopeCreateData(data: unknown, model: string | undefined, tenantId: string): unknown {
  if (Array.isArray(data)) return data.map((row) => scopeCreateData(row, model, tenantId))
  if (!isPlainObject(data)) return data
  const out: Record<string, unknown> = { ...data }
  scopeOwnHospital(out, model, tenantId, 'create')
  if (model) {
    const relations = TENANT_MODEL_RELATIONS[model] ?? {}
    for (const [key, rel] of Object.entries(relations)) {
      if (key === 'hospital') continue
      const value = out[key]
      if (isPlainObject(value) && Object.keys(value).some((k) => RELATION_OP_KEYS.has(k))) {
        out[key] = scopeRelationWrite(value, rel.model, tenantId)
      }
    }
  }
  return out
}

function scopeUpdateData(data: unknown, model: string | undefined, tenantId: string): unknown {
  if (Array.isArray(data)) return data.map((row) => scopeUpdateData(row, model, tenantId))
  if (!isPlainObject(data)) return data
  const out: Record<string, unknown> = { ...data }
  scopeOwnHospital(out, model, tenantId, 'update')
  if (model) {
    const relations = TENANT_MODEL_RELATIONS[model] ?? {}
    for (const [key, rel] of Object.entries(relations)) {
      if (key === 'hospital') continue
      const value = out[key]
      if (isPlainObject(value) && Object.keys(value).some((k) => RELATION_OP_KEYS.has(k))) {
        out[key] = scopeRelationWrite(value, rel.model, tenantId)
      }
    }
  }
  return out
}

function scopeDataByOperation(
  data: unknown,
  operation: string,
  model: string | undefined,
  tenantId: string
): unknown {
  switch (operation) {
    case 'create':
      return scopeCreateData(data, model, tenantId)
    case 'createMany':
    case 'createManyAndReturn':
      return mapMaybeArray(data, (row) => scopeCreateData(row, model, tenantId))
    case 'update':
    case 'updateMany':
      return scopeUpdateData(data, model, tenantId)
    default:
      return data
  }
}

/**
 * Scope Prisma arguments for one operation without injecting invalid keys.
 * In particular, `where` is only added to operations whose Prisma argument
 * schema has a `where` filter — never create/createMany/createManyAndReturn.
 */
export function scopeTenantArgs(
  args: unknown,
  operation: string,
  tenantId: string,
  model?: string
): unknown {
  const op = operation
  if (!isPlainObject(args)) {
    // A missing argument filter must still become a tenant-scoped filter for
    // query operations such as `findMany()`. Returning the original args here
    // would fail open.
    return WHERE_OPERATIONS.has(op) ? { where: { hospitalId: tenantId } } : args
  }
  const out: Record<string, unknown> = { ...args }

  if (WHERE_OPERATIONS.has(op)) {
    out.where = scopeWhereObject(out.where, tenantId)
  }

  switch (op) {
    case 'create':
      if ('data' in out) out.data = scopeDataByOperation(out.data, op, model, tenantId)
      break
    case 'createMany':
    case 'createManyAndReturn':
      // These operations have no `where`. Scope every row; never add `where`.
      if ('data' in out) out.data = scopeDataByOperation(out.data, op, model, tenantId)
      break
    case 'update':
    case 'updateMany':
      if ('data' in out) out.data = scopeDataByOperation(out.data, op, model, tenantId)
      break
    case 'upsert':
      if ('create' in out) out.create = scopeCreateData(out.create, model, tenantId)
      if ('update' in out) out.update = scopeUpdateData(out.update, model, tenantId)
      break
    default:
      break
  }
  return out
}

// ---------------------------------------------------------------------------
// Relation ownership validation
// ---------------------------------------------------------------------------

interface TenantReference {
  model: string
  id: string
  field: string
}

interface ReferenceClient {
  [key: string]: unknown
}

export interface TenantScopeOptions {
  /**
   * Unscoped base client used only to verify that referenced parent rows belong
   * to the active hospital before a write. In the app this is the base
   * PrismaClient inside lib/prisma.ts.
   */
  client?: ReferenceClient
}

function collectConnectIds(value: unknown): string[] {
  if (value === undefined || value === null) return []
  if (Array.isArray(value)) return value.flatMap((v) => collectConnectIds(v))
  if (!isPlainObject(value)) {
    throw new TenantScopeError('UNSUPPORTED_RELATION_CONNECT', 'Invalid relation connect value')
  }
  if (typeof value.id === 'string' && value.id.length > 0) return [value.id]
  // Compound unique connect objects: Prisma puts the unique fields in one
  // object; if there is no id we cannot verify ownership reliably.
  throw new TenantScopeError(
    'UNSUPPORTED_RELATION_CONNECT',
    'Relation connect must identify the target by id so tenant ownership can be verified'
  )
}

function addReference(
  refs: TenantReference[],
  targetModel: string,
  id: unknown,
  field: string
): void {
  if (!isTenantScopedModel(targetModel)) return
  if (typeof id !== 'string' || id.length === 0) return
  refs.push({ model: targetModel, id, field })
}

function collectRelationWriteReferences(
  value: Record<string, unknown>,
  targetModel: string,
  parentField: string,
  refs: TenantReference[]
): void {
  if ('connect' in value) {
    for (const id of collectConnectIds(value.connect)) {
      addReference(refs, targetModel, id, `${parentField}.connect`)
    }
  }
  if ('set' in value) {
    for (const id of collectConnectIds(value.set)) {
      addReference(refs, targetModel, id, `${parentField}.set`)
    }
  }
  if ('disconnect' in value && value.disconnect !== true && value.disconnect !== false) {
    for (const id of collectConnectIds(value.disconnect)) {
      addReference(refs, targetModel, id, `${parentField}.disconnect`)
    }
  }
  if ('connectOrCreate' in value) {
    mapMaybeArray(value.connectOrCreate, (item) => {
      if (!isPlainObject(item)) return
      if ('connect' in item) {
        for (const id of collectConnectIds(item.connect)) {
          addReference(refs, targetModel, id, `${parentField}.connectOrCreate.connect`)
        }
      }
      if ('create' in item) {
        collectDataReferences(item.create, targetModel, refs)
      }
    })
  }
  if ('create' in value) {
    mapMaybeArray(value.create, (row) => {
      collectDataReferences(row, targetModel, refs)
    })
  }
  if ('createMany' in value) {
    const cm = value.createMany
    if (isPlainObject(cm) && 'data' in cm) {
      mapMaybeArray(cm.data, (row) => collectDataReferences(row, targetModel, refs))
    } else {
      mapMaybeArray(cm, (row) => collectDataReferences(row, targetModel, refs))
    }
  }
  if ('update' in value) {
    mapMaybeArray(value.update, (item) => {
      if (!isPlainObject(item)) return
      collectNestedWhereReference(item, targetModel, `${parentField}.update.where`, refs)
      if ('data' in item) collectDataReferences(item.data, targetModel, refs)
      else collectDataReferences(item, targetModel, refs)
    })
  }
  if ('updateMany' in value) {
    mapMaybeArray(value.updateMany, (item) => {
      if (!isPlainObject(item)) return
      collectNestedWhereReference(item, targetModel, `${parentField}.updateMany.where`, refs)
      if ('data' in item) collectDataReferences(item.data, targetModel, refs)
    })
  }
  if ('upsert' in value) {
    mapMaybeArray(value.upsert, (item) => {
      if (!isPlainObject(item)) return
      collectNestedWhereReference(item, targetModel, `${parentField}.upsert.where`, refs)
      if ('create' in item) collectDataReferences(item.create, targetModel, refs)
      if ('update' in item) collectDataReferences(item.update, targetModel, refs)
    })
  }
  if ('delete' in value) {
    mapMaybeArray(value.delete, (item) => {
      if (!isPlainObject(item)) return
      collectNestedWhereReference(item, targetModel, `${parentField}.delete.where`, refs)
    })
  }
  if ('deleteMany' in value) {
    mapMaybeArray(value.deleteMany, (item) => {
      if (!isPlainObject(item)) return
      collectNestedWhereReference(item, targetModel, `${parentField}.deleteMany.where`, refs)
    })
  }
}

function collectNestedWhereReference(
  item: Record<string, unknown>,
  targetModel: string,
  field: string,
  refs: TenantReference[]
): void {
  const where = item.where
  const id = isPlainObject(where) ? where.id : (where ?? item.id)
  addReference(refs, targetModel, id, field)
}

function collectDataReferences(
  data: unknown,
  model: string | undefined,
  refs: TenantReference[]
): void {
  if (Array.isArray(data)) {
    for (const row of data) collectDataReferences(row, model, refs)
    return
  }
  if (!isPlainObject(data) || !model) return
  const relations = TENANT_MODEL_RELATIONS[model] ?? {}

  // Scalar FKs (patientId, doctorId, userId, …) on this model.
  for (const [relationField, rel] of Object.entries(relations)) {
    if (relationField === 'hospital') continue
    if (!rel.fields?.length) continue
    for (const fk of rel.fields) {
      if (fk === 'hospitalId') continue
      const id = data[fk]
      if (typeof id === 'string') addReference(refs, rel.model, id, fk)
    }
  }

  // Nested relation writes.
  for (const [field, rel] of Object.entries(relations)) {
    if (field === 'hospital') continue
    const value = data[field]
    if (isPlainObject(value) && Object.keys(value).some((k) => RELATION_OP_KEYS.has(k))) {
      collectRelationWriteReferences(value, rel.model, field, refs)
    }
  }
}

function collectReferences(model: string, operation: string, args: unknown): TenantReference[] {
  const refs: TenantReference[] = []
  if (!isPlainObject(args)) return refs
  switch (operation) {
    case 'create':
      collectDataReferences(args.data, model, refs)
      break
    case 'createMany':
    case 'createManyAndReturn':
      collectDataReferences(args.data, model, refs)
      break
    case 'update':
    case 'updateMany':
      collectDataReferences(args.data, model, refs)
      break
    case 'upsert':
      collectDataReferences(args.create, model, refs)
      collectDataReferences(args.update, model, refs)
      break
    default:
      break
  }
  return refs
}

function clientKey(model: string): string {
  return model.charAt(0).toLowerCase() + model.slice(1)
}

async function validateReferences(
  refs: TenantReference[],
  tenantId: string,
  context: ExecutionContext,
  client: ReferenceClient | undefined
): Promise<void> {
  if (refs.length === 0) return
  if (context.kind === 'platform-admin') return
  if (context.kind === 'system') {
    const policy = SYSTEM_POLICIES[context.reason]
    if (policy?.skipReferenceValidation) return
  }
  // Inside an interactive transaction, validate on the transaction's own
  // connection so rows created earlier in the same transaction are visible.
  const activeTx = currentTransactionClient() as ReferenceClient | undefined
  const validator = activeTx ?? client
  if (!validator) {
    throw new TenantScopeError(
      'REFERENCE_VALIDATOR_UNAVAILABLE',
      'Cannot verify tenant ownership of a related record: reference validator client is not configured'
    )
  }

  const unique = new Map<string, TenantReference>()
  for (const ref of refs) unique.set(`${ref.model}:${ref.id}`, ref)

  for (const ref of unique.values()) {
    const delegate = validator[clientKey(ref.model)] as
      { findFirst?: (args: unknown) => Promise<unknown> } | undefined
    if (!delegate || typeof delegate.findFirst !== 'function') {
      throw new TenantScopeError(
        'REFERENCE_VALIDATOR_UNAVAILABLE',
        `Cannot verify ${ref.model} ${ref.id}: model client unavailable`
      )
    }
    const row = await delegate.findFirst({
      where: { id: ref.id, hospitalId: tenantId },
      select: { id: true },
    })
    if (!row) {
      throw new TenantScopeError(
        'CROSS_TENANT_REFERENCE',
        `${ref.model} ${ref.id} referenced by ${ref.field} does not belong to the active clinic`
      )
    }
  }
}

// ---------------------------------------------------------------------------
// Prisma extension
// ---------------------------------------------------------------------------

export function tenantScopeExtension(options: TenantScopeOptions = {}) {
  return {
    name: 'tenant-scope',
    query: {
      $allModels: {
        async $allOperations(params: {
          model?: string
          operation: string
          args: unknown
          query: (args: unknown) => Promise<unknown>
        }) {
          const { model, operation, args, query } = params
          const raw = !model || RAW_OPERATIONS.has(operation)
          const context = validateContext(currentExecutionContext())

          if (raw) {
            assertRawSqlAllowed(context)
            return query(args)
          }

          // Platform-global models (Hospital, auth/session tables, SubscriptionPayment)
          // are not tenant rows. Public lookups (hospital by slug, auth adapter) need
          // these without a context. A malformed explicit context still fails above.
          if (!isTenantScopedModel(model)) {
            return query(args)
          }

          if (!context) {
            throw new TenantScopeError(
              'MISSING_CONTEXT',
              `Tenant-owned model ${model}.${operation} requires explicit tenant context`
            )
          }

          if (context.kind === 'platform-admin') {
            return query(args)
          }

          if (context.kind === 'capability') {
            const allowed = CAPABILITY_MODELS[context.capability]
            if (!allowed?.has(model)) {
              throw new TenantScopeError(
                'MODEL_NOT_ALLOWED',
                `Capability "${context.capability}" may not access ${model}`
              )
            }
            const scoped = scopeTenantArgs(args, operation, context.hospitalId, model)
            const refs = collectReferences(model, operation, scoped)
            await validateReferences(refs, context.hospitalId, context, options.client)
            return query(scoped)
          }

          if (context.kind === 'tenant') {
            const scoped = scopeTenantArgs(args, operation, context.hospitalId, model)
            const refs = collectReferences(model, operation, scoped)
            await validateReferences(refs, context.hospitalId, context, options.client)
            return query(scoped)
          }

          // system context
          const policy = SYSTEM_POLICIES[context.reason]
          if (!policy) {
            throw new TenantScopeError('INVALID_CONTEXT', 'Unknown system context reason')
          }

          if (context.hospitalId) {
            const scopedAllowed =
              policy.scopedModels === 'all' ||
              (policy.scopedModels instanceof Set && policy.scopedModels.has(model))
            // scopedModels in the policy objects is always 'all' or a Set.
            if (!scopedAllowed) {
              throw new TenantScopeError(
                'MODEL_NOT_ALLOWED',
                `System context "${context.reason}" may not access ${model}`
              )
            }
            const scoped = scopeTenantArgs(args, operation, context.hospitalId, model)
            const refs = collectReferences(model, operation, scoped)
            await validateReferences(refs, context.hospitalId, context, options.client)
            return query(scoped)
          }

          // Global system lookups are restricted to named models/operations.
          if (policy.globalModels?.has(model)) {
            const opsAllowed = !policy.globalOperations || policy.globalOperations.has(operation)
            if (!opsAllowed) {
              throw new TenantScopeError(
                'CONTEXT_NOT_ALLOWED',
                `System context "${context.reason}" may not ${operation} ${model}`
              )
            }
            return query(args)
          }
          throw new TenantScopeError(
            'CONTEXT_NOT_ALLOWED',
            `System context "${context.reason}" requires a hospitalId for ${model}.${operation}`
          )
        },
      },
    },
  }
}

/** Whether raw SQL is allowed in the given validated context. */
export function assertRawSqlAllowed(
  context: ExecutionContext | undefined = validateContext(currentExecutionContext())
): void {
  if (!context) {
    throw new TenantScopeError(
      'MISSING_CONTEXT',
      'Raw SQL requires an explicit authorized system context'
    )
  }
  if (context.kind === 'platform-admin') return
  if (context.kind === 'system') {
    const policy = SYSTEM_POLICIES[context.reason]
    if (policy?.rawSql && (!policy.rawNeedsHospital || !!context.hospitalId)) return
  }
  throw new TenantScopeError(
    'RAW_SQL_DENIED',
    'Raw SQL is not permitted in the active execution context'
  )
}

/**
 * Guards top-level raw SQL methods and interactive transaction clients. The
 * Prisma query extension does not see root `$queryRaw`/`$executeRaw` calls on
 * a real client, so this proxy covers the gap (including transaction clients).
 */
const RAW_GUARD = Symbol('raw-sql-guard')

export function withRawSqlGuard<T extends object>(client: T): T {
  if ((client as Record<symbol, unknown>)[RAW_GUARD]) return client
  const proxy = new Proxy(client, {
    get(target, prop) {
      if (prop === RAW_GUARD) return true
      const value = Reflect.get(target, prop, target)
      if (typeof value !== 'function') return value
      if (typeof prop === 'string' && RAW_SQL_METHODS.has(prop)) {
        return (...args: unknown[]) => {
          assertRawSqlAllowed()
          return value.apply(target, args)
        }
      }
      if (prop === '$transaction') {
        return (...args: unknown[]) => {
          if (typeof args[0] === 'function') {
            const callback = args[0] as (tx: object) => unknown
            args[0] = (tx: object) => callback(withRawSqlGuard(tx))
          }
          return value.apply(target, args)
        }
      }
      return value.bind(target)
    },
  })
  return proxy as T
}

/** Legacy helper retained for callers that only need the actor's clinic. */
export function tenantHospitalId(): string | undefined {
  const context = currentExecutionContext()
  if (context && 'hospitalId' in context) return context.hospitalId
  return undefined
}

export type { Operation, ReferenceClient }
