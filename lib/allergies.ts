import type { MedicalHistory } from '@/lib/generated/prisma/client'

/**
 * What is recorded about a patient's allergies, told apart into the cases that
 * matter when someone is about to treat them.
 *
 * `hasAllergies` in the database starts as false, so false alone can mean
 * "none" or "nobody asked". Only `allergiesAskedAt` says that somebody asked:
 * without it a patient never counts as free of allergies.
 */
export type AllergyStatus = 'ALLERGIC' | 'NONE_KNOWN' | 'NOT_RECORDED'

/** What the patient is allergic to, by kind. */
export interface AllergySubstances {
  drug: string | null
  material: string | null
  food: string | null
}

export interface AllergyRecord extends AllergySubstances {
  status: AllergyStatus
  /** When somebody last asked and wrote the answer down. */
  askedAt: string | null
}

export const ALLERGY_KINDS = ['drug', 'material', 'food'] as const
export type AllergyKind = (typeof ALLERGY_KINDS)[number]

/** As long as the columns allow. */
export const ALLERGY_MAX_LENGTH: Record<AllergyKind, number> = {
  drug: 1000,
  material: 190,
  food: 190,
}

/** Who reads a patient's whole medical history. */
export const HISTORY_READERS = ['ADMIN', 'DOCTOR', 'RECEPTIONIST']

/**
 * Who sees allergies and infection risks: also the lab, which handles the
 * patient's impressions and materials, but reads nothing else. Nobody else.
 */
export const ALLERGY_READERS = [...HISTORY_READERS, 'LAB_TECH']

/** Who records allergies: the people who ask the patient. */
export const ALLERGY_EDITORS = ['ADMIN', 'DOCTOR', 'RECEPTIONIST']

export const ALLERGY_SELECT = {
  hasAllergies: true,
  drugAllergies: true,
  foodAllergies: true,
  materialAllergies: true,
  allergiesAskedAt: true,
} as const

type AllergyColumns = Pick<MedicalHistory, keyof typeof ALLERGY_SELECT>

export const INFECTION_SELECT = {
  hasHepatitis: true,
  hepatitisType: true,
  hasHiv: true,
} as const

/**
 * Infections that endanger whoever handles the patient's impressions. Nobody
 * records when they asked about these, so false means "not recorded", never "no".
 */
export interface InfectionRisks {
  hepatitis: boolean
  /** "B", when that is known. */
  hepatitisType: string | null
  hiv: boolean
}

// Written into a substance field, these name none: "no", "not known" and the
// like. They must not show up as "Allergic to: none".
const NAMES_NONE = new RegExp(
  `^(${[
    'no|none|nil|nka|nkda|n/?a|negative|nothing|not (allergic|applicable)',
    'no (known )?((drug|food|material) )?allerg(y|ies)( known)?',
    'unknown|not known|not sure',
    'nein|keine?|keine (bekannten? )?allergien?( bekannt)?|nicht bekannt|unbekannt',
    '[-–—.?0]+',
  ].join('|')})[.!]?$`,
  'i'
)

// These say that there is an allergy, but not to what.
const ONLY_YES = /^(yes|y|true|allergic|allergy|ja|allergisch|allergie)[.!]?$/i

const tidy = (value: unknown) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''

/** The substance as written, or null when the text names none. */
export function substance(value: unknown): string | null {
  const text = tidy(value)
  return !text || NAMES_NONE.test(text) || ONLY_YES.test(text) ? null : text
}

export function allergyRecord(history: Partial<AllergyColumns> | null | undefined): AllergyRecord {
  const substances = {
    drug: substance(history?.drugAllergies),
    material: substance(history?.materialAllergies),
    food: substance(history?.foodAllergies),
  }
  const askedAt = history?.allergiesAskedAt
    ? new Date(history.allergiesAskedAt).toISOString()
    : null
  // What was written down counts even where the tick was forgotten.
  const written = [history?.drugAllergies, history?.materialAllergies, history?.foodAllergies]
  const allergic =
    history?.hasAllergies === true ||
    written.some((text) => substance(text) || ONLY_YES.test(tidy(text)))
  return {
    ...substances,
    status: allergic ? 'ALLERGIC' : askedAt ? 'NONE_KNOWN' : 'NOT_RECORDED',
    askedAt,
  }
}

export function infectionRisks(
  history: Partial<Pick<MedicalHistory, keyof typeof INFECTION_SELECT>> | null | undefined
): InfectionRisks {
  const type = substance(history?.hepatitisType)
  return {
    // What was written down counts even where the tick was forgotten.
    hepatitis:
      history?.hasHepatitis === true || !!type || ONLY_YES.test(tidy(history?.hepatitisType)),
    hepatitisType: type?.replace(/^hep(atitis)?\b[\s.:-]*/i, '') || null,
    hiv: history?.hasHiv === true,
  }
}

/** What the allergy form sends. */
export interface AllergyInput extends Partial<AllergySubstances> {
  status: AllergyStatus
  /** The patient is allergic to something, but nobody knows to what. */
  substanceUnknown?: boolean
}

export type AllergyProblem = 'invalid' | 'substanceMissing' | 'tooLong'

/** The first thing wrong with what was entered, or null. */
export function allergyProblem(input: unknown): AllergyProblem | null {
  const { status, ...rest } = (input ?? {}) as Partial<AllergyInput>
  if (status === 'NONE_KNOWN' || status === 'NOT_RECORDED') return null
  if (status !== 'ALLERGIC') return 'invalid'
  const named = ALLERGY_KINDS.map((kind) => [kind, substance(rest[kind])] as const)
  if (named.every(([, text]) => !text) && rest.substanceUnknown !== true) return 'substanceMissing'
  if (named.some(([kind, text]) => text && text.length > ALLERGY_MAX_LENGTH[kind])) return 'tooLong'
  return null
}

/** The columns to save for an input without problems. */
export function allergyColumns(input: AllergyInput, now = new Date()): AllergyColumns {
  const allergic = input.status === 'ALLERGIC'
  return {
    hasAllergies: allergic,
    drugAllergies: allergic ? substance(input.drug) : null,
    foodAllergies: allergic ? substance(input.food) : null,
    materialAllergies: allergic ? substance(input.material) : null,
    allergiesAskedAt: input.status === 'NOT_RECORDED' ? null : now,
  }
}
