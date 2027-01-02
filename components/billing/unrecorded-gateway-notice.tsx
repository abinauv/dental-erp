'use client'

import { AlertTriangle } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { UnrecordedGateway } from '@/lib/payment-gateways/unrecorded'

/** Says that payments through the clinic's gateway have to be checked by hand. */
export function UnrecordedGatewayNotice({ gateway }: { gateway: UnrecordedGateway }) {
  const t = useTranslations('billing.unrecordedGateway')
  return (
    <div
      role="note"
      className="flex gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="space-y-1">
        <p className="font-medium">{t(`${gateway}.title`)}</p>
        <p>{t(`${gateway}.text`)}</p>
      </div>
    </div>
  )
}
