'use client'

import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { useTranslations } from 'next-intl'
import { CircleCheck, CircleHelp, Loader2, TriangleAlert } from 'lucide-react'
import { useClinicFormatters } from '@/components/i18n/clinic-locale-provider'
import { cn } from '@/lib/utils'
import { ALLERGY_KINDS, type AllergyRecord } from '@/lib/allergies'

// Only loaded when somebody records something.
const AllergyDialog = dynamic(() => import('./allergy-dialog').then((m) => m.AllergyDialog), {
  ssr: false,
})

/** Give up waiting, and say so, rather than "checking" for ever. */
const TIMEOUT = 15_000

interface Answer {
  patientId: string
  /** Null when it could not be loaded. */
  record: AllergyRecord | null
  canEdit: boolean
}

/** What is known about this patient right now. Never what was known about another. */
function useAllergies(patientId: string | null | undefined) {
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!patientId) return
    const controller = new AbortController()
    let over = false
    const settle = (next: Answer) => {
      if (over) return
      // A refresh that fails doesn't take away what is already known.
      setAnswer((now) => (next.record || now?.patientId !== patientId || !now.record ? next : now))
    }
    const failed = () => settle({ patientId, record: null, canEdit: false })
    const timer = setTimeout(() => {
      failed()
      over = true
      controller.abort()
    }, TIMEOUT)

    fetch(`/api/patients/${patientId}/allergies`, { signal: controller.signal, cache: 'no-store' })
      .then(async (res) => {
        const data = res.ok ? await res.json() : null
        // Anything but a clear answer counts as not known.
        if (!['ALLERGIC', 'NONE_KNOWN', 'NOT_RECORDED'].includes(data?.allergies?.status)) {
          throw new Error('No clear answer')
        }
        settle({ patientId, record: data.allergies, canEdit: data.canEdit === true })
      })
      .catch(failed)
      .finally(() => clearTimeout(timer))

    return () => {
      over = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [patientId, attempt])

  // A form can stay open for an hour while the front desk asks the patient.
  useEffect(() => {
    const refresh = () => document.visibilityState === 'visible' && setAttempt((n) => n + 1)
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [])

  const current = answer && answer.patientId === patientId ? answer : null
  return {
    answer: current,
    retry: () => {
      setAnswer(null)
      setAttempt((n) => n + 1)
    },
    setRecord: (record: AllergyRecord) => {
      setAnswer((now) => (now && now.patientId === patientId ? { ...now, record } : now))
      // Asks again, so that an answer from before the change can't come in late.
      setAttempt((n) => n + 1)
    },
  }
}

const LOOK = {
  // Solid and high in contrast: nothing else on these pages looks like it.
  ALLERGIC: 'border-red-700 bg-red-700 text-white',
  NONE_KNOWN: 'border-border bg-card text-card-foreground',
  NOT_RECORDED:
    'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100',
  failed:
    'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100',
  loading: 'border-border bg-muted text-muted-foreground',
}

const ICON = {
  ALLERGIC: TriangleAlert,
  NONE_KNOWN: CircleCheck,
  NOT_RECORDED: CircleHelp,
  failed: CircleHelp,
  loading: Loader2,
}

interface PatientAllergiesProps {
  /** Nothing shows until a patient is chosen. */
  patientId: string | null | undefined
  className?: string
}

/**
 * A patient's allergies, in one line that stays in view while the page scrolls.
 * Put it on every page where somebody treats, prescribes or books, outside the
 * page's own form. It says "No known allergies" only when somebody asked.
 */
export function PatientAllergies({ patientId, className }: PatientAllergiesProps) {
  const t = useTranslations('patients.allergies')
  const fmt = useClinicFormatters()
  const { answer, retry, setRecord } = useAllergies(patientId)
  // Closes by itself when another patient is chosen.
  const [editing, setEditing] = useState<string | null>(null)

  if (!patientId) return null

  const record = answer?.record
  const state = record?.status ?? (answer ? 'failed' : 'loading')
  const Icon = ICON[state]
  const substances = ALLERGY_KINDS.filter((kind) => record?.[kind])

  return (
    <section
      aria-label={t('title')}
      data-allergies={state}
      className={cn(
        'sticky top-0 z-30 flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-4 py-2 text-sm print:hidden',
        LOOK[state],
        className
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn('h-5 w-5 shrink-0', state === 'loading' && 'animate-spin')}
      />
      <p role="status" className="min-w-0 flex-1 basis-40 break-words">
        {state === 'ALLERGIC' && substances.length > 0 ? (
          <>
            <span className="font-semibold">{t('allergicTo')}</span>{' '}
            {substances.map((kind, i) => (
              <span key={kind}>
                {i > 0 && ', '}
                <span className="font-semibold">{record![kind]}</span> ({t(`kind.${kind}`)})
              </span>
            ))}
          </>
        ) : (
          <span className={cn(state !== 'loading' && 'font-semibold')}>{t(`state.${state}`)}</span>
        )}
        {state === 'NONE_KNOWN' && record?.askedAt && (
          <span className="text-muted-foreground">
            {' '}
            {t('askedOn', { date: fmt.formatDate(record.askedAt) })}
          </span>
        )}
      </p>
      {state === 'failed' && (
        <button type="button" onClick={retry} className={BUTTON}>
          {t('retry')}
        </button>
      )}
      {record && answer?.canEdit && (
        <button type="button" onClick={() => setEditing(patientId)} className={BUTTON}>
          {t(state === 'NOT_RECORDED' ? 'record' : 'change')}
        </button>
      )}
      {record && editing === patientId && (
        <AllergyDialog
          patientId={patientId}
          record={record}
          onRecord={setRecord}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  )
}

const BUTTON =
  'min-h-7 shrink-0 rounded-md px-2 font-medium underline underline-offset-4 hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current'
