/**
 * Display formatting for billing: currency, dates, patient names and the
 * amount-in-words line printed on invoices.
 *
 * Split out of lib/billing-utils.ts so a component that only needs to format a
 * number does not pull in the tax engine or the document-number generators.
 */

import {
  formatCurrency as baseFormatCurrency,
  formatDate as baseFormatDate,
  formatDateTime as baseFormatDateTime,
} from '@/lib/i18n/format'
import { getLocaleDefaults } from '@/lib/i18n/config'

// Invoices always show both decimal places, unlike the summary figures
// elsewhere in the app.
export function formatCurrency(
  amount: number | string | null | undefined,
  locale?: string
): string {
  return baseFormatCurrency(amount, {
    locale,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

// Format date for display
export function formatDate(date: Date | string | null | undefined, locale?: string): string {
  return baseFormatDate(date, { locale })
}

// Format date-time for display
export function formatDateTime(date: Date | string | null | undefined, locale?: string): string {
  return baseFormatDateTime(date, { locale, hour12: true })
}

// Get patient display name
export function getPatientName(
  patient: {
    firstName: string
    lastName: string
    patientId?: string
  } | null
): string {
  if (!patient) return 'Unknown Patient'
  return `${patient.firstName} ${patient.lastName}`
}

// Major/minor currency unit names for the amount-in-words line. Falls back to
// the ISO code as the major unit and generic "Cents" for the minor.
const CURRENCY_WORDS: Record<string, { major: string; minor: string }> = {
  INR: { major: 'Rupees', minor: 'Paise' },
  USD: { major: 'Dollars', minor: 'Cents' },
  EUR: { major: 'Euros', minor: 'Cents' },
  GBP: { major: 'Pounds', minor: 'Pence' },
  AED: { major: 'Dirhams', minor: 'Fils' },
  SGD: { major: 'Dollars', minor: 'Cents' },
  AUD: { major: 'Dollars', minor: 'Cents' },
  CAD: { major: 'Dollars', minor: 'Cents' },
  JPY: { major: 'Yen', minor: 'Sen' },
}

/**
 * Amount in words for an invoice, e.g. "One Thousand One Hundred Eighty Rupees
 * Only". The numbering system follows the currency — INR uses the Indian
 * Lakh/Crore grouping, every other currency uses short-scale
 * (Thousand/Million/Billion/Trillion) — and the unit names follow the currency.
 * With no options it defaults to INR, so existing invoices are unchanged.
 */
export function numberToWords(
  num: number,
  options: { currency?: string; locale?: string } = {}
): string {
  const currency = (options.currency ?? getLocaleDefaults(options.locale).currency).toUpperCase()
  const units = CURRENCY_WORDS[currency] ?? { major: currency, minor: 'Cents' }
  const useIndianSystem = currency === 'INR'

  if (num === 0) return 'Zero'

  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ]

  const tens = [
    '',
    '',
    'Twenty',
    'Thirty',
    'Forty',
    'Fifty',
    'Sixty',
    'Seventy',
    'Eighty',
    'Ninety',
  ]

  function convertGroup(n: number): string {
    if (n === 0) return ''
    if (n < 20) return ones[n]
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? ' ' + ones[n % 10] : '')
    return ones[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + convertGroup(n % 100) : '')
  }

  // Indian system: Crore/Lakh/Thousand (…,##,##,###). Preserves the original
  // output exactly for INR.
  function toWordsIndian(whole: number): string {
    let out = ''
    if (whole >= 10000000) {
      out += convertGroup(Math.floor(whole / 10000000)) + ' Crore '
    }
    const afterCrore = whole % 10000000
    if (afterCrore >= 100000) {
      out += convertGroup(Math.floor(afterCrore / 100000)) + ' Lakh '
    }
    const afterLakh = afterCrore % 100000
    if (afterLakh >= 1000) {
      out += convertGroup(Math.floor(afterLakh / 1000)) + ' Thousand '
    }
    const afterThousand = afterLakh % 1000
    if (afterThousand > 0) {
      out += convertGroup(afterThousand)
    }
    return out.trim()
  }

  // Short scale: Thousand/Million/Billion/Trillion (groups of three).
  function toWordsShort(whole: number): string {
    if (whole === 0) return ''
    const scales = ['', 'Thousand', 'Million', 'Billion', 'Trillion', 'Quadrillion']
    const groups: number[] = []
    let n = whole
    while (n > 0) {
      groups.push(n % 1000)
      n = Math.floor(n / 1000)
    }
    const parts: string[] = []
    for (let g = groups.length - 1; g >= 0; g--) {
      if (groups[g] > 0) {
        parts.push(convertGroup(groups[g]) + (scales[g] ? ' ' + scales[g] : ''))
      }
    }
    return parts.join(' ')
  }

  const whole = Math.floor(num)
  const fraction = Math.round((num - whole) * 100)

  let result = useIndianSystem ? toWordsIndian(whole) : toWordsShort(whole)
  result = result.trim() + ' ' + units.major

  if (fraction > 0) {
    result += ' and ' + convertGroup(fraction) + ' ' + units.minor
  }

  result += ' Only'

  return result.replace(/\s+/g, ' ').trim()
}
