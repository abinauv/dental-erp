import { describe, it, expect } from 'vitest'
import {
  ALLERGY_MAX_LENGTH,
  allergyColumns,
  allergyProblem,
  allergyRecord,
  infectionRisks,
  substance,
} from '@/lib/allergies'

const asked = new Date('2027-01-05T09:30:00.000Z')
const blank = {
  hasAllergies: false,
  drugAllergies: null,
  foodAllergies: null,
  materialAllergies: null,
  allergiesAskedAt: null,
}

describe('allergyRecord', () => {
  it('knows nothing when there is no history, or one nobody asked for', () => {
    for (const history of [null, undefined, {}, blank]) {
      expect(allergyRecord(history).status).toBe('NOT_RECORDED')
    }
  })

  it('says "none known" only when somebody asked', () => {
    expect(allergyRecord({ ...blank, allergiesAskedAt: asked })).toEqual({
      status: 'NONE_KNOWN',
      drug: null,
      material: null,
      food: null,
      askedAt: asked.toISOString(),
    })
  })

  it('names the substances, whatever their kind', () => {
    expect(allergyRecord({ ...blank, hasAllergies: true, drugAllergies: ' Penicillin ' })).toEqual(
      expect.objectContaining({ status: 'ALLERGIC', drug: 'Penicillin' })
    )
    expect(allergyRecord({ ...blank, hasAllergies: true, materialAllergies: 'Latex' })).toEqual(
      expect.objectContaining({ status: 'ALLERGIC', material: 'Latex', drug: null })
    )
  })

  it('counts a substance even where the tick is missing', () => {
    for (const field of ['drugAllergies', 'foodAllergies', 'materialAllergies']) {
      expect(allergyRecord({ ...blank, [field]: 'Latex', allergiesAskedAt: asked }).status).toBe(
        'ALLERGIC'
      )
    }
  })

  it('stays allergic when nobody wrote down to what', () => {
    expect(allergyRecord({ ...blank, hasAllergies: true })).toEqual(
      expect.objectContaining({ status: 'ALLERGIC', drug: null, material: null, food: null })
    )
    // "Yes" in the substance field is an allergy without a substance
    expect(allergyRecord({ ...blank, drugAllergies: 'Yes' })).toEqual(
      expect.objectContaining({ status: 'ALLERGIC', drug: null })
    )
  })

  it('does not turn "none" in a substance field into an allergy, nor into "none known"', () => {
    for (const text of ['None', 'nil', 'N/A', 'NKDA', 'no known drug allergies', '-', 'Keine.']) {
      expect(allergyRecord({ ...blank, drugAllergies: text }).status).toBe('NOT_RECORDED')
      expect(allergyRecord({ ...blank, hasAllergies: true, drugAllergies: text })).toEqual(
        expect.objectContaining({ status: 'ALLERGIC', drug: null })
      )
    }
  })

  it('reads the date as the database and as the API send it', () => {
    expect(allergyRecord({ ...blank, allergiesAskedAt: asked.toISOString() as any }).askedAt).toBe(
      asked.toISOString()
    )
  })
})

describe('substance', () => {
  it('keeps what names something, also when it starts like "no"', () => {
    for (const text of [
      'Penicillin',
      'Nickel',
      'NSAIDs',
      'Novocaine',
      'Nonsteroidal painkillers',
      'an antibiotic, name unknown',
      'No penicillin!',
      'Latex (not sure)',
      'Jod',
      'Erdnüsse',
    ]) {
      expect(substance(text)).toBe(text)
    }
    expect(substance('  Penicillin,\n  Aspirin ')).toBe('Penicillin, Aspirin')
  })

  it('drops what names nothing', () => {
    for (const text of ['', '  ', 'no', 'Not known', 'unknown', 'unbekannt', '---', '0', null, 3]) {
      expect(substance(text)).toBeNull()
    }
  })
})

