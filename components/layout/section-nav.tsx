'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { getNavigationForRole } from '@/config/nav'

/**
 * The pages that belong together, as tabs above each of them (`tabs` in
 * config/nav.ts). Shows only what the role can open, and nothing at all when
 * that is one page.
 */
export function SectionNav({ role }: { role: string }) {
  const t = useTranslations('nav')
  const tLayout = useTranslations('layout')
  const pathname = usePathname()
  const row = useRef<HTMLElement>(null)

  // On a phone the tabs scroll sideways; start with the current one in view.
  useEffect(() => {
    const tab = row.current?.querySelector<HTMLElement>('[aria-current]')
    if (row.current && tab) {
      row.current.scrollLeft = tab.offsetLeft - (row.current.clientWidth - tab.offsetWidth) / 2
    }
  }, [pathname])

  const section = getNavigationForRole(role)
    .flatMap((group) => group.items)
    .find((item) => item.tabs && item.subItems?.some((page) => page.href === pathname))
  const pages = section?.subItems ?? []
  if (!section || pages.length < 2) return null

  return (
    <nav
      ref={row}
      aria-label={tLayout('sectionPages', { section: t(section.title) })}
      className="relative mb-6 flex gap-1 overflow-x-auto border-b print:hidden"
    >
      {pages.map((page) => {
        const current = page.href === pathname
        return (
          <Link
            key={page.href}
            href={page.href}
            aria-current={current ? 'page' : undefined}
            className={cn(
              '-mb-px flex h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-medium transition-colors',
              current
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground'
            )}
          >
            <page.icon aria-hidden="true" className="h-4 w-4" />
            {t(page.title)}
          </Link>
        )
      })}
    </nav>
  )
}
