import { beforeEach, describe, expect, it, vi } from 'vitest'

/** A stand-in for the patient table: unique numbers, and transactions that undo. */
const db = vi.hoisted(() => {
  const state = {
    rows: [] as any[],
    transactions: 0,
    singles: 0,
    onTransaction: () => {},
    onCreate: () => {},
  }
  const check = (data: any) => {
    if (data.phone === 'bad') throw new Error('Invalid value for phone')
    if (state.rows.some((row) => row.patientId === data.patientId)) {
      throw new Error(`Unique constraint failed: ${data.patientId}`)
    }
    state.rows.push(data)
  }
  const patient = {
    findFirst: async ({ where }: any) =>
      state.rows
        .filter((row) => row.patientId.startsWith(where.patientId.startsWith))
        .sort((a, b) => (a.patientId < b.patientId ? 1 : -1))[0] ?? null,
    create: async ({ data }: any) => {
      state.singles++
      state.onCreate()
      check(data)
    },
    createMany: async ({ data }: any) => data.forEach(check),
  }
  const prisma = {
    patient,
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => {
      state.transactions++
      state.onTransaction()
      const before = [...state.rows]
      try {
        return await run({ patient })
      } catch (err) {
        state.rows = before
        throw err
      }
    },
  }
  return { state, prisma }
})

vi.mock('@/lib/prisma', () => ({ prisma: db.prisma, default: db.prisma }))

import { RowProblem, writeRows, type NumberSeries, type RowError } from '@/lib/import/write-rows'

const year = new Date().getFullYear()
const number = (n: number) => `PAT${year}${String(n).padStart(5, '0')}`
const rows = (count: number, change: Record<number, object> = {}) =>
  Array.from({ length: count }, (_, i) => ({
    _rowNum: i + 1,
    name: `P${i + 1}`,
    phone: String(i),
    ...change[i + 1],
  }))

async function run(list: any[], skipErrors: boolean, series?: NumberSeries) {
  const errors: RowError[] = []
  const result = await writeRows({
    hospitalId: 'h1',
    model: 'patient',
    number: { field: 'patientId', ...(series ? { series } : { prefix: 'PAT' }) },
    rows: list,
    skipErrors,
    errors,
    prepare: (row) => {
      if (!row.name) throw new RowProblem('No name', `Row ${row._rowNum}: no name`)
      return { firstName: row.name, phone: row.phone }
    },
  })
  return { ...result, errors }
}

describe('writing imported rows', () => {
  beforeEach(() => {
    Object.assign(db.state, {
      rows: [],
      transactions: 0,
      singles: 0,
      onTransaction: () => {},
      onCreate: () => {},
    })
  })

  it('saves hundreds of rows at a time, numbered in the order of the file', async () => {
    const result = await run(rows(1200), false)
    expect(result).toEqual({ successCount: 1200, errorCount: 0, errors: [] })
    expect(db.state.transactions).toBe(3)
    expect(db.state.rows.map((row) => row.patientId)).toEqual(
      Array.from({ length: 1200 }, (_, i) => number(i + 1))
    )
    expect(db.state.rows.every((row) => row.hospitalId === 'h1')).toBe(true)
    expect(new Set(db.state.rows.map((row) => row.id)).size).toBe(1200)
    expect(db.state.rows[0].id).toMatch(/^c[a-z0-9]{24}$/)
  })

  it('continues after the numbers in the database and in the file', async () => {
    db.state.rows = [{ patientId: number(41) }]
    await run(rows(3, { 2: { patientId: number(50) } }), false)
    expect(db.state.rows.slice(1).map((row) => row.patientId)).toEqual([
      number(42),
      number(50),
      number(51),
    ])
  })

  it('leaves out only the bad rows, and says which', async () => {
    const list = rows(600, { 7: { name: '' }, 300: { phone: 'bad' }, 599: { phone: 'bad' } })
    const result = await run(list, true)
    expect(result.successCount).toBe(597)
    expect(result.errorCount).toBe(3)
    expect(result.errors).toEqual([
      { row: 7, message: 'No name' },
      { row: 300, message: 'Invalid value for phone' },
      { row: 599, message: 'Invalid value for phone' },
    ])
    expect(db.state.rows.map((row) => row.firstName)).toEqual(
      list.filter((row) => ![7, 300, 599].includes(row._rowNum)).map((row) => row.name)
    )
    // Found by halving, not by going back to one row at a time.
    expect(db.state.singles).toBeLessThan(10)
  })

  it('without skipping, stops at the first bad row and keeps those before it', async () => {
    await expect(run(rows(20, { 12: { name: '' } }), false)).rejects.toThrow('Row 12: no name')
    expect(db.state.rows).toHaveLength(11)

    db.state.rows = []
    await expect(run(rows(20, { 12: { phone: 'bad' } }), false)).rejects.toThrow('Invalid value')
    expect(db.state.rows).toHaveLength(11)
  })

  it('refuses a number the file uses twice, as one row at a time would', async () => {
    const taken = { patientId: 'OLD-1' }
    const result = await run(rows(10, { 3: taken, 8: taken }), true)
    expect(result.successCount).toBe(9)
    expect(result.errors).toEqual([{ row: 8, message: 'Unique constraint failed: OLD-1' }])
  })

  it('takes new numbers when someone at the desk took one meanwhile', async () => {
    db.state.onTransaction = () => {
      db.state.onTransaction = () => {}
      db.state.rows.push({ patientId: number(1), firstName: 'At the desk' })
    }
    const result = await run(rows(100), false)
    expect(result.successCount).toBe(100)
    // Together again, not in halves
    expect(db.state.transactions).toBe(2)
    expect(db.state.rows).toHaveLength(101)
    expect(new Set(db.state.rows.map((row) => row.patientId)).size).toBe(101)
  })

  it('looks again each time when others keep taking its number', async () => {
    let others = 0
    db.state.onCreate = () => {
      if (others < 3) db.state.rows.push({ patientId: number(++others), firstName: 'At the desk' })
    }
    expect((await run(rows(1), false)).successCount).toBe(1)
    expect(db.state.rows.at(-1)).toMatchObject({ patientId: number(4), firstName: 'P1' })
  })

  it('tries again when the database picked it of two that waited for each other', async () => {
    let times = 0
    db.state.onCreate = () => {
      if (++times === 1) throw Object.assign(new Error('deadlock'), { code: 'P2034' })
    }
    const result = await run(rows(1, { 1: { patientId: 'OLD-1' } }), true)
    expect(result).toEqual({ successCount: 1, errorCount: 0, errors: [] })
  })

  it('does not try a row again that fails for another reason', async () => {
    const result = await run(rows(1, { 1: { phone: 'bad' } }), true)
    expect(result.errors).toEqual([{ row: 1, message: 'Invalid value for phone' }])
    expect(db.state.singles).toBe(1)
  })

  it('lets others have a number of a shared series between its transactions', async () => {
    let last = 0
    const series = { load: async () => {}, next: () => `N${++last}`, used: () => {} }
    let turns = 0
    db.state.onTransaction = () => {
      setTimeout(() => turns++)
    }
    const result = await run(rows(250), false, series)
    expect(result.successCount).toBe(250)
    expect(db.state.transactions).toBe(3)
    expect(turns).toBeGreaterThanOrEqual(2)
  })
})
