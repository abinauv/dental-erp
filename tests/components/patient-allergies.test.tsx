// @ts-nocheck
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import React from 'react'
import { PatientAllergies } from '@/components/patients/patient-allergies'

const asked = '2027-01-05T09:30:00.000Z'
const nothing = { status: 'NOT_RECORDED', drug: null, material: null, food: null, askedAt: null }
const none = { ...nothing, status: 'NONE_KNOWN', askedAt: asked }
const penicillin = { ...nothing, status: 'ALLERGIC', drug: 'Penicillin', askedAt: asked }

/** Answers per patient; a function decides itself, e.g. to answer later. */
let patients
beforeEach(() => {
  patients = {}
  global.fetch = vi.fn(async (url, options) => {
    const id = String(url).split('/')[3]
    const answer = patients[id]
    if (typeof answer === 'function') return answer(options)
    return { ok: true, status: 200, json: async () => ({ allergies: answer, canEdit: true }) }
  })
})
afterEach(() => vi.useRealTimers())

const label = () => screen.getByRole('region', { name: 'Allergies' })
const state = () => label().getAttribute('data-allergies')
const settled = (id) => waitFor(() => expect(state()).toBe(id))
const later = () => {
  let resolve
  const promise = new Promise((r) => (resolve = r))
  return {
    promise: () => promise,
    answer: (allergies) =>
      act(async () => resolve({ ok: true, json: async () => ({ allergies, canEdit: true }) })),
  }
}

