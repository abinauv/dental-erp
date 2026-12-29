'use client'

import { createContext, useContext, useMemo } from 'react'
import { useLocale } from 'next-intl'

import { createFormatters } from '@/lib/i18n/format'
import { defaultLocale, getLocaleDefaults } from '@/lib/i18n/config'

interface ClinicLocaleValue {
  /** The clinic's billing currency (ISO 4217, from Hospital.currency). */
  currency: string
  /** The clinic's IANA timezone (from Hospital.timezone). */
  timeZone: string
}

// Default to the global default currency so a component rendered outside the
// provider — in a test, or a surface not yet wired — formats sensibly instead
// of throwing.
const ClinicLocaleContext = createContext<ClinicLocaleValue>({
  currency: getLocaleDefaults(defaultLocale).currency,
  timeZone: 'Asia/Kolkata',
})

export function ClinicLocaleProvider({
  currency,
  timeZone = 'Asia/Kolkata',
  children,
}: {
  currency: string
  timeZone?: string
  children: React.ReactNode
}) {
  const value = useMemo(() => ({ currency, timeZone }), [currency, timeZone])
  return <ClinicLocaleContext.Provider value={value}>{children}</ClinicLocaleContext.Provider>
}

export function useClinicLocale(): ClinicLocaleValue {
  return useContext(ClinicLocaleContext)
}

/**
 * Formatters bound to the viewer's resolved locale (from next-intl) and the
 * clinic's billing currency and timezone. The locale follows the person's
 * preference; amounts and timestamps follow the clinic's settings.
 */
export function useClinicFormatters() {
  const locale = useLocale()
  const { currency, timeZone } = useClinicLocale()
  return useMemo(() => createFormatters(locale, currency, timeZone), [locale, currency, timeZone])
}
