'use client'

import { useTranslations } from 'next-intl'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  ALLERGY_KINDS,
  ALLERGY_MAX_LENGTH,
  type AllergyInput,
  type AllergyProblem,
  type AllergyRecord,
  type AllergyStatus,
} from '@/lib/allergies'

const STATUSES: AllergyStatus[] = ['ALLERGIC', 'NONE_KNOWN', 'NOT_RECORDED']

/** The form's starting values for what is recorded now. */
export function allergyInput(record?: AllergyRecord): AllergyInput {
  const named = ALLERGY_KINDS.some((kind) => record?.[kind])
  return {
    status: record?.status ?? 'NOT_RECORDED',
    drug: record?.drug ?? '',
    material: record?.material ?? '',
    food: record?.food ?? '',
    // Older records can say "allergic" without anybody having asked to what.
    substanceUnknown: record?.status === 'ALLERGIC' && !named && !!record.askedAt,
  }
}

interface AllergyFieldsProps {
  value: AllergyInput
  onChange: (value: AllergyInput) => void
  /** What was wrong when the form was last sent. */
  problem?: AllergyProblem | null
}

/** Asks whether the patient has allergies and, if so, to what. */
export function AllergyFields({ value, onChange, problem }: AllergyFieldsProps) {
  const t = useTranslations('patients.allergies')
  const set = (change: Partial<AllergyInput>) => onChange({ ...value, ...change })

  return (
    <div className="space-y-4">
      <RadioGroup
        aria-label={t('question')}
        value={value.status}
        onValueChange={(status) => set({ status: status as AllergyStatus })}
      >
        {STATUSES.map((status) => (
          <div key={status} className="flex items-center gap-2">
            <RadioGroupItem value={status} id={`allergies-${status}`} />
            <Label htmlFor={`allergies-${status}`} className="py-1 font-normal leading-snug">
              {t(`answer.${status}`)}
            </Label>
          </div>
        ))}
      </RadioGroup>

      {value.status === 'ALLERGIC' && (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            {ALLERGY_KINDS.map((kind) => (
              <div key={kind} className="space-y-2">
                <Label htmlFor={`allergies-${kind}`}>{t(`field.${kind}`)}</Label>
                <Input
                  id={`allergies-${kind}`}
                  value={value[kind] ?? ''}
                  onChange={(e) => set({ [kind]: e.target.value })}
                  placeholder={t(`placeholder.${kind}`)}
                  maxLength={ALLERGY_MAX_LENGTH[kind]}
                  disabled={value.substanceUnknown}
                  aria-invalid={problem === 'substanceMissing' || undefined}
                  aria-describedby={problem ? 'allergies-problem' : undefined}
                />
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="allergies-unknown"
              checked={!!value.substanceUnknown}
              onCheckedChange={(checked) =>
                // Nothing typed may be saved behind a tick that says it isn't known.
                set(
                  checked === true
                    ? { substanceUnknown: true, drug: '', material: '', food: '' }
                    : { substanceUnknown: false }
                )
              }
            />
            <Label htmlFor="allergies-unknown" className="py-1 font-normal leading-snug">
              {t('substanceUnknown')}
            </Label>
          </div>
        </div>
      )}

      {problem && (
        <p
          id="allergies-problem"
          role="alert"
          className="text-sm font-medium text-red-700 dark:text-red-300"
        >
          {t(`problem.${problem}`)}
        </p>
      )}
    </div>
  )
}
