import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Who is making the current request's changes, for the audit log
 * (lib/audit-log.ts). The code that authenticates a request fills it in, and
 * every database write made while handling that request is logged as theirs.
 * Writes made with no actor (scheduled jobs, webhooks, public pages) are logged
 * as the system.
 */
export type AuditSource = 'web' | 'mobile' | 'patient-portal' | 'system'

export interface AuditActor {
  userId?: string
  hospitalId?: string
  source?: AuditSource
  ipAddress?: string
  userAgent?: string
}

/**
 * Explicit execution contexts for tenant isolation.
 *
 * There is deliberately no generic "bypass tenant scope" flag. Code that runs
 * outside an authenticated clinic request must enter one of these named,
 * narrow contexts. The tenant-scope extension (lib/tenant-scope.ts) validates
 * the context, enforces its hospital scope, and fails closed when it is missing
 * or malformed.
 */
export interface TenantContext {
  kind: 'tenant'
  hospitalId: string
}

/** Fixed, auditable reasons for privileged internal work. */
export type SystemReason =
  | 'auth'
  | 'mobile-token'
  | 'user-lookup'
  | 'capability-lookup'
  | 'payment-webhook-lookup'
  | 'audit-write'
  | 'healthcheck'
  | 'reporting'
  | 'cron'
  | 'outbox'
  | 'communication-trigger'
  | 'queue-worker'
  | 'payment-webhook'
  | 'signup'

export interface SystemContext {
  kind: 'system'
  reason: SystemReason
  /**
   * When present, every tenant-owned query in this context is confined to this
   * clinic. Background jobs loop over clinics and enter one context per clinic.
   */
  hospitalId?: string
}

/** Verified public capability-token workflows. */
export type PublicCapability =
  'patient-otp' | 'public-booking' | 'payment-link' | 'staff-invite' | 'email-tracking'

export interface CapabilityContext {
  kind: 'capability'
  capability: PublicCapability
  hospitalId: string
}

/**
 * Reserved for a properly authorized platform administrator. Nothing in the
 * application enters this context yet; no route or client may set it.
 */
export interface PlatformAdminContext {
  kind: 'platform-admin'
  adminId: string
  reason: string
}

export type ExecutionContext =
  TenantContext | SystemContext | CapabilityContext | PlatformAdminContext

interface ContextStore {
  actor: AuditActor
  context?: ExecutionContext
}

// One store per process. Next.js bundles this module into several server
// chunks, so a route's copy and the copy the shared Prisma client
// (lib/prisma) was built with would otherwise be different stores, and the
// client would never see the actor the route set.
const globalForAudit = globalThis as unknown as {
  auditContextStore: AsyncLocalStorage<ContextStore> | undefined
}
const storage = (globalForAudit.auditContextStore ??= new AsyncLocalStorage<ContextStore>())

/**
 * Starts a new, empty actor for the rest of the current request and returns it
 * for the caller to fill in once it knows who is asking.
 *
 * Call it before the first `await` in the function that authenticates. An async
 * function runs synchronously up to its first await, in its caller's context,
 * so the actor set here reaches the route handler that called it and
 * everything the handler awaits afterwards. Set after an await, it would reach
 * only the rest of the authenticating function.
 */
export function beginAuditActor(): AuditActor {
  const actor: AuditActor = {}
  storage.enterWith({ actor })
  return actor
}

/**
 * Establishes the explicit execution context for the rest of the current
 * request, mutating the shared store created by `beginAuditActor()` or
 * `runAsAuditActor()`. Authentication helpers call this after their awaits so
 * the route handler that called them inherits the context.
 */
export function establishExecutionContext(context: ExecutionContext): void {
  if (!context || typeof context !== 'object' || !context.kind) {
    throw new Error('establishExecutionContext requires an explicit context')
  }
  const store = storage.getStore()
  const actor: AuditActor = { ...(store?.actor ?? {}) }
  if ('hospitalId' in context && context.hospitalId) {
    actor.hospitalId = context.hospitalId
  }
  if (store) {
    // Mutate the store the caller's async context already holds. Replacing it
    // with enterWith would only update this callee's context after an await,
    // leaving the route handler it authenticated without a context.
    store.context = context
    if (store.actor) {
      Object.assign(store.actor, actor)
    } else {
      store.actor = actor
    }
  } else {
    storage.enterWith({ actor, context })
  }
}

/**
 * Runs `fn` with `actor` as the one making changes. An actor with a hospitalId
 * maps to tenant context for backward compatibility; an actor without one does
 * NOT grant global tenant access (tenant-owned models fail closed).
 */
function runWithStore<T>(store: ContextStore, fn: () => T): T {
  return storage.run(store, () => {
    const result = fn()
    // Prisma queries are lazy thenables: they only execute when awaited. Keep
    // the async context attached to the continuation so an `await
    // runWithTenantContext(id, () => prisma.model.findMany())` still runs
    // inside the context rather than after `storage.run` has returned.
    if (result && typeof (result as { then?: unknown }).then === 'function') {
      return (async () => await result)() as unknown as T
    }
    return result
  })
}

export function runAsAuditActor<T>(actor: AuditActor, fn: () => T): T {
  const context: ExecutionContext | undefined = actor.hospitalId
    ? { kind: 'tenant', hospitalId: actor.hospitalId }
    : undefined
  return runWithStore({ actor, context }, fn)
}

