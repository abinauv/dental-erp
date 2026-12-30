import { PrismaMariaDb } from '@prisma/adapter-mariadb'
import { PrismaClient } from './generated/prisma/client'
import { mariadbPoolConfig } from './database-url'
import { composeTenantClient } from './prisma-client'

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
  basePrisma?: PrismaClient
  prisma?: PrismaClient
}

// One base client and one final client per process, in production too: Next.js
// bundles this module into several server chunks (route handlers, pages,
// proxy.ts), and each copy would otherwise open its own pool of connections.
const baseClient =
  globalForPrisma.basePrisma ??
  new PrismaClient({
    adapter: createAdapter(),
    log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
  })
globalForPrisma.basePrisma = baseClient

// Every write to a clinic table goes into the audit log (lib/audit-log.ts).
// The tenant-scope extension is applied first so it sees the request's actor
// and adds `hospitalId` filters before the audit log reads a record. Relation
// ownership checks use the unscoped base client for validation reads only.
export const prisma: PrismaClient = globalForPrisma.prisma ?? composeTenantClient(baseClient)

globalForPrisma.prisma = prisma

export default prisma
