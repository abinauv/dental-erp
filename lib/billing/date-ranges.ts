/**
 * Report date-range presets and the preset-to-dates conversion.
 *
 * Split out of lib/billing-utils.ts: report filters are their own concern and
 * share nothing with invoicing.
 */

// Report date range presets
export const dateRangePresets = [
  { label: 'Today', value: 'today' },
  { label: 'Yesterday', value: 'yesterday' },
  { label: 'This Week', value: 'this_week' },
  { label: 'Last Week', value: 'last_week' },
  { label: 'This Month', value: 'this_month' },
  { label: 'Last Month', value: 'last_month' },
  { label: 'This Quarter', value: 'this_quarter' },
  { label: 'Last Quarter', value: 'last_quarter' },
  { label: 'This Year', value: 'this_year' },
  { label: 'Last Year', value: 'last_year' },
  { label: 'Custom Range', value: 'custom' },
]

// Get date range from preset
export function getDateRangeFromPreset(preset: string): {
  startDate: Date
  endDate: Date
} {
  const today = new Date()
  today.setHours(0, 0, 0, 0)

  const endOfDay = new Date(today)
  endOfDay.setHours(23, 59, 59, 999)

  switch (preset) {
    case 'today':
      return { startDate: today, endDate: endOfDay }

    case 'yesterday': {
      const yesterday = new Date(today)
      yesterday.setDate(yesterday.getDate() - 1)
      const endYesterday = new Date(yesterday)
      endYesterday.setHours(23, 59, 59, 999)
      return { startDate: yesterday, endDate: endYesterday }
    }

    case 'this_week': {
      const startOfWeek = new Date(today)
      startOfWeek.setDate(today.getDate() - today.getDay())
      return { startDate: startOfWeek, endDate: endOfDay }
    }

    case 'last_week': {
      const startOfLastWeek = new Date(today)
      startOfLastWeek.setDate(today.getDate() - today.getDay() - 7)
      const endOfLastWeek = new Date(startOfLastWeek)
      endOfLastWeek.setDate(startOfLastWeek.getDate() + 6)
      endOfLastWeek.setHours(23, 59, 59, 999)
      return { startDate: startOfLastWeek, endDate: endOfLastWeek }
    }

    case 'this_month': {
      const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1)
      return { startDate: startOfMonth, endDate: endOfDay }
    }

    case 'last_month': {
      const startOfLastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1)
      const endOfLastMonth = new Date(today.getFullYear(), today.getMonth(), 0)
      endOfLastMonth.setHours(23, 59, 59, 999)
      return { startDate: startOfLastMonth, endDate: endOfLastMonth }
    }

    case 'this_quarter': {
      const quarter = Math.floor(today.getMonth() / 3)
      const startOfQuarter = new Date(today.getFullYear(), quarter * 3, 1)
      return { startDate: startOfQuarter, endDate: endOfDay }
    }

    case 'last_quarter': {
      const currentQuarter = Math.floor(today.getMonth() / 3)
      const lastQuarter = currentQuarter - 1
      const year = lastQuarter < 0 ? today.getFullYear() - 1 : today.getFullYear()
      const actualQuarter = lastQuarter < 0 ? 3 : lastQuarter
      const startOfLastQuarter = new Date(year, actualQuarter * 3, 1)
      const endOfLastQuarter = new Date(year, (actualQuarter + 1) * 3, 0)
      endOfLastQuarter.setHours(23, 59, 59, 999)
      return { startDate: startOfLastQuarter, endDate: endOfLastQuarter }
    }

    case 'this_year': {
      const startOfYear = new Date(today.getFullYear(), 0, 1)
      return { startDate: startOfYear, endDate: endOfDay }
    }

    case 'last_year': {
      const startOfLastYear = new Date(today.getFullYear() - 1, 0, 1)
      const endOfLastYear = new Date(today.getFullYear() - 1, 11, 31)
      endOfLastYear.setHours(23, 59, 59, 999)
      return { startDate: startOfLastYear, endDate: endOfLastYear }
    }

    default:
      return { startDate: today, endDate: endOfDay }
  }
}
