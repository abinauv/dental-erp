'use client'

import { createContext, useContext, useMemo } from 'react'
import { useLocale } from 'next-intl'

import { createFormatters } from '@/lib/i18n/format'
import { defaultLocale, getLocaleDefaults } from '@/lib/i18n/config'

interface ClinicLocaleValue {
  /** The clinic's billing currency (ISO 4217, from Hospital.currency). */
  currency: string
  /** The clinic's country (ISO 3166-1 alpha-2), which decides how it is taxed. */
  country: string
  /** The clinic's state or region: India's GST splits on it. */
  region?: string
}

// Default to the global default currency so a component rendered outside the
// provider — in a test, or a surface not yet wired — formats sensibly instead
// of throwing.
const ClinicLocaleContext = createContext<ClinicLocaleValue>({
  currency: getLocaleDefaults(defaultLocale).currency,
  country: getLocaleDefaults(defaultLocale).country,
})

export function ClinicLocaleProvider({
  currency,
  country = getLocaleDefaults(defaultLocale).country,
  region,
  children,
}: {
  currency: string
  country?: string
  region?: string
  children: React.ReactNode
}) {
  const value = useMemo(() => ({ currency, country, region }), [currency, country, region])
  return <ClinicLocaleContext.Provider value={value}>{children}</ClinicLocaleContext.Provider>
}

export function useClinicLocale(): ClinicLocaleValue {
  return useContext(ClinicLocaleContext)
}

/**
 * Formatters bound to the viewer's resolved locale (from next-intl) and the
 * clinic's billing currency. Use these in client components in place of the
 * fixed en-IN/INR helpers: the locale follows the person's preference while the
 * currency stays the clinic's.
 */
export function useClinicFormatters() {
  const locale = useLocale()
  const { currency } = useClinicLocale()
  return useMemo(() => createFormatters(locale, currency), [locale, currency])
}
