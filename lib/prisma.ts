import { PrismaMariaDb } from '@prisma/adapter-mariadb'
import { PrismaClient } from './generated/prisma/client'
import { mariadbPoolConfig } from './database-url'
import { withAuditLog } from './audit-log'
import { tenantScopeExtension } from './tenant-scope'

type Adapter = NonNullable<ConstructorParameters<typeof PrismaClient>[0]['adapter']>

// Prisma 7 talks to MySQL through a JavaScript driver (mariadb) instead of its
// own engine; DATABASE_URL is translated into the driver's settings.
function createAdapter(): Adapter {
  const url = process.env.DATABASE_URL
  if (!url) {
    // `next build` loads this module without a database. Fail on first use,
    // as Prisma did before, rather than on import.
    return {
      provider: 'mysql',
      adapterName: '@prisma/adapter-mariadb',
      connect: () => Promise.reject(new Error('DATABASE_URL is not set')),
    }
  }
  const config = mariadbPoolConfig(url)
  return new PrismaMariaDb(config, { database: config.database })
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

// Every write to a clinic table goes into the audit log (lib/audit-log.ts).
// The tenant-scope extension is applied first so it sees the request's actor
// and adds `hospitalId` filters before the audit log reads a record.
const baseClient = new PrismaClient({
  adapter: createAdapter(),
  log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
})
const tenantScopedClient = baseClient.$extends(tenantScopeExtension()) as typeof baseClient

export const prisma =
  globalForPrisma.prisma ??
  withAuditLog(tenantScopedClient)

// One client per process, in production too: Next.js bundles this module into
// several server chunks (route handlers, pages, proxy.ts), and each copy would
// otherwise open its own pool of connection_limit connections.
globalForPrisma.prisma = prisma

export default prisma
