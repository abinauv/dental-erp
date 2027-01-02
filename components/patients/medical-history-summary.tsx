'use client'

import { useTranslations } from 'next-intl'
import type { MedicalHistory } from '@/lib/generated/prisma/client'
import type { MedicalAccess } from '@/lib/medical-history'
import { Badge } from '@/components/ui/badge'

/**
 * A patient's medical history, as far as the API handed it out.
 *
 * It tells three things apart: not shown to this role, nothing recorded, and
 * recorded without anything to warn about.
 */
export function MedicalHistorySummary({
  access,
  history,
  alertsOnly = access === 'alerts',
}: {
  access: MedicalAccess
  history?: Partial<MedicalHistory> | null
  /** Only allergies and infection risks, also for those who see everything */
  alertsOnly?: boolean
}) {
  const t = useTranslations('patients.detail')
  const tMedical = useTranslations('patients.medical')

  if (access === 'none') {
    return <p className="text-sm text-muted-foreground">{tMedical('notShown')}</p>
  }

  const allergies = (
    [
      ['drug', history?.drugAllergies],
      ['food', history?.foodAllergies],
      ['material', history?.materialAllergies],
    ] as const
  ).filter(([, value]) => value?.trim())
  const hasAllergies = !!history?.hasAllergies || allergies.length > 0
  const infections = [
    ['hepatitis', history?.hasHepatitis, history?.hepatitisType],
    ['hiv', history?.hasHiv, null],
  ] as const
  const illnesses = [
    ['diabetes', history?.hasDiabetes, history?.diabetesType],
    ['hypertension', history?.hasHypertension, null],
    ['heartDisease', history?.hasHeartDisease, history?.heartCondition],
    ['bleedingDisorder', history?.hasBleedingDisorder, null],
    ['asthma', history?.hasAsthma, null],
    ['thyroid', history?.hasThyroid, history?.thyroidType],
    ...infections,
    ['epilepsy', history?.hasEpilepsy, null],
    ['pregnant', history?.isPregnant, null],
  ] as const
  const conditions = (alertsOnly ? infections : illnesses).filter(([, present]) => present)
  const other = alertsOnly ? undefined : history?.otherConditions?.trim()
  const medications = alertsOnly ? undefined : history?.currentMedications?.trim()
  const nothing = !hasAllergies && conditions.length === 0 && !other && !medications

  return (
    <div className="space-y-3">
      {nothing && (
        <p className="text-muted-foreground">
          {!alertsOnly
            ? t('noMedicalHistory')
            : history
              ? tMedical('noAlerts')
              : tMedical('alertsUnknown')}
        </p>
      )}
      {hasAllergies && (
        <div>
          <p className="text-sm text-muted-foreground">{t('allergies')}</p>
          <div className="flex flex-wrap gap-1 mt-1">
            {allergies.length > 0 ? (
              allergies.map(([kind, value]) => (
                <Badge key={kind} variant="destructive">
                  {t(`allergyKind.${kind}`)}: {value}
                </Badge>
              ))
            ) : (
              <Badge variant="destructive">{t('allergiesNoted')}</Badge>
            )}
          </div>
        </div>
      )}
      {(conditions.length > 0 || other) && (
        <div>
          <p className="text-sm text-muted-foreground">
            {alertsOnly ? tMedical('infectionRisks') : t('chronicConditions')}
          </p>
          {conditions.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1">
              {conditions.map(([condition, , detail]) => (
                <Badge key={condition} variant={alertsOnly ? 'destructive' : 'secondary'}>
                  {t(`condition.${condition}`)}
                  {detail ? ` (${detail})` : ''}
                </Badge>
              ))}
            </div>
          )}
          {other && <p className="text-sm mt-1">{other}</p>}
        </div>
      )}
      {medications && (
        <div>
          <p className="text-sm text-muted-foreground">{t('currentMedications')}</p>
          <p className="text-sm">{medications}</p>
        </div>
      )}
      {access === 'alerts' && (
        <p className="text-sm text-muted-foreground">{tMedical('alertsOnly')}</p>
      )}
    </div>
  )
}
