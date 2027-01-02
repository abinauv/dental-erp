import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  columnDates,
  parseDate,
  parseDateTime,
  parsePastDate,
  unclearDateWarning,
} from '@/lib/import/dates'
import { parseFile } from '@/lib/import/parsers'
import { coerceValue, ENTITY_SCHEMAS } from '@/lib/import/schema-definitions'

const iso = (date: Date | null) => date && date.toISOString().slice(0, 10)

describe('how a column of dates is written', () => {
  it.each([
    ['25-04-2020 can only be day first', ['03-04-2020', '25-04-2020'], 'day-month-year'],
    ['03-14-2020 can only be month first', ['03-04-2020', '03-14-2020'], 'month-day-year'],
    ['whatever the separator', ['03.04.1980', '', '25.04.1980'], 'day-month-year'],
    ['also with a time', ['03/04/2020 09:30', '12/31/2020 10:00'], 'month-day-year'],
  ])('%s', (_, values, order) => {
    // Clear whatever the clinic's country is.
    expect(columnDates(values, 'IN')).toEqual({ order })
    expect(columnDates(values, 'US')).toEqual({ order })
  })

  it('goes by the clinic when every date could be either, and says so', () => {
    const values = ['2020-01-05', '05-05-2020', '03-04-2020', '01-02-2020']
    const unclear = { index: 2, value: '03-04-2020' }
    expect(columnDates(values, 'IN')).toEqual({ order: 'day-month-year', unclear })
    expect(columnDates(values, 'DE')).toEqual({ order: 'day-month-year', unclear })
    expect(columnDates(values, undefined)).toEqual({ order: 'day-month-year', unclear })
    expect(columnDates(values, 'US')).toEqual({ order: 'month-day-year', unclear })
  })

  it('says so when the dates contradict each other', () => {
    expect(columnDates(['25-04-2020', '03-14-2020', '03-04-2020'], 'IN')).toEqual({
      order: 'day-month-year',
      unclear: { index: 2, value: '03-04-2020' },
    })
  })

  it('has nothing to say about other dates', () => {
    expect(columnDates(['2020-04-03', '3 Apr 2020', '', undefined])).toEqual({
      order: 'day-month-year',
      unclear: undefined,
    })
  })

  it('spells the date out in the warning', () => {
    expect(unclearDateWarning('03-04-2020', 'day-month-year')).toContain(
      'day-month-year: 03-04-2020 is 3 April 2020.'
    )
    expect(unclearDateWarning('03-04-2020', 'month-day-year')).toContain(
      'month-day-year: 03-04-2020 is 4 March 2020.'
    )
  })
})

describe('reading one date', () => {
  it.each([
    ['03-04-2020', '2020-04-03', '2020-03-04'],
    ['03/04/2020', '2020-04-03', '2020-03-04'],
    ['03.04.2020', '2020-04-03', '2020-03-04'],
    ['3-4-20', '2020-04-03', '2020-03-04'],
    ['03-04-80', '1980-04-03', '1980-03-04'],
    ['25-04-2020', '2020-04-25', null],
    // Never read the other way round, nor rolled over into another month or year.
    ['03-14-2020', null, '2020-03-14'],
    ['31-02-2020', null, null],
    // The same in any order.
    ['2020-04-03', '2020-04-03', '2020-04-03'],
    ['3 Apr 2020', '2020-04-03', '2020-04-03'],
    ['not a date', null, null],
    // Exports often give a date a time it doesn't have.
    ['03/04/2020 00:00', '2020-04-03', '2020-03-04'],
    ['03-04-2020 12:00:00 AM', '2020-04-03', '2020-03-04'],
    ['25.04.2020 00:00:00', '2020-04-25', null],
    ['2020-04-03T00:00:00', '2020-04-03', '2020-04-03'],
  ])('%s', (text, dayFirst, monthFirst) => {
    expect(iso(parseDate(text, 'day-month-year'))).toBe(dayFirst)
    expect(iso(parseDate(text, 'month-day-year'))).toBe(monthFirst)
  })

  it('gives midnight UTC, whatever the server’s time zone', () => {
    for (const text of ['03-04-2020', '2020-04-03', '3 Apr 2020', '2020-04-03 00:00:00']) {
      expect(parseDate(text)!.toISOString()).toBe('2020-04-03T00:00:00.000Z')
    }
  })

  it('keeps the time of a date and time', () => {
    const local = (date: Date | null) =>
      date && [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours()]
    expect(local(parseDateTime('03-04-2020 14:30'))).toEqual([2020, 4, 3, 14])
    expect(local(parseDateTime('03/04/2020 2:30 PM', 'month-day-year'))).toEqual([2020, 3, 4, 14])
    expect(local(parseDateTime('2020-04-03T14:30:00'))).toEqual([2020, 4, 3, 14])
    expect(parseDateTime('03-14-2020 14:30')).toBeNull()
    // A payment's date may come with the time it was made.
    expect(local(parseDate('03-04-2020 14:30'))).toEqual([2020, 4, 3, 14])
    expect(parseDate('2020-04-03T09:00:00Z')!.toISOString()).toBe('2020-04-03T09:00:00.000Z')
  })
})

