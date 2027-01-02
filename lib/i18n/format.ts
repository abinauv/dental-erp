/**
 * The single locale-aware formatting module.
 *
 * Before this existed there were three near-duplicate `formatCurrency`
 * implementations (lib/utils.ts, lib/billing-utils.ts, lib/treatment-utils.ts),
 * each hardcoding `en-IN` and `INR` with slightly different fraction-digit
 * rules. Those modules now delegate here and keep their own defaults, so
 * behaviour is unchanged while there is finally one place to add a locale.
 *
 * See docs/LOCALIZATION.md.
 */
import { defaultLocale, getLocaleDefaults, resolveLocale } from './config'

export interface CurrencyFormatOptions {
  locale?: string
  /** ISO 4217. Defaults to the locale's currency (INR for en-IN). */
  currency?: string
  minimumFractionDigits?: number
  maximumFractionDigits?: number
  /** Returned when the input is null, undefined or unparseable. */
  fallback?: string
}

export interface DateFormatOptions extends Intl.DateTimeFormatOptions {
  locale?: string
  /** Returned when the input is missing or not a valid date. */
  fallback?: string
}

// Making an Intl formatter takes far longer than using it, and a list formats
// hundreds of values the same way, so each one is made once. The keys come from
// our own code (locales, currencies, options), so there are only a few dozen.
const numberFormats = new Map<string, Intl.NumberFormat>()
const dateFormats = new Map<string, Intl.DateTimeFormat>()

function numberFormat(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = locale + JSON.stringify(options)
  let format = numberFormats.get(key)
  if (!format) numberFormats.set(key, (format = new Intl.NumberFormat(locale, options)))
  return format
}

function dateFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = locale + JSON.stringify(options)
  let format = dateFormats.get(key)
  if (!format) dateFormats.set(key, (format = new Intl.DateTimeFormat(locale, options)))
  return format
}

function toNumber(amount: number | string | null | undefined): number | null {
  if (amount === null || amount === undefined || amount === '') return null
  const value = typeof amount === 'string' ? parseFloat(amount) : amount
  return Number.isNaN(value) ? null : value
}

function toDate(date: Date | string | number | null | undefined): Date | null {
  if (date === null || date === undefined || date === '') return null
  const value = date instanceof Date ? date : new Date(date)
  return Number.isNaN(value.getTime()) ? null : value
}

/**
 * Format a monetary amount. Note that digit grouping is locale-specific, not
 * just the symbol: en-IN groups 100000 as `1,00,000`, en-US as `100,000`.
 */
export function formatCurrency(
  amount: number | string | null | undefined,
  options: CurrencyFormatOptions = {}
): string {
  const locale = resolveLocale(options.locale)
  const currency = options.currency ?? getLocaleDefaults(locale).currency
  const {
    minimumFractionDigits = 0,
    maximumFractionDigits = 2,
    // Format the fallback rather than hardcoding a symbol, so a non-INR
    // clinic does not get a stray rupee sign on empty values.
    fallback = numberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits,
      maximumFractionDigits,
    }).format(0),
  } = options

  const value = toNumber(amount)
  if (value === null) return fallback

  return numberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits,
    maximumFractionDigits,
  }).format(value)
}

/** Format a plain number (no currency symbol) with locale digit grouping. */
export function formatNumber(
  value: number | string | null | undefined,
  options: { locale?: string; fallback?: string } & Intl.NumberFormatOptions = {}
): string {
  const { locale, fallback = '-', ...numberFormatOptions } = options
  const parsed = toNumber(value)
  if (parsed === null) return fallback
  return numberFormat(resolveLocale(locale), numberFormatOptions).format(parsed)
}

const DATE_DEFAULTS: Intl.DateTimeFormatOptions = {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
}

export function formatDate(
  date: Date | string | number | null | undefined,
  options: DateFormatOptions = {}
): string {
  const { locale, fallback = '-', ...dateTimeOptions } = options
  const value = toDate(date)
  if (value === null) return fallback

  return dateFormat(resolveLocale(locale), {
    ...DATE_DEFAULTS,
    ...dateTimeOptions,
  }).format(value)
}

export function formatDateTime(
  date: Date | string | number | null | undefined,
  options: DateFormatOptions = {}
): string {
  const { locale, fallback = '-', ...dateTimeOptions } = options
  const value = toDate(date)
  if (value === null) return fallback

  return dateFormat(resolveLocale(locale), {
    ...DATE_DEFAULTS,
    hour: '2-digit',
    minute: '2-digit',
    ...dateTimeOptions,
  }).format(value)
}

const TIME_DEFAULTS: Intl.DateTimeFormatOptions = {
  hour: '2-digit',
  minute: '2-digit',
}

/** Format the time-of-day only, with locale conventions (12h vs 24h). */
export function formatTime(
  date: Date | string | number | null | undefined,
  options: DateFormatOptions = {}
): string {
  const { locale, fallback = '-', ...dateTimeOptions } = options
  const value = toDate(date)
  if (value === null) return fallback

  return dateFormat(resolveLocale(locale), {
    ...TIME_DEFAULTS,
    ...dateTimeOptions,
  }).format(value)
}

/**
 * Build a set of formatters bound to one clinic's locale, so call sites in a
 * request handler do not have to thread the locale through every call.
 *
 * `currencyOverride` is the clinic's billing currency (`Hospital.currency`). A
 * person's locale changes how amounts are grouped and punctuated, but never
 * which currency the clinic bills in — so currency is passed explicitly rather
 * than derived from the locale. Omitted, it falls back to the locale's default.
 */
export function createFormatters(
  locale: string | null | undefined = defaultLocale,
  currencyOverride?: string | null
) {
  const resolved = resolveLocale(locale)
  const currency = currencyOverride || getLocaleDefaults(resolved).currency

  // The bare currency symbol (e.g. ₹, $, €), derived from the locale+currency
  // via Intl, for places that need the glyph in a label rather than a formatted
  // amount. Falls back to the ISO code if no distinct symbol part is emitted.
  const currencySymbol =
    numberFormat(resolved, { style: 'currency', currency })
      .formatToParts(0)
      .find((part) => part.type === 'currency')?.value || currency

  return {
    locale: resolved,
    currency,
    currencySymbol,
    formatCurrency: (amount: number | string | null | undefined, o: CurrencyFormatOptions = {}) =>
      formatCurrency(amount, { locale: resolved, currency, ...o }),
    formatNumber: (value: number | string | null | undefined, o: Intl.NumberFormatOptions = {}) =>
      formatNumber(value, { locale: resolved, ...o }),
    formatDate: (date: Date | string | number | null | undefined, o: DateFormatOptions = {}) =>
      formatDate(date, { locale: resolved, ...o }),
    formatDateTime: (date: Date | string | number | null | undefined, o: DateFormatOptions = {}) =>
      formatDateTime(date, { locale: resolved, ...o }),
    formatTime: (date: Date | string | number | null | undefined, o: DateFormatOptions = {}) =>
      formatTime(date, { locale: resolved, ...o }),
  }
}
