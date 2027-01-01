'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { ExternalLink, ShieldAlert, TriangleAlert, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { SecurityUpdate } from '@/lib/services/security-updates'

export type AdminNotice =
  ({ type: 'security-update' } & SecurityUpdate) | { type: 'razorpay-webhook-secret' }

const DAY = 24 * 60 * 60 * 1000
/** How long a notice stays away once hidden. It goes for good when it's dealt with. */
const HIDE_FOR: Record<AdminNotice['type'], number> = {
  'security-update': DAY,
  'razorpay-webhook-secret': 7 * DAY,
}
const STORAGE_KEY = 'dental-erp.hidden-notices'

// A new security problem is a new notice, even while an older one is hidden.
const noticeKey = (notice: AdminNotice) =>
  notice.type === 'security-update'
    ? [notice.type, ...notice.problems.map((p) => p.id)].join(':')
    : notice.type

/** When each hidden notice may come back. */
function readHidden(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

/** Things an admin has to act on, above the dashboard. */
export function AdminNotices() {
  const t = useTranslations('adminNotices')
  const [notices, setNotices] = useState<AdminNotice[]>([])

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/notices', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : { notices: [] }))
      .then((data: { notices?: AdminNotice[] }) => {
        const hidden = readHidden()
        setNotices((data.notices ?? []).filter((n) => !(hidden[noticeKey(n)] > Date.now())))
      })
      // The dashboard works without them.
      .catch(() => {})
    return () => controller.abort()
  }, [])

  const hide = (notice: AdminNotice) => {
    const key = noticeKey(notice)
    setNotices((shown) => shown.filter((n) => noticeKey(n) !== key))
    try {
      const hidden = { ...readHidden(), [key]: Date.now() + HIDE_FOR[notice.type] }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(hidden))
    } catch {
      // No storage: it's back on the next visit.
    }
  }

  if (notices.length === 0) return null

  return (
    <div className="mb-6 space-y-3">
      {notices.map((notice) => {
        const urgent = notice.type === 'security-update'
        const Icon = urgent ? ShieldAlert : TriangleAlert
        return (
          <div
            key={noticeKey(notice)}
            role="alert"
            className={cn(
              'flex items-start gap-3 rounded-lg border p-4 text-sm',
              urgent
                ? 'border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100'
                : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100'
            )}
          >
            <Icon className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="min-w-0 flex-1 space-y-1">
              {notice.type === 'security-update' ? (
                <>
                  <p className="font-semibold">{t('updateTitle', { version: notice.fixedIn })}</p>
                  <p>{t('updateBody', { current: notice.current })}</p>
                  <ul className="space-y-1">
                    {notice.problems.map((problem) => (
                      <li key={problem.id}>
                        <a
                          href={problem.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 underline underline-offset-2"
                        >
                          {problem.summary} <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <>
                  <p className="font-semibold">{t('razorpayTitle')}</p>
                  <p>{t('razorpayBody')}</p>
                  <Link href="/settings/billing" className="underline underline-offset-2">
                    {t('razorpayAction')}
                  </Link>
                </>
              )}
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 shrink-0 hover:bg-black/5 dark:hover:bg-white/10"
              title={t('hide')}
              aria-label={t('hide')}
              onClick={() => hide(notice)}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        )
      })}
    </div>
  )
}
