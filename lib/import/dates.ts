/**
 * Reading dates in imported files.
 *
 *   2020-04-03, and real dates in an Excel file   always 3 April
 *   3 Apr 2020                                    always 3 April
 *   03-04-2020, 03/04/2020, 03.04.2020            depends on the file, see below
 *
 * 03-04-2020 is 3 April in India and Europe and 4 March in the US, and a wrong
 * birth date is not something anyone notices. So the whole column decides: one
 * 25-04-2020 in it can only be day-month-year, and then so is the rest. If every
 * date in it could be either, it is read the way the clinic's country writes
 * dates, and the import's check step says so before anything is saved.
 *
 * A two-digit year is this century's up to 49. But nobody is born in the
 * future, so 03-04-49 is a birth date of 1949, and a due date of 2049.
 */
export type DateOrder = 'day-month-year' | 'month-day-year'

const NUMERIC = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4}|\d{2})$/

/** How a country writes 3 April 2020 in numbers. */
export function dateOrderOf(country: string | null | undefined): DateOrder {
  return country === 'US' ? 'month-day-year' : 'day-month-year'
}

export interface ColumnDates {
  order: DateOrder
  /**
   * A date in the column that could be read either way, when nothing in the
   * column says which: no date in it is clear, or they contradict each other.
   */
  unclear?: { index: number; value: string }
}

/** How the dates of one column are written. Dates with a time count too. */
export function columnDates(
  values: readonly (string | undefined)[],
  country?: string | null
): ColumnDates {
  let dayFirst = false
  let monthFirst = false
  let either: ColumnDates['unclear']
  values.forEach((value, index) => {
    const date = NUMERIC.exec((value ?? '').trim().split(/[\sT]/)[0])
    if (!date) return
    const [first, second] = [Number(date[1]), Number(date[3])]
    if (first > 12 && second <= 12) dayFirst = true
    else if (second > 12 && first <= 12) monthFirst = true
    else if (first !== second) either ??= { index, value: date[0] }
  })
  if (dayFirst !== monthFirst) return { order: dayFirst ? 'day-month-year' : 'month-day-year' }
  return { order: dateOrderOf(country), unclear: either }
}

/** columnDates for each field of an import that holds dates. */
export function fileDates(
  fields: readonly { name: string; type: string }[],
  rows: readonly Record<string, string>[],
  /** Which of the file's columns each field is taken from. */
  columns: Record<string, string>,
  country?: string | null
): Record<string, ColumnDates> {
  const dates: Record<string, ColumnDates> = {}
  for (const { name, type } of fields) {
    const column = columns[name]
    if (!column || (type !== 'date' && type !== 'datetime')) continue
    dates[name] = columnDates(
      rows.map((row) => row[column]),
      country
    )
  }
  return dates
}

/** What the check step says about a column that could be read either way. */
export function unclearDateWarning(value: string, order: DateOrder, past = false): string {
  const date = past ? parsePastDate(value, order) : parseDate(value, order)
  // Written out, it is the same in every country.
  const day = date?.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
  return (
    `The dates in this column could be read two ways. They are taken as ${order}: ` +
    `${value} is ${day}. If that is wrong, write them as 2020-04-25 in the file and upload it again.`
  )
}

/** A date followed by a time, as the two. */
const WITH_TIME = /^(.*?\d)(?:T|\s+)(\d{1,2}:\d{2}.*)$/
/** What exports write after a date that has no time. */
const MIDNIGHT = /^(0?0:00(:00(\.0+)?)?|12:00(:00)? ?AM)$/i

/**
 * The day a cell names, as midnight UTC, which is also what 2020-04-03 and the
 * dates of Excel files become. A time other than midnight is kept. Null if it
 * isn't a date, or not one in `order`: it is never read the other way round.
 */
export function parseDate(value: string, order: DateOrder = 'day-month-year'): Date | null {
  let text = (value ?? '').trim()
  const [, day, time] = WITH_TIME.exec(text) ?? []
  if (time) {
    if (!MIDNIGHT.test(time)) return parseDateTime(text, order)
    text = day
  }
  if (!text) return null

  const numeric = NUMERIC.exec(text)
  if (numeric) {
    const [first, second] = [Number(numeric[1]), Number(numeric[3])]
    const [day, month] = order === 'month-day-year' ? [second, first] : [first, second]
    let year = Number(numeric[4])
    // Two digits: 50–99 are the 1900s, as JavaScript has it.
    if (numeric[4].length === 2) year += year < 50 ? 2000 : 1900
    const date = new Date(Date.UTC(year, month - 1, day))
    // 31-02-2020 would roll over into March.
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null
  }

  // 2020-04-03, 3 Apr 2020, and whatever else JavaScript can read.
  const date = new Date(text)
  if (Number.isNaN(date.getTime())) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return date
  // It takes these as midnight on the server's clock.
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
}

/** Whether it is later than today everywhere on earth: the clinic may be hours ahead of us. */
export function isFuture(date: Date): boolean {
  return date.getTime() > Date.now() + 14 * 60 * 60 * 1000
}

/**
 * As parseDate, for a day that can't be in the future, such as a birth date: if
 * it would be, a two-digit year belongs to the century before. A year written
 * out is left as it is, for the caller to refuse.
 */
export function parsePastDate(value: string, order?: DateOrder): Date | null {
  const date = parseDate(value, order)
  if (date && isFuture(date) && !/\d{4}/.test(value)) {
    date.setUTCFullYear(date.getUTCFullYear() - 100)
  }
  return date
}

/** The moment a cell names. A time without a zone is on the server's clock. */
export function parseDateTime(value: string, order: DateOrder = 'day-month-year'): Date | null {
  const text = (value ?? '').trim()
  const [, day, time] = WITH_TIME.exec(text) ?? []
  let at: Date | null
  if (day && NUMERIC.test(day)) {
    const date = parseDate(day, order)
    at = date && new Date(`${date.toISOString().slice(0, 10).replaceAll('-', '/')} ${time}`)
  } else {
    at = NUMERIC.test(text) ? parseDate(text, order) : new Date(text)
  }
  return at && !Number.isNaN(at.getTime()) ? at : null
}
