import type { MedicalHistory } from '@/lib/generated/prisma/client'
import { allergyRecord } from '@/lib/allergies'

/**
 * Who sees what of a patient's medical history.
 *
 *   ADMIN, DOCTOR, RECEPTIONIST   full     all of it
 *   LAB_TECH                      alerts   allergies and infection risks
 *   ACCOUNTANT                    none     nothing
 *
 * Every API route and every AI feature that hands out medical history goes
 * through this file, and says in `medicalAccess` what was left out. A screen has
 * to tell the difference: "not shown to your role" is not "nothing recorded",
 * and mixing the two up can hurt a patient.
 *
 * Nothing here needs the server, so screens may import it too.
 */
export type MedicalAccess = 'full' | 'alerts' | 'none'

const ACCESS: Readonly<Record<string, MedicalAccess>> = {
  ADMIN: 'full',
  DOCTOR: 'full',
  RECEPTIONIST: 'full',
  LAB_TECH: 'alerts',
  ACCOUNTANT: 'none',
}

/** How much of it a role sees. A role that isn't listed above sees nothing. */
export function medicalAccess(role: string): MedicalAccess {
  return Object.hasOwn(ACCESS, role) ? ACCESS[role] : 'none'
}

/** The roles that see all of it, for a route that is only for them. */
export const MEDICAL_ROLES = Object.keys(ACCESS).filter((role) => ACCESS[role] === 'full')

/**
 * What a lab technician handles impressions and materials with: allergies, and
 * the infections the history form asks about. Other conditions are free text and
 * can't be told apart, so they aren't among them.
 */
export const ALERT_FIELDS = [
  'hasAllergies',
  'drugAllergies',
  'foodAllergies',
  'materialAllergies',
  // Without it "never asked" would look like "none known"
  'allergiesAskedAt',
  'hasHepatitis',
  'hepatitisType',
  'hasHiv',
] as const satisfies readonly (keyof MedicalHistory)[]

/**
 * What a role gets of a patient's history, to put into an answer:
 *
 *   { medicalAccess: 'full',   medicalHistory: {…} | null }
 *   { medicalAccess: 'alerts', medicalHistory: { only ALERT_FIELDS } | null }
 *   { medicalAccess: 'none' }
 *
 * null means that nothing is recorded. For 'none' there is no medicalHistory at
 * all, because whether something is recorded isn't shown either.
 */
export function medicalHistoryFor<T extends object>(
  history: T | null | undefined,
  role: string
): { medicalAccess: MedicalAccess; medicalHistory?: Partial<T> | null } {
  const access = medicalAccess(role)
  if (access === 'none') return { medicalAccess: access }
  if (access === 'full' || !history) {
    return { medicalAccess: access, medicalHistory: history ?? null }
  }
  const alerts = Object.entries(history).filter(([field]) =>
    (ALERT_FIELDS as readonly string[]).includes(field)
  )
  return { medicalAccess: access, medicalHistory: Object.fromEntries(alerts) as Partial<T> }
}

/** What the dentist wrote about the patient's health in a treatment. */
const CLINICAL_TEXT = [
  'chiefComplaint',
  'diagnosis',
  'findings',
  'procedureNotes',
  'complications',
  'followUpNotes',
]

/** A treatment without that text, for a role that doesn't see the medical history. */
export function withoutClinicalText<T extends object>(treatment: T, role: string): T {
  if (medicalAccess(role) === 'full') return treatment
  return Object.fromEntries(
    Object.entries(treatment).filter(([field]) => !CLINICAL_TEXT.includes(field))
  ) as T
}

/**
 * A history in words, part by part, for the AI and for the checks that use it.
 *
 * An empty field is "not recorded", never "none": no page asks for illnesses or
 * medicines, and nothing says whether somebody did. Only for allergies is it known
 * that somebody asked (lib/allergies.ts).
 */
export function medicalWords(history: Partial<MedicalHistory> | null | undefined) {
  const h = history ?? {}
  const detail = (text: string | null | undefined) => (text ? ` (${text})` : '')
  const { status, drug, food, material, askedAt } = allergyRecord(h)
  const substances = [drug, food, material].filter(Boolean).join('; ')
  const infections = [
    h.hasHepatitis && `Hepatitis${detail(h.hepatitisType)}`,
    h.hasHiv && 'HIV',
  ].filter((note): note is string => !!note)
  return {
    allergies: {
      ALLERGIC: substances
        ? `Allergies: ${substances}`
        : 'Allergic, but to what is not recorded, so not known',
      NONE_KNOWN: `No known allergies, the patient was asked on ${askedAt?.slice(0, 10)}`,
      NOT_RECORDED: 'Allergies not recorded, so not known',
    }[status],
    infections,
    illnesses: [
      h.hasDiabetes && `Diabetes${detail(h.diabetesType)}`,
      h.hasHypertension && 'Hypertension',
      h.hasHeartDisease && `Heart disease${detail(h.heartCondition)}`,
      h.hasBleedingDisorder && 'Bleeding disorder',
      h.hasAsthma && 'Asthma',
      h.hasThyroid && `Thyroid disorder${detail(h.thyroidType)}`,
      ...infections,
      h.hasEpilepsy && 'Epilepsy',
      h.isPregnant && `Pregnant${detail(h.pregnancyWeeks ? `${h.pregnancyWeeks} weeks` : null)}`,
      h.otherConditions?.trim(),
    ].filter((note): note is string => !!note),
    medicines: h.currentMedications?.trim() || null,
  }
}

/**
 * The history in a sentence, for the AI and for what it answers. `history` is what
 * medicalHistoryFor left for the role, so the sentence says what is missing and
 * why, and never passes off "not shown" as "nothing recorded", or that as "none".
 */
export function medicalNotes(
  history: Partial<MedicalHistory> | null | undefined,
  access: MedicalAccess
): string {
  if (access === 'none') {
    return 'not shown to this role, allergies included. Whether something is recorded is not shown either.'
  }
  const { allergies, infections, illnesses, medicines } = medicalWords(history)
  const missing = (what: string) => `${what} not recorded, so not known`
  const parts = !history
    ? ['nothing recorded yet']
    : access === 'full'
      ? [
          allergies,
          ...(illnesses.length ? illnesses : [missing('illnesses')]),
          ...(medicines ? [] : [missing('medicines')]),
        ]
      : [allergies, ...(infections.length ? infections : [missing('infection risks')])]
  const gaps = !history || parts.some((part) => part.endsWith('not known'))
  return [
    parts.join(', '),
    gaps && 'Not recorded means that nobody wrote it down. Ask the patient',
    access === 'alerts' &&
      'This role sees only allergies and infection risks (hepatitis, HIV). Anything else is not shown to it',
  ]
    .filter(Boolean)
    .join('. ')
    .concat(gaps || access === 'alerts' ? '.' : '')
}
