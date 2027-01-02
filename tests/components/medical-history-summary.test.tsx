import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import en from '@/messages/en-IN.json'
import { MedicalHistorySummary } from '@/components/patients/medical-history-summary'
import { medicalHistoryFor } from '@/lib/medical-history'

const history = {
  hasAllergies: true,
  drugAllergies: 'Penicillin',
  materialAllergies: 'Latex',
  hasHepatitis: true,
  hepatitisType: 'B',
  hasDiabetes: true,
  diabetesType: 'Type 2',
  otherConditions: 'Migraine',
  currentMedications: 'Metformin',
}
const NOTHING = { hasAllergies: false, hasHepatitis: false, hasDiabetes: false }

/** What someone with this role reads when the record is `saved`. */
function shownTo(role: string, saved: object | null, alertsOnly?: boolean) {
  const { medicalAccess, medicalHistory } = medicalHistoryFor(saved, role)
  const { container, unmount } = render(
    <MedicalHistorySummary
      access={medicalAccess}
      history={medicalHistory as any}
      alertsOnly={alertsOnly}
    />
  )
  const text = container.textContent ?? ''
  unmount()
  return text
}

describe('the medical history on a page', () => {
  it('is complete for a doctor', () => {
    const text = shownTo('DOCTOR', history)
    for (const part of ['Penicillin', 'Latex', 'Diabetes (Type 2)', 'Hepatitis (B)', 'Metformin']) {
      expect(text).toContain(part)
    }
    expect(text).not.toContain('your role')
  })

  it('has allergies and infection risks for a lab technician, and says that this is not all', () => {
    const text = shownTo('LAB_TECH', history)
    expect(text).toMatch(/Penicillin.*Latex.*Infection risks.*Hepatitis \(B\)/)
    expect(text).not.toMatch(/Diabetes|Migraine|Metformin/)
    expect(text).toContain('Your role sees only allergies and infection risks')
  })

  it('tells an accountant that it isn’t shown, whatever is recorded', () => {
    for (const saved of [history, NOTHING, null]) {
      expect(shownTo('ACCOUNTANT', saved)).toBe(en.patients.medical.notShown)
    }
  })

  it('keeps "nothing recorded" and "no risks recorded" apart', () => {
    expect(shownTo('LAB_TECH', null)).toContain("aren't known")
    expect(shownTo('LAB_TECH', NOTHING)).toContain('No allergies or infection risks are recorded.')
    expect(shownTo('DOCTOR', null)).toBe('No medical history recorded')
  })

  it('shows a doctor only the alerts on a lab order, without a word about their role', () => {
    const text = shownTo('DOCTOR', history, true)
    expect(text).toMatch(/Penicillin.*Hepatitis \(B\)/)
    expect(text).not.toMatch(/Diabetes|Metformin|your role/i)
  })
})
