'use client'

import type { ComponentProps, ComponentType } from 'react'
import dynamic from 'next/dynamic'
import { NextIntlClientProvider } from 'next-intl'
import type { Locale } from '@/lib/i18n/config'

type ProviderProps = Omit<ComponentProps<typeof NextIntlClientProvider>, 'messages'>

function withMessages(catalogue: { default: Record<string, unknown> }) {
  const messages = catalogue.default as ComponentProps<typeof NextIntlClientProvider>['messages']
  return function Provider(props: ProviderProps) {
    return <NextIntlClientProvider {...props} messages={messages} />
  }
}

// One file per language, which the browser fetches once and keeps. Each import
// has to be spelled out for Next.js to preload it with the page.
const providers: Record<Locale, ComponentType<ProviderProps>> = {
  'en-IN': dynamic(() => import('@/messages/en-IN.json').then(withMessages)),
  'en-US': dynamic(() => import('@/messages/en-US.json').then(withMessages)),
  'de-DE': dynamic(() => import('@/messages/de-DE.json').then(withMessages)),
}

/**
 * Gives client components the texts of `locale` for useTranslations.
 *
 * Use this rather than passing `messages` to NextIntlClientProvider from a
 * server component: that writes the whole catalogue (290 KB) into the HTML of
 * every page, which the server has to produce and the browser to read each time.
 */
export function MessagesProvider({ locale, ...props }: ProviderProps & { locale: Locale }) {
  const Provider = providers[locale]
  return <Provider locale={locale} {...props} />
}