describe('birth dates', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-02T09:00:00Z') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const fieldOf = (entity: string, name: string) =>
    ENTITY_SCHEMAS[entity].fields.find((f) => f.name === name)!

  it.each([
    ['03-04-49', '1949-04-03'],
    ['03/04/38', '1938-04-03'],
    ['03-04-27', '1927-04-03'],
    ['29.02.28', '1928-02-29'],
    ['3-Apr-49', '1949-04-03'],
    ['03-04-49 00:00', '1949-04-03'],
    ['03-04-50', '1950-04-03'],
    // Already past: the child rather than the centenarian.
    ['31-12-26', '2026-12-31'],
    ['01-01-27', '2027-01-01'],
    // Written out, a year is never changed.
    ['03-04-1926', '1926-04-03'],
    ['03-04-2026', '2026-04-03'],
  ])('%s is %s', (text, day) => {
    for (const entity of ['patients', 'staff']) {
      expect(iso(coerceValue(text, fieldOf(entity, 'dateOfBirth')).value)).toBe(day)
    }
  })

  it('may be today where the clinic is, when it is still yesterday here', () => {
    vi.setSystemTime(new Date('2027-01-02T20:00:00Z'))
    expect(iso(parsePastDate('03-01-27'))).toBe('2027-01-03')
    expect(iso(parsePastDate('04-01-27'))).toBe('1927-01-04')
  })

  it.each(['03-04-2049', '2049-04-03', '3 Apr 2049', '03/04/2049 00:00'])(
    '%s is refused',
    (text) => {
      expect(coerceValue(text, fieldOf('patients', 'dateOfBirth'))).toEqual({
        value: null,
        error: `"${text}" is in the future`,
      })
    }
  )

  it('are the only dates this is about', () => {
    for (const [entity, name] of [
      ['invoices', 'dueDate'],
      ['appointments', 'scheduledDate'],
      ['payments', 'paymentDate'],
      ['staff', 'joiningDate'],
    ]) {
      expect(iso(coerceValue('03-04-27', fieldOf(entity, name)).value)).toBe('2027-04-03')
    }
  })

  it('are shown that way in the warning about an unclear column', () => {
    expect(unclearDateWarning('03-04-49', 'day-month-year', true)).toContain('3 April 1949')
    expect(unclearDateWarning('03-04-49', 'day-month-year')).toContain('3 April 2049')
  })
})

describe('the same dates from CSV and Excel', () => {
  const field = ENTITY_SCHEMAS.patients.fields.find((f) => f.name === 'dateOfBirth')!

  async function read(content: Buffer, type: string) {
    const { rows } = await parseFile(content, type)
    const { order } = columnDates(rows.map((row) => row.DOB))
    return rows.map((row) => iso(coerceValue(row.DOB, field, order).value))
  }

  it.each(['-', '/', '.'])('written as text with %s', async (separator) => {
    const values = ['03-04-1980', '25-04-1980', '12-11-1975'].map((v) =>
      v.replaceAll('-', separator)
    )
    const right = ['1980-04-03', '1980-04-25', '1975-11-12']

    const csv = Buffer.from(`DOB,N\n${values.map((v) => `${v},x`).join('\n')}`)
    expect(await read(csv, 'csv')).toEqual(right)

    const ExcelJS = (await import('exceljs')).default
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('Patients')
    sheet.addRows([['DOB', 'N'], ...values.map((v) => [v, 'x'])])
    const xlsx = Buffer.from((await workbook.xlsx.writeBuffer()) as ArrayBuffer)
    expect(await read(xlsx, 'xlsx')).toEqual(right)
  })
})
