/**
 * Dates and times on the clinic's own clock.
 *
 * Appointments are stored as the clinic's wall-clock date and time
 * (`2027-01-15`, `10:30`), while the server usually runs in UTC. So "has this
 * slot passed?" can't be answered with the server's `getHours()`.
 */
const DEFAULT_TIME_ZONE = 'Asia/Kolkata' // as Hospital.timezone

/** The clinic's date (`YYYY-MM-DD`) and time (`HH:MM`) at a given moment. */
export function clinicNow(
  timeZone: string | null | undefined,
  at: Date = new Date()
): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || DEFAULT_TIME_ZONE,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, value])
  )
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  }
}

/** The moment at which the clinic's clock shows this date and time. */
export function clinicDateTime(
  date: string,
  time: string,
  timeZone: string | null | undefined
): Date {
  const asUtc = Date.parse(`${date}T${time}:00Z`)
  const offsetAt = (moment: number) => {
    const shown = clinicNow(timeZone, new Date(moment))
    return Date.parse(`${shown.date}T${shown.time}:00Z`) - moment
  }
  // The second pass corrects the offset when a clock change lies in between.
  const guess = asUtc - offsetAt(asUtc)
  return new Date(asUtc - offsetAt(guess))
}