function withContext<T>(context: ExecutionContext, fn: () => T): T {
  const current = storage.getStore()
  const previousContext = currentExecutionContext()
  // Never let a clinic-scoped request or capability switch itself into another
  // clinic merely by calling a helper that takes a hospitalId. Leaving a
  // pinned context for a global system lookup remains allowed for explicit
  // internal work (e.g. audit writes).
  if (
    previousContext &&
    'hospitalId' in previousContext &&
    previousContext.hospitalId &&
    'hospitalId' in context &&
    context.hospitalId &&
    previousContext.hospitalId !== context.hospitalId
  ) {
    throw new Error('Refusing to switch hospital context from one clinic to another')
  }
  const actor: AuditActor = { ...(current?.actor ?? {}) }
  if ('hospitalId' in context && context.hospitalId) {
    actor.hospitalId = context.hospitalId
  }
  if (context.kind === 'platform-admin' && !actor.userId) {
    actor.userId = context.adminId
  }
  return runWithStore({ actor, context }, fn)
}

/** Authenticated clinic staff/patient request scoped to one hospital. */
export function runWithTenantContext<T>(hospitalId: string, fn: () => T, actor?: AuditActor): T {
  if (!hospitalId || typeof hospitalId !== 'string') {
    throw new Error('runWithTenantContext requires a hospitalId')
  }
  if (actor) {
    return runWithStore(
      { actor: { ...actor, hospitalId }, context: { kind: 'tenant', hospitalId } },
      fn
    )
  }
  return withContext({ kind: 'tenant', hospitalId }, fn)
}

/** Explicitly authorized internal/background work. */
export function runWithSystemContext<T>(
  options: { reason: SystemReason; hospitalId?: string },
  fn: () => T
): T {
  if (!options?.reason) throw new Error('runWithSystemContext requires a reason')
  if (options.hospitalId !== undefined && !options.hospitalId) {
    throw new Error('runWithSystemContext hospitalId, when provided, must be non-empty')
  }
  return withContext({ kind: 'system', reason: options.reason, hospitalId: options.hospitalId }, fn)
}

/** Verified public capability token pinned to the resolved clinic. */
export function runWithCapabilityContext<T>(
  options: { capability: PublicCapability; hospitalId: string },
  fn: () => T
): T {
  if (!options?.capability) throw new Error('runWithCapabilityContext requires a capability')
  if (!options.hospitalId || typeof options.hospitalId !== 'string') {
    throw new Error('runWithCapabilityContext requires a hospitalId')
  }
  return withContext(
    { kind: 'capability', capability: options.capability, hospitalId: options.hospitalId },
    fn
  )
}

/** Reserved for a properly authorized platform administrator. */
export function runWithPlatformAdminContext<T>(
  options: { adminId: string; reason: string },
  fn: () => T
): T {
  if (!options?.adminId || !options?.reason) {
    throw new Error('runWithPlatformAdminContext requires adminId and reason')
  }
  return withContext(
    { kind: 'platform-admin', adminId: options.adminId, reason: options.reason },
    fn
  )
}

// Active interactive transaction client for relation-ownership validation.
// Tenant-scope uses this so a row created earlier in the same transaction is
// visible when a later write in that transaction references it.
const globalForTransaction = globalThis as unknown as {
  activeTransactionClient: AsyncLocalStorage<{ client: unknown }> | undefined
}
const activeTransaction = (globalForTransaction.activeTransactionClient ??= new AsyncLocalStorage<{
  client: unknown
}>())

export function runWithTransactionClient<T>(client: unknown, fn: () => T): T {
  return activeTransaction.run({ client }, fn)
}

export function currentTransactionClient(): unknown | undefined {
  return activeTransaction.getStore()?.client
}

/** The clinic the active explicit context is pinned to, if any. */
export function currentContextHospitalId(): string | undefined {
  const context = currentExecutionContext()
  return context && 'hospitalId' in context ? context.hospitalId : undefined
}

/**
 * Reject work whose payload names a different clinic than the active pinned
 * context. Background jobs and route handlers both pass the clinic in their
 * payload/arguments; a mismatch is a bug or a spoof attempt, never valid work.
 */
export function assertHospitalContextMatches(hospitalId: string): void {
  if (!hospitalId || typeof hospitalId !== 'string') {
    throw new Error('hospitalId is required')
  }
  const active = currentContextHospitalId()
  if (active && active !== hospitalId) {
    throw new Error('Refusing to operate on a different clinic than the active context')
  }
}

export function currentAuditActor(): AuditActor | undefined {
  return storage.getStore()?.actor
}

/**
 * The active explicit context. Legacy `runAsAuditActor({ hospitalId })` (and
 * `beginAuditActor()` followed by auth filling in actor.hospitalId) is treated
 * as tenant context. An actor with only a userId/source has NO context.
 */
export function currentExecutionContext(): ExecutionContext | undefined {
  const store = storage.getStore()
  if (!store) return undefined
  if (store.context) return store.context
  const hospitalId = store.actor?.hospitalId
  if (typeof hospitalId === 'string' && hospitalId.length > 0) {
    return { kind: 'tenant', hospitalId }
  }
  return undefined
}

/** A User-Agent as the AuditLog column holds it (VARCHAR(191)). */
export function auditUserAgent(value: string | null | undefined): string | undefined {
  return value ? value.slice(0, 191) : undefined
}
