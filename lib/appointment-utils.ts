import { formatDate as formatDateI18n } from '@/lib/i18n/format'

// Appointment status colors and labels
export const appointmentStatusConfig: Record<
  string,
  { label: string; color: string; bgColor: string }
> = {
  SCHEDULED: {
    label: 'Scheduled',
    color: 'text-blue-700',
    bgColor: 'bg-blue-100',
  },
  CONFIRMED: {
    label: 'Confirmed',
    color: 'text-indigo-700',
    bgColor: 'bg-indigo-100',
  },
  CHECKED_IN: {
    label: 'Checked In',
    color: 'text-amber-700',
    bgColor: 'bg-amber-100',
  },
  IN_PROGRESS: {
    label: 'In Progress',
    color: 'text-purple-700',
    bgColor: 'bg-purple-100',
  },
  COMPLETED: {
    label: 'Completed',
    color: 'text-green-700',
    bgColor: 'bg-green-100',
  },
  CANCELLED: {
    label: 'Cancelled',
    color: 'text-muted-foreground',
    bgColor: 'bg-muted',
  },
  NO_SHOW: {
    label: 'No Show',
    color: 'text-red-700',
    bgColor: 'bg-red-100',
  },
  RESCHEDULED: {
    label: 'Rescheduled',
    color: 'text-orange-700',
    bgColor: 'bg-orange-100',
  },
}

export const appointmentTypeConfig: Record<
  string,
  { label: string; color: string; bgColor: string }
> = {
  CONSULTATION: {
    label: 'Consultation',
    color: 'text-blue-700',
    bgColor: 'bg-blue-50',
  },
  PROCEDURE: {
    label: 'Procedure',
    color: 'text-purple-700',
    bgColor: 'bg-purple-50',
  },
  FOLLOW_UP: {
    label: 'Follow Up',
    color: 'text-teal-700',
    bgColor: 'bg-teal-50',
  },
  EMERGENCY: {
    label: 'Emergency',
    color: 'text-red-700',
    bgColor: 'bg-red-50',
  },
  CHECK_UP: {
    label: 'Check Up',
    color: 'text-green-700',
    bgColor: 'bg-green-50',
  },
}

export const priorityConfig: Record<string, { label: string; color: string; bgColor: string }> = {
  LOW: {
    label: 'Low',
    color: 'text-muted-foreground',
    bgColor: 'bg-muted',
  },
  NORMAL: {
    label: 'Normal',
    color: 'text-blue-600',
    bgColor: 'bg-blue-100',
  },
  HIGH: {
    label: 'High',
    color: 'text-orange-600',
    bgColor: 'bg-orange-100',
  },
  URGENT: {
    label: 'Urgent',
    color: 'text-red-600',
    bgColor: 'bg-red-100',
  },
}

// Format time string (24h to 12h format)
export function formatTime(time: string): string {
  const [hours, minutes] = time.split(':').map(Number)
  const period = hours >= 12 ? 'PM' : 'AM'
  const displayHours = hours % 12 || 12
  return `${displayHours}:${String(minutes).padStart(2, '0')} ${period}`
}

// Format date for display. Delegates to the locale-aware formatter (defaults to
// the app default locale) so there is no hardcoded locale here; call sites in
// client components should prefer useClinicFormatters().formatDate for the
// viewer's locale.
export function formatDate(date: Date | string, locale?: string): string {
  return formatDateI18n(date, { locale, fallback: '' })
}

// Format date for API
export function formatDateForApi(date: Date): string {
  return date.toISOString().split('T')[0]
}

export function formatLocalDateForApi(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function formatDateInTimezone(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}-${values.month}-${values.day}`
}

export function formatTimeInTimezone(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date)
}

export function dateTimeInTimezone(date: string, time: string, timezone: string): Date {
  const [year, month, day] = date.split('-').map(Number)
  const [hours, minutes] = time.split(':').map(Number)
  const target = Date.UTC(year, month - 1, day, hours, minutes)

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
    Number.isNaN(target) ||
    new Date(target).toISOString().slice(0, 10) !== date
  ) {
    throw new RangeError('Invalid clinic date or time')
  }

  let instant = target
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })

  // Resolve the clinic's wall-clock time to UTC without relying on the server timezone.
  for (let attempt = 0; attempt < 3; attempt++) {
    const parts = formatter.formatToParts(new Date(instant))
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
    const represented = Date.UTC(
      Number(values.year),
      Number(values.month) - 1,
      Number(values.day),
      Number(values.hour),
      Number(values.minute)
    )
    const adjustment = target - represented
    if (adjustment === 0) return new Date(instant)
    instant += adjustment
  }

  throw new RangeError(`Clinic date and time do not exist in ${timezone}`)
}

// Check if date is today
export function isToday(date: Date | string): boolean {
  const dateString =
    typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? date
      : formatLocalDateForApi(new Date(date))
  return dateString === formatLocalDateForApi(new Date())
}

// Get patient full name
export function getPatientName(patient: { firstName: string; lastName: string }): string {
  return `${patient.firstName} ${patient.lastName}`
}

// Get doctor full name
export function getDoctorName(doctor: { firstName: string; lastName: string }): string {
  return `Dr. ${doctor.firstName} ${doctor.lastName}`
}
