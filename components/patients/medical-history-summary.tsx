'use client'

import { useTranslations } from 'next-intl'
import type { MedicalHistory } from '@/lib/generated/prisma/client'
import type { MedicalAccess } from '@/lib/medical-history'
import { infectionRisks } from '@/lib/allergies'
import { Badge } from '@/components/ui/badge'

/**
 * A patient's medical history, as far as the API handed it out. The allergies are
 * not in it: PatientAllergies shows them on the same page, always in view.
 *
 * It tells three things apart: not shown to this role, nothing recorded, and no
 * risk recorded. None of them says that there is nothing: no page asks for
 * illnesses or medicines, and nothing says whether somebody did.
 */
export function MedicalHistorySummary({
  access,
  history,
  alertsOnly,
}: {
  access: MedicalAccess
  history?: Partial<MedicalHistory> | null
  /** Only the infection risks, also for those who see everything. The page has the title. */
  alertsOnly?: boolean
}) {
  const t = useTranslations('patients.detail')
  const tMedical = useTranslations('patients.medical')

  if (access === 'none') {
    return <p className="text-sm text-muted-foreground">{tMedical('notShown')}</p>
  }

  const risksOnly = alertsOnly || access === 'alerts'
  const risks = infectionRisks(history)
  const infections = [
    ['hepatitis', risks.hepatitis, risks.hepatitisType],
    ['hiv', risks.hiv, null],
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
  const conditions = (risksOnly ? infections : illnesses).filter(([, present]) => present)
  const other = risksOnly ? undefined : history?.otherConditions?.trim()
  const medications = history?.currentMedications?.trim()
  const named = conditions.length > 0 || !!other

  if (!named && (risksOnly || !medications)) {
    return (
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          {!risksOnly
            ? t('nothingRecorded')
            : history
              ? tMedical('noAlerts')
              : tMedical('alertsUnknown')}
        </p>
        {access === 'alerts' && <p className="text-muted-foreground">{tMedical('alertsOnly')}</p>}
      </div>
    )
  }

  // One part can be recorded and the other not: an empty field is never "none".
  const notRecorded = <p className="text-sm">{tMedical('notRecorded')}</p>
  return (
    <div className="space-y-3">
      <div>
        {!alertsOnly && (
          <p className="text-sm text-muted-foreground">
            {risksOnly ? tMedical('infectionRisks') : t('chronicConditions')}
          </p>
        )}
        {conditions.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-1">
            {conditions.map(([condition, , detail]) => (
              <Badge key={condition} variant={risksOnly ? 'destructive' : 'secondary'}>
                {t(`condition.${condition}`)}
                {detail ? ` (${detail})` : ''}
              </Badge>
            ))}
          </div>
        )}
        {other && <p className="text-sm mt-1">{other}</p>}
        {!named && notRecorded}
      </div>
      {!risksOnly && (
        <div>
          <p className="text-sm text-muted-foreground">{t('currentMedications')}</p>
          {medications ? <p className="text-sm">{medications}</p> : notRecorded}
        </div>
      )}
      {access === 'alerts' && (
        <p className="text-sm text-muted-foreground">{tMedical('alertsOnly')}</p>
      )}
    </div>
  )
}
