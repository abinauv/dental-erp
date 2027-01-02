import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => import('../__mocks__/prisma'))

import { prisma } from '@/lib/prisma'
import { numberMatches } from '@/lib/record-search'

// Some queries name the index to use. MySQL ignores a name it doesn't know, so
// a renamed or dropped index would make them slow again without any error.

const ROOT = process.cwd()
const MIGRATIONS = join(ROOT, 'prisma', 'migrations')

/** Every index the migrations create, as `Table.index`, less those they drop. */
function indexes(): Set<string> {
  const found = new Set<string>()
  const folders = readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  for (const folder of folders) {
    const sql = readFileSync(join(MIGRATIONS, folder, 'migration.sql'), 'utf8')
    for (const statement of sql.split(';')) {
      const create = /CREATE (?:UNIQUE )?INDEX `(\w+)` ON `(\w+)`/.exec(statement)
      if (create) found.add(`${create[2]}.${create[1]}`)
      const drop = /DROP INDEX `(\w+)` ON `(\w+)`/.exec(statement)
      if (drop) found.delete(`${drop[2]}.${drop[1]}`)
      const table = /(?:CREATE|ALTER) TABLE `(\w+)`/.exec(statement)
      if (!table) continue
      for (const [, name] of statement.matchAll(/(?:ADD )?(?:UNIQUE )?INDEX `(\w+)`\s*\(/g)) {
        found.add(`${table[1]}.${name}`)
      }
      for (const [, name] of statement.matchAll(/DROP INDEX `(\w+)`/g)) {
        found.delete(`${table[1]}.${name}`)
      }
    }
  }
  return found
}

/** The `Table.index` pairs named by hints in the source, e.g. INDEX(`Payment` `…_idx`). */
function hints(text: string): string[] {
  return [...text.matchAll(/INDEX\(\\?`(\w+)\\?` \\?`(\w+)\\?`\)/g)].map(
    ([, table, index]) => `${table}.${index}`
  )
}

function sources(folder: string): string[] {
  return readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/^generated/.test(file))
    .map((file) => readFileSync(join(ROOT, folder, file), 'utf8'))
}

describe('index hints', () => {
  const existing = indexes()

  beforeEach(() => vi.clearAllMocks())

  it('name indexes that exist', () => {
    const named = [...new Set([...sources('app'), ...sources('lib')].flatMap(hints))]
    expect(named).toContain('Payment.Payment_hospitalId_status_createdAt_amount_idx')
    expect(named.filter((name) => !existing.has(name))).toEqual([])
  })

  it.each(['Appointment', 'Invoice', 'Treatment', 'Prescription'] as const)(
    'name an index that exists when searching %s numbers',
    async (table) => {
      vi.mocked(prisma.$queryRaw).mockResolvedValue([])
      await numberMatches(table, 'h1', 'x')
      const [, hint] = vi.mocked(prisma.$queryRaw).mock.calls[0] as unknown as [
        unknown,
        { sql: string },
      ]
      const [name] = hints(hint.sql)
      expect(name).toMatch(new RegExp(`^${table}\\.`))
      expect(existing.has(name)).toBe(true)
    }
  )
})
