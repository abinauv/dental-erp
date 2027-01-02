import { randomBytes } from 'node:crypto'
import { BULK_LIMIT } from '@/lib/audit-log'
import { prisma } from '@/lib/prisma'

/**
 * Writing an imported file's rows to the database, many at a time.
 *
 * One row at a time, each waits for the database to answer several times and to
 * save to disk: 3,000 patients took almost a minute, longer than many proxies
 * let a request run. Hundreds of rows in one transaction need a single save.
 *
 * The outcome is that of going through them one by one. A row that can't be
 * saved doesn't take others with it, and without `skipErrors` the import stops
 * at the first bad row and keeps those before it.
 */

export type ImportRow = Record<string, any>
export interface RowError {
  row: number
  message: string
}

/** A row that can't be imported. Without `skipErrors`, `fatal` is what stops the import. */
export class RowProblem extends Error {
  constructor(
    message: string,
    readonly fatal: string = message
  ) {
    super(message)
  }
}

/** Rows per transaction. */
const TRANSACTION_ROWS = 500
/**
 * The same where others take numbers from the same series all the time, as for
 * payments. While a transaction is open, a payment at the desk waits for the
 * number after the last one, which the import has taken already, and then has to
 * look again. So these transactions are short, and after each one the series is
 * left alone for as long as it took.
 */
const SHARED_SERIES_ROWS = 100
/** How often rows get other numbers because someone else took the ones they had. */
const ATTEMPTS = 20

/** Hands out the numbers for records the file has none for. */
export interface NumberSeries {
  /** Continue from the highest number in the database. */
  load(): Promise<void>
  next(): string
  /** The file brought a number of its own. */
  used(number: string): void
}

interface Item {
  row: ImportRow
  data: Record<string, any>
  /** Whether we gave it its number, and may give it another. */
  numbered: boolean
}

interface Table {
  create(args: { data: unknown }): Promise<unknown>
  createMany(args: { data: unknown[] }): Promise<unknown>
  findFirst(args: unknown): Promise<Record<string, string> | null>
}
const table = (client: unknown, model: string) => (client as Record<string, Table>)[model]

/** An id like those Prisma makes (cuid): by time, so rows lie in order on disk. */
let counter = 0
function recordId(): string {
  counter = (counter + 1) % 36 ** 4
  const random = BigInt(`0x${randomBytes(8).toString('hex')}`).toString(36)
  return (
    'c' +
    Date.now().toString(36).padStart(8, '0') +
    counter.toString(36).padStart(4, '0') +
    random.padStart(12, '0').slice(-12)
  )
}

/** The clinic's next numbers for a kind of record: PAT202700001, PAT202700002, … */
class YearNumbers implements NumberSeries {
  private last: string | null = null
  private readonly prefix: string

  constructor(
    private readonly hospitalId: string,
    private readonly model: string,
    private readonly field: string,
    prefix: string
  ) {
    this.prefix = `${prefix}${new Date().getFullYear()}`
  }

  async load(): Promise<void> {
    const highest = await table(prisma, this.model).findFirst({
      where: { hospitalId: this.hospitalId, [this.field]: { startsWith: this.prefix } },
      orderBy: { [this.field]: 'desc' },
      select: { [this.field]: true },
    })
    this.last = highest?.[this.field] ?? null
  }

  next(): string {
    const last = this.last ? parseInt(this.last.slice(this.prefix.length), 10) || 0 : 0
    this.last = `${this.prefix}${String(last + 1).padStart(5, '0')}`
    return this.last
  }

  used(number: string): void {
    if (number.startsWith(this.prefix) && (!this.last || number > this.last)) this.last = number
  }
}

export async function writeRows(options: {
  hospitalId: string
  /** Prisma's name for the table. */
  model: 'patient' | 'appointment' | 'treatment' | 'invoice' | 'payment' | 'inventoryItem'
  /** The column with the record's number, and what new numbers start with or come from. */
  number: { field: string } & ({ prefix: string } | { series: NumberSeries })
  rows: ImportRow[]
  skipErrors: boolean
  /** Problems are added here, in the order of the file. */
  errors: RowError[]
  /** The record for a row, without its number. Throws RowProblem if there can't be one. */
  prepare: (row: ImportRow) => Record<string, any>
}): Promise<{ successCount: number; errorCount: number }> {
  const { hospitalId, model, number, rows, skipErrors, errors, prepare } = options
  let successCount = 0
  const problems: RowError[] = []

  const shared = 'series' in number
  const numbers = shared
    ? number.series
    : new YearNumbers(hospitalId, model, number.field, number.prefix)
  const perTransaction = shared ? SHARED_SERIES_ROWS : TRANSACTION_ROWS

  async function renumber(items: Item[]) {
    if (!items.some((item) => item.numbered)) return
    await numbers.load()
    for (const item of items) {
      if (item.numbered) item.data[number.field] = numbers.next()
      else numbers.used(item.data[number.field])
    }
  }

  async function write(items: Item[], attempt = 1): Promise<void> {
    if (items.length === 0) return
    try {
      if (items.length === 1) {
        await table(prisma, model).create({ data: items[0].data })
      } else {
        await prisma.$transaction(
          async (tx) => {
            // The audit log names each record of a write up to this size.
            for (let i = 0; i < items.length; i += BULK_LIMIT) {
              const part = items.slice(i, i + BULK_LIMIT)
              await table(tx, model).createMany({ data: part.map((item) => item.data) })
            }
          },
          { timeout: 60_000, maxWait: 30_000 }
        )
      }
      successCount += items.length
      return
    } catch (err) {
      // Someone at the desk may have taken a number meanwhile: then there are
      // others now. Or the database picked this one of two that waited for each
      // other. Anything else would only fail again.
      const had = items.map((item) => item.data[number.field])
      await renumber(items)
      const taken = items.some((item, i) => item.data[number.field] !== had[i])
      const deadlock = (err as { code?: string }).code === 'P2034'
      if ((taken || deadlock) && attempt < ATTEMPTS) return write(items, attempt + 1)

      if (items.length === 1) {
        if (!skipErrors) throw err
        problems.push({ row: items[0].row._rowNum, message: (err as Error).message })
        return
      }
    }
    // Nothing of these was saved. Halve them until the bad row is on its own.
    const middle = Math.ceil(items.length / 2)
    for (const half of [items.slice(0, middle), items.slice(middle)]) {
      await renumber(half)
      await write(half)
    }
  }

  for (let start = 0; start < rows.length; start += perTransaction) {
    const items: Item[] = []
    let stop: Error | undefined
    // Others may have recorded something since the last transaction.
    await numbers.load()
    for (const row of rows.slice(start, start + perTransaction)) {
      try {
        const data = { id: recordId(), hospitalId, ...prepare(row) } as Record<string, any>
        const given = row[number.field]
        if (given) numbers.used(String(given))
        data[number.field] = given || numbers.next()
        items.push({ row, data, numbered: !given })
      } catch (err) {
        if (!skipErrors) {
          stop = err instanceof RowProblem ? new Error(err.fatal) : (err as Error)
          break
        }
        problems.push({ row: row._rowNum, message: (err as Error).message })
      }
    }
    const began = performance.now()
    await write(items)
    if (stop) throw stop
    if (shared && start + perTransaction < rows.length) {
      const took = performance.now() - began
      await new Promise((resolve) => setTimeout(resolve, took))
    }
  }

  errors.push(...problems.sort((a, b) => a.row - b.row))
  return { successCount, errorCount: problems.length }
}