describe('allergyProblem', () => {
  it('asks for the substance when the patient is allergic', () => {
    expect(allergyProblem({ status: 'ALLERGIC' })).toBe('substanceMissing')
    expect(allergyProblem({ status: 'ALLERGIC', drug: ' ', food: 'none' })).toBe('substanceMissing')
    expect(allergyProblem({ status: 'ALLERGIC', food: 'Peanuts' })).toBeNull()
  })

  it('accepts that nobody knows the substance, when that is said', () => {
    expect(allergyProblem({ status: 'ALLERGIC', substanceUnknown: true })).toBeNull()
    expect(allergyProblem({ status: 'ALLERGIC', substanceUnknown: 'yes' })).toBe('substanceMissing')
  })

  it('needs nothing else for the other answers, and refuses anything unknown', () => {
    expect(allergyProblem({ status: 'NONE_KNOWN' })).toBeNull()
    expect(allergyProblem({ status: 'NOT_RECORDED' })).toBeNull()
    for (const input of [null, undefined, {}, { status: 'NONE' }, 'ALLERGIC']) {
      expect(allergyProblem(input)).toBe('invalid')
    }
  })

  it('refuses text that would not fit', () => {
    const long = (n: number) => 'a'.repeat(n)
    expect(allergyProblem({ status: 'ALLERGIC', food: long(ALLERGY_MAX_LENGTH.food) })).toBeNull()
    expect(allergyProblem({ status: 'ALLERGIC', food: long(ALLERGY_MAX_LENGTH.food + 1) })).toBe(
      'tooLong'
    )
  })
})

describe('infectionRisks', () => {
  const nothing = { hepatitis: false, hepatitisType: null, hiv: false }

  it('names what is recorded', () => {
    expect(infectionRisks({ hasHiv: true })).toEqual({ ...nothing, hiv: true })
    expect(infectionRisks({ hasHepatitis: true })).toEqual({ ...nothing, hepatitis: true })
    for (const hepatitisType of ['B', 'Hepatitis B', 'hep. B', ' hep B ']) {
      expect(infectionRisks({ hasHepatitis: true, hepatitisType }), hepatitisType).toEqual({
        ...nothing,
        hepatitis: true,
        hepatitisType: 'B',
      })
    }
  })

  it('counts a type without the tick, and the tick with an empty type', () => {
    expect(infectionRisks({ hasHepatitis: false, hepatitisType: 'C' }).hepatitis).toBe(true)
    expect(infectionRisks({ hasHepatitis: false, hepatitisType: 'yes' }).hepatitis).toBe(true)
    expect(infectionRisks({ hasHepatitis: true, hepatitisType: 'unknown' })).toEqual({
      ...nothing,
      hepatitis: true,
    })
  })

  it('names nothing when nothing is recorded', () => {
    expect(infectionRisks(null)).toEqual(nothing)
    expect(infectionRisks({ hasHepatitis: false, hepatitisType: 'negative' })).toEqual(nothing)
  })
})

describe('allergyColumns', () => {
  it('is read back as what was entered', () => {
    const back = (input: Parameters<typeof allergyColumns>[0]) =>
      allergyRecord(allergyColumns(input, asked))
    expect(back({ status: 'ALLERGIC', drug: 'Penicillin', material: '', food: null })).toEqual({
      status: 'ALLERGIC',
      drug: 'Penicillin',
      material: null,
      food: null,
      askedAt: asked.toISOString(),
    })
    expect(back({ status: 'ALLERGIC', substanceUnknown: true }).status).toBe('ALLERGIC')
    // A substance left over in the form must not survive "none known"
    expect(back({ status: 'NONE_KNOWN', drug: 'Penicillin' })).toEqual(
      expect.objectContaining({ status: 'NONE_KNOWN', drug: null })
    )
    expect(back({ status: 'NOT_RECORDED', drug: 'Penicillin' })).toEqual(
      expect.objectContaining({ status: 'NOT_RECORDED', drug: null, askedAt: null })
    )
  })
})
