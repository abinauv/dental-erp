import type { PrismaClient } from './generated/prisma/client'
import { withAuditLog } from './audit-log'
import { tenantScopeExtension, withRawSqlGuard } from './tenant-scope'

/**
 * Applies the production tenant-scope, audit-log and raw-SQL guard extensions
 * to a generated Prisma client. Kept separate from lib/prisma.ts so tests can
 * build the same client against a recording driver adapter without a database.
 */
export function composeTenantClient(baseClient: PrismaClient): PrismaClient {
  const tenantScopedClient = baseClient.$extends(
    tenantScopeExtension({ client: baseClient })
  ) as typeof baseClient
  return withRawSqlGuard(withAuditLog(tenantScopedClient))
}
