'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  ALLERGY_KINDS,
  allergyProblem,
  type AllergyProblem,
  type AllergyRecord,
} from '@/lib/allergies'
import { AllergyFields, allergyInput } from './allergy-fields'

interface AllergyDialogProps {
  patientId: string
  record: AllergyRecord
  /** Gets what is recorded now: after saving, or when somebody else was faster. */
  onRecord: (record: AllergyRecord) => void
  onClose: () => void
}

/** Records a patient's allergies without leaving the page one is working on. */
export function AllergyDialog({ patientId, record, onRecord, onClose }: AllergyDialogProps) {
  const t = useTranslations('patients.allergies')
  const tCommon = useTranslations('common')
  // What the person saw when they opened the form. The label behind it may pick
  // up somebody else's change meanwhile; saving has to notice that.
  const [seen, setSeen] = useState(record)
  const [value, setValue] = useState(() => allergyInput(record))
  const [problem, setProblem] = useState<AllergyProblem | null>(null)
  const [message, setMessage] = useState<'conflict' | 'saveFailed' | null>(null)
  const [saving, setSaving] = useState(false)

  const recorded = ALLERGY_KINDS.map((kind) => seen[kind]).filter(Boolean)
  const removes = value.status !== 'ALLERGIC' && recorded.length > 0

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    // The dialog can open above another form, which must not be sent with it.
    e.stopPropagation()
    const found = allergyProblem(value)
    setProblem(found)
    setMessage(null)
    if (found) return

    setSaving(true)
    try {
      const res = await fetch(`/api/patients/${patientId}/allergies`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allergies: value, askedAt: seen.askedAt }),
      })
      const data = await res.json().catch(() => null)
      if (res.ok && data?.allergies) {
        onRecord(data.allergies)
        onClose()
        return
      }
      if (res.status === 409 && data?.allergies) {
        onRecord(data.allergies)
        setSeen(data.allergies)
        setValue(allergyInput(data.allergies))
        setMessage('conflict')
      } else {
        setMessage('saveFailed')
      }
    } catch {
      setMessage('saveFailed')
    }
    setSaving(false)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={save} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{t('title')}</DialogTitle>
            <DialogDescription>{t('question')}</DialogDescription>
          </DialogHeader>
          <AllergyFields
            value={value}
            onChange={(next) => {
              setValue(next)
              setProblem(null)
            }}
            problem={problem}
          />
          {removes && (
            <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">
              {t('removes', { substances: recorded.join(', ') })}
            </p>
          )}
          {message && (
            <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">
              {t(message)}
            </p>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose}>
              {tCommon('actions.cancel')}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
