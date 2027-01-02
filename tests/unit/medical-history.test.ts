import { describe, expect, it } from 'vitest'
import {
  MEDICAL_ROLES,
  medicalAccess,
  medicalHistoryFor,
  medicalNotes,
  withoutClinicalText,
} from '@/lib/medical-history'
import { redactPatient } from '@/lib/patient-privacy'

const history = {
  id: 'm1',
  patientId: 'p1',
  hasAllergies: true,
  drugAllergies: 'Penicillin',
  foodAllergies: null,
  materialAllergies: 'Latex',
  allergiesAskedAt: '2027-01-05',
  hasHepatitis: true,
  hepatitisType: 'B',
  hasHiv: false,
  hasDiabetes: true,
  diabetesType: 'Type 2',
  isPregnant: true,
  pregnancyWeeks: 12,
  otherConditions: 'Migraine',
  currentMedications: 'Metformin',
  additionalNotes: 'Anxious',
}
const SECRET = /Type 2|Migraine|Metformin|Anxious|iabetes|regnan/

describe('who sees the medical history', () => {
  it.each([
    ['ADMIN', 'full'],
    ['DOCTOR', 'full'],
    ['RECEPTIONIST', 'full'],
    ['LAB_TECH', 'alerts'],
    ['ACCOUNTANT', 'none'],
    ['SOMETHING_NEW', 'none'],
    ['toString', 'none'],
  ])('%s: %s', (role, access) => {
    expect(medicalAccess(role)).toBe(access)
  })

  it('lists the roles that see all of it, for routes that are only theirs', () => {
    expect(MEDICAL_ROLES).toEqual(['ADMIN', 'DOCTOR', 'RECEPTIONIST'])
  })
})

describe('medicalHistoryFor', () => {
  it.each(['ADMIN', 'DOCTOR', 'RECEPTIONIST'])('gives %s everything', (role) => {
    expect(medicalHistoryFor(history, role)).toEqual({
      medicalAccess: 'full',
      medicalHistory: history,
    })
  })

  it('gives a lab technician allergies and infection risks', () => {
    const answer = medicalHistoryFor(history, 'LAB_TECH')
    expect(answer).toEqual({
      medicalAccess: 'alerts',
      medicalHistory: {
        hasAllergies: true,
        drugAllergies: 'Penicillin',
        foodAllergies: null,
        materialAllergies: 'Latex',
        allergiesAskedAt: '2027-01-05',
        hasHepatitis: true,
        hepatitisType: 'B',
        hasHiv: false,
      },
    })
    expect(JSON.stringify(answer)).not.toMatch(SECRET)
  })

  it('tells an accountant that it isn’t shown, and not whether something is recorded', () => {
    expect(medicalHistoryFor(history, 'ACCOUNTANT')).toEqual({ medicalAccess: 'none' })
    expect(medicalHistoryFor(null, 'ACCOUNTANT')).toEqual({ medicalAccess: 'none' })
  })

  it('says that nothing is recorded to those who may know', () => {
    for (const role of ['DOCTOR', 'LAB_TECH']) {
      expect(medicalHistoryFor(undefined, role)).toMatchObject({ medicalHistory: null })
    }
  })
})

describe('medicalNotes, for the AI', () => {
  const notes = (role: string, saved: typeof history | null = history) =>
    medicalNotes(medicalHistoryFor(saved, role).medicalHistory as any, medicalAccess(role))

  it('has everything for a doctor', () => {
    expect(notes('DOCTOR')).toBe(
      'Allergies: Penicillin; Latex, Diabetes (Type 2), Hepatitis (B), Pregnant (12 weeks), Migraine'
    )
  })

  it('leaves out the rest for the others, and says so', () => {
    expect(notes('LAB_TECH')).toMatch(
      /^Allergies: Penicillin; Latex, Hepatitis \(B\)\. .*not shown/
    )
    expect(notes('ACCOUNTANT')).toMatch(/^not shown to this role/)
    for (const role of ['LAB_TECH', 'ACCOUNTANT']) expect(notes(role)).not.toMatch(SECRET)
  })

  it('tells "nobody asked" from "none known"', () => {
    const blank = { hasAllergies: false, hasHepatitis: false }
    const asked = { ...blank, allergiesAskedAt: new Date() }
    for (const role of ['DOCTOR', 'LAB_TECH']) {
      expect(notes(role, blank as any)).toMatch(/^Allergies not recorded, ask the patient, no /)
      expect(notes(role, asked as any)).toMatch(/^No known allergies, the patient was asked, no /)
      expect(notes(role, { ...blank, hasAllergies: true } as any)).toMatch(/^Allergic, but to what/)
      expect(notes(role, asked as any)).toMatch(/does not mean that there are none/)
    }
  })

  it('never passes off "not shown" as "nothing recorded", or the other way round', () => {
    expect(notes('ACCOUNTANT', null)).toBe(notes('ACCOUNTANT'))
    expect(notes('DOCTOR', null)).toMatch(/^nothing recorded yet/)
    expect(notes('LAB_TECH', null)).toMatch(/^nothing recorded yet/)
  })
})

it('keeps what a dentist wrote in a treatment from the roles without the history', () => {
  const treatment = { id: 't1', toothNumbers: '11', diagnosis: 'x', procedureNotes: 'y' }
  expect(withoutClinicalText(treatment, 'RECEPTIONIST')).toEqual(treatment)
  for (const role of ['LAB_TECH', 'ACCOUNTANT']) {
    expect(withoutClinicalText(treatment, role)).toEqual({ id: 't1', toothNumbers: '11' })
  }
})

it('keeps the AI summary, which is written from the history, from them too', () => {
  const patient = { id: 'p1', aiSummary: { flags: ['Penicillin'] }, aiSummaryAt: new Date() }
  expect(redactPatient(patient, 'DOCTOR')).toEqual(patient)
  for (const role of ['LAB_TECH', 'ACCOUNTANT']) {
    expect(redactPatient(patient, role)).toEqual({ id: 'p1' })
  }
})
