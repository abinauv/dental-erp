/**
 * A clinic's opening hours on one date, for the appointment slot routes.
 *
 * Hospital.workingHours holds one entry per weekday, as onboarding and
 * Settings → Clinic save it:
 *
 *   {"monday": {"open": "09:00", "close": "20:00"}, …, "sunday": {"open": null, "close": null}}
 *
 * (onboarding also stores `"closed": true|false`). A day without both times is
 * closed. An older flat shape, {"start", "end", "lunchStart", "lunchEnd"}, means
 * the same hours every day. Without any hours the clinic is open 09:00–21:00.
 */
export interface ClinicHours {
  start: string
  end: string
  lunchStart: string
  lunchEnd: string
}

export const DEFAULT_CLINIC_HOURS: ClinicHours = {
  start: '09:00',
  end: '21:00',
  lunchStart: '13:00',
  lunchEnd: '14:00',
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/

/** Whether this is a time of day, "9:00" or "18:30". */
export const isTime = (value: unknown): value is string =>
  typeof value === 'string' && TIME.test(value)

/** A doctor's shift, or null when it isn't two times of day (then the clinic's hours apply). */
export function usableShift<T extends { startTime: string; endTime: string }>(
  shift: T | null | undefined
): T | null {
  return shift && isTime(shift.startTime) && isTime(shift.endTime) ? shift : null
}

/**
 * The day of the week of a `YYYY-MM-DD` date, which `new Date()` reads as UTC
 * midnight. Reading it in the server's own time zone would give the day before
 * anywhere west of UTC.
 */
export function weekdayOf(date: Date): number {
  return date.getUTCDay()
}

/** The clinic's hours on `date`, or null when it is closed that day. */
export function clinicHoursOn(
  workingHours: string | null | undefined,
  date: Date
): ClinicHours | null {
  if (!workingHours) return { ...DEFAULT_CLINIC_HOURS }
  let parsed: unknown
  try {
    parsed = JSON.parse(workingHours)
  } catch {
    return { ...DEFAULT_CLINIC_HOURS }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ...DEFAULT_CLINIC_HOURS }
  }
  const hours = parsed as Record<string, unknown>

  // The older flat shape: the same hours every day.
  if (isTime(hours.start) && isTime(hours.end)) {
    return {
      start: hours.start,
      end: hours.end,
      lunchStart: isTime(hours.lunchStart) ? hours.lunchStart : DEFAULT_CLINIC_HOURS.lunchStart,
      lunchEnd: isTime(hours.lunchEnd) ? hours.lunchEnd : DEFAULT_CLINIC_HOURS.lunchEnd,
    }
  }

  const day = hours[DAYS[weekdayOf(date)]] as Record<string, unknown> | null | undefined
  if (!day || day.closed === true || !isTime(day.open) || !isTime(day.close)) return null
  return {
    start: day.open,
    end: day.close,
    lunchStart: DEFAULT_CLINIC_HOURS.lunchStart,
    lunchEnd: DEFAULT_CLINIC_HOURS.lunchEnd,
  }
}