describe('what the label says', () => {
  it('names the substances and their kind', async () => {
    patients.p1 = { ...penicillin, material: 'Latex' }
    render(<PatientAllergies patientId="p1" />)
    await settled('ALLERGIC')
    expect(label()).toHaveTextContent('Allergic to: Penicillin (medicine), Latex (material)')
  })

  it('shows a long list in full', async () => {
    const drug = 'Penicillin, Amoxicillin, Cefuroxime, Ibuprofen, Aspirin, Articaine, '.repeat(4)
    patients.p1 = { ...penicillin, drug }
    render(<PatientAllergies patientId="p1" />)
    await settled('ALLERGIC')
    expect(label()).toHaveTextContent(drug.trim())
    expect(label().innerHTML).not.toMatch(/truncate|line-clamp/)
  })

  it('says that there is an allergy when nobody wrote down to what', async () => {
    patients.p1 = { ...nothing, status: 'ALLERGIC' }
    render(<PatientAllergies patientId="p1" />)
    await settled('ALLERGIC')
    expect(label()).toHaveTextContent('Allergic, substance not recorded')
  })

  it('says "no known allergies" with the day somebody asked', async () => {
    patients.p1 = none
    render(<PatientAllergies patientId="p1" />)
    await settled('NONE_KNOWN')
    expect(label()).toHaveTextContent(/No known allergies \(asked on .*2027\)/)
  })

  it('does not make "nobody asked" look like "no allergies"', async () => {
    patients.p1 = nothing
    render(<PatientAllergies patientId="p1" />)
    await settled('NOT_RECORDED')
    expect(label()).toHaveTextContent('Allergies not recorded. Ask the patient.')
    expect(label()).not.toHaveTextContent(/no known/i)
  })

  it('shows nothing until a patient is chosen', () => {
    const { container } = render(<PatientAllergies patientId="" />)
    expect(container).toBeEmptyDOMElement()
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('while it is not known', () => {
  const unknown = () => {
    expect(label()).not.toHaveTextContent(/no known|allergic to/i)
    expect(within(label()).queryByRole('button', { name: /record|change/i })).toBeNull()
  }

  it('says that it is checking', async () => {
    const answer = later()
    patients.p1 = answer.promise
    render(<PatientAllergies patientId="p1" />)
    expect(state()).toBe('loading')
    expect(label()).toHaveTextContent('Checking allergies…')
    unknown()
    await answer.answer(penicillin)
    expect(state()).toBe('ALLERGIC')
  })

  it.each([
    ['the server reports an error', async () => ({ ok: false, status: 500 })],
    ['the session has ended', async () => ({ ok: false, status: 401 })],
    ['the network is away', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the answer is not JSON', async () => ({ ok: true, json: () => Promise.reject(new Error()) })],
    ['the answer is empty', async () => ({ ok: true, json: async () => ({}) })],
    ['the answer is unclear', async () => ({ ok: true, json: async () => ({ allergies: {} }) })],
  ])('says that it could not be loaded when %s', async (_, answer) => {
    patients.p1 = answer
    render(<PatientAllergies patientId="p1" />)
    await settled('failed')
    expect(label()).toHaveTextContent(
      'Allergies could not be loaded. Do not assume there are none.'
    )
    unknown()

    patients.p1 = penicillin
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(state()).toBe('loading')
    await settled('ALLERGIC')
  })

  it('does not check for ever', async () => {
    vi.useFakeTimers()
    patients.p1 = () => new Promise(() => {})
    render(<PatientAllergies patientId="p1" />)
    await act(() => vi.advanceTimersByTimeAsync(14_000))
    expect(state()).toBe('loading')
    await act(() => vi.advanceTimersByTimeAsync(2_000))
    expect(state()).toBe('failed')
  })
})

describe('when another patient is chosen', () => {
  it('drops the first patient’s allergies at once, before the new answer', async () => {
    const answer = later()
    patients.p1 = none
    patients.p2 = answer.promise
    const { rerender } = render(<PatientAllergies patientId="p1" />)
    await settled('NONE_KNOWN')
    rerender(<PatientAllergies patientId="p2" />)
    // No waiting here: this is what the very next picture on screen shows
    expect(state()).toBe('loading')
    await answer.answer(penicillin)
    expect(label()).toHaveTextContent('Penicillin')
  })

  it('ignores an answer about the first patient that arrives late', async () => {
    const [first, second] = [later(), later()]
    patients.p1 = first.promise
    patients.p2 = second.promise
    const { rerender } = render(<PatientAllergies patientId="p1" />)
    rerender(<PatientAllergies patientId="p2" />)
    await second.answer(penicillin)
    await first.answer(none)
    expect(state()).toBe('ALLERGIC')
  })

  it('shows nothing once no patient is chosen', async () => {
    patients.p1 = penicillin
    const { rerender, container } = render(<PatientAllergies patientId="p1" />)
    await settled('ALLERGIC')
    rerender(<PatientAllergies patientId={undefined} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('closes the form for the first patient', async () => {
    patients.p1 = nothing
    patients.p2 = nothing
    const { rerender } = render(<PatientAllergies patientId="p1" />)
    await settled('NOT_RECORDED')
    fireEvent.click(screen.getByRole('button', { name: 'Record' }))
    await screen.findByRole('dialog')
    rerender(<PatientAllergies patientId="p2" />)
    await settled('NOT_RECORDED')
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('coming back to a page that stayed open', () => {
  const comeBack = () => act(async () => document.dispatchEvent(new Event('visibilitychange')))

  it('picks up what somebody recorded meanwhile', async () => {
    patients.p1 = nothing
    render(<PatientAllergies patientId="p1" />)
    await settled('NOT_RECORDED')
    patients.p1 = penicillin
    await comeBack()
    await settled('ALLERGIC')
  })

  it('keeps what it knows when that fails', async () => {
    patients.p1 = penicillin
    render(<PatientAllergies patientId="p1" />)
    await settled('ALLERGIC')
    patients.p1 = async () => ({ ok: false, status: 500 })
    await comeBack()
    expect(state()).toBe('ALLERGIC')
  })
})

describe('recording allergies', () => {
  const open = async (record, button) => {
    patients.p1 = record
    render(<PatientAllergies patientId="p1" />)
    await settled(record.status)
    fireEvent.click(screen.getByRole('button', { name: button }))
    return screen.findByRole('dialog')
  }
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save allergies' }))
  const sent = () =>
    fetch.mock.calls.filter(([, o]) => o?.method === 'PUT').map(([, o]) => JSON.parse(o.body))

  it('asks for the substance, then saves and shows it', async () => {
    await open(nothing, 'Record')
    fireEvent.click(screen.getByRole('radio', { name: 'Yes, the patient is allergic' }))
    save()
    expect(await screen.findByRole('alert')).toHaveTextContent(/Write down what the patient/)
    expect(sent()).toEqual([])

    fireEvent.change(screen.getByLabelText('Medicines'), { target: { value: 'Penicillin' } })
    expect(screen.queryByRole('alert')).toBeNull()
    patients.p1 = penicillin
    save()
    await settled('ALLERGIC')
    expect(sent()).toEqual([
      {
        allergies: expect.objectContaining({ status: 'ALLERGIC', drug: 'Penicillin' }),
        askedAt: null,
      },
    ])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('can say that the patient does not know the substance', async () => {
    await open(nothing, 'Record')
    fireEvent.click(screen.getByRole('radio', { name: 'Yes, the patient is allergic' }))
    fireEvent.change(screen.getByLabelText('Medicines'), { target: { value: 'maybe aspirin' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /does not know what causes it/ }))
    save()
    await waitFor(() => expect(sent()).toHaveLength(1))
    expect(sent()[0].allergies).toMatchObject({ substanceUnknown: true, drug: '' })
  })

  it('asks for the substance of an old record that has none', async () => {
    await open({ ...nothing, status: 'ALLERGIC' }, 'Change')
    expect(screen.getByRole('radio', { name: 'Yes, the patient is allergic' })).toBeChecked()
    save()
    expect(await screen.findByRole('alert')).toHaveTextContent(/Write down what the patient/)
  })

  it('warns before it removes a substance', async () => {
    await open(penicillin, 'Change')
    fireEvent.click(screen.getByRole('radio', { name: /No known allergies/ }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Saving removes what is recorded: Penicillin.'
    )
  })

  it('shows what somebody else recorded instead of overwriting it', async () => {
    await open(nothing, 'Record')
    fireEvent.click(screen.getByRole('radio', { name: /No known allergies/ }))
    patients.p1 = async (options) =>
      options?.method === 'PUT'
        ? { ok: false, status: 409, json: async () => ({ allergies: penicillin }) }
        : { ok: true, json: async () => ({ allergies: penicillin, canEdit: true }) }
    save()
    expect(await screen.findByText(/Somebody changed the allergies/)).toBeInTheDocument()
    expect(screen.getByLabelText('Medicines')).toHaveValue('Penicillin')
    expect(document.querySelector('[data-allergies]')).toHaveAttribute('data-allergies', 'ALLERGIC')
  })

  it('compares with what the person saw, not with what the label picked up since', async () => {
    await open(nothing, 'Record')
    patients.p1 = penicillin
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
    fireEvent.click(screen.getByRole('radio', { name: /No known allergies/ }))
    save()
    await waitFor(() => expect(sent()).toHaveLength(1))
    expect(sent()[0].askedAt).toBeNull()
  })

  it('says when it was not saved, and keeps what was typed', async () => {
    await open(nothing, 'Record')
    fireEvent.click(screen.getByRole('radio', { name: 'Yes, the patient is allergic' }))
    fireEvent.change(screen.getByLabelText('Medicines'), { target: { value: 'Penicillin' } })
    patients.p1 = () => Promise.reject(new TypeError('Failed to fetch'))
    save()
    expect(await screen.findByText('Not saved. Please try again.')).toBeInTheDocument()
    expect(screen.getByLabelText('Medicines')).toHaveValue('Penicillin')
  })

  it('does not send a form that the label stands in', async () => {
    const outer = vi.fn((e) => e.preventDefault())
    patients.p1 = nothing
    render(
      <form onSubmit={outer}>
        <PatientAllergies patientId="p1" />
      </form>
    )
    await settled('NOT_RECORDED')
    fireEvent.click(screen.getByRole('button', { name: 'Record' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('radio', { name: /No known allergies/ }))
    save()
    await waitFor(() => expect(sent()).toHaveLength(1))
    expect(outer).not.toHaveBeenCalled()
  })

  it('offers no button to those who may not change it', async () => {
    patients.p1 = async () => ({
      ok: true,
      json: async () => ({ allergies: nothing, canEdit: false }),
    })
    render(<PatientAllergies patientId="p1" />)
    await settled('NOT_RECORDED')
    expect(within(label()).queryByRole('button')).toBeNull()
  })
})
