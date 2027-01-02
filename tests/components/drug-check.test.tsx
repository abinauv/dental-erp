import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TreatmentAssist } from '@/components/ai/treatment-assist'

const SAFE = '✓ No interactions detected'
const fetchMock = vi.fn()
const answer = (data: object) => ({ json: async () => ({ success: true, data }) })

function renderForm() {
  const onSubmit = vi.fn((e: any) => e.preventDefault())
  render(
    <form onSubmit={onSubmit}>
      <TreatmentAssist patientId="p1" procedureId="x1" />
    </form>
  )
  const field = screen.getByRole('textbox')
  return {
    onSubmit,
    field,
    type: (value: string) => fireEvent.change(field, { target: { value } }),
  }
}

describe('the drug check in the treatment form', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  it('shows an answer only for the drug it was asked for', async () => {
    fetchMock.mockResolvedValue(answer({ safe: true, interactions: [], historyRecorded: true }))
    const { type } = renderForm()
    type('Paracetamol')
    fireEvent.click(screen.getByRole('button', { name: 'Check' }))
    expect(await screen.findByText(SAFE)).toBeTruthy()

    type('Amoxicillin')
    expect(screen.queryByText(SAFE)).toBeNull()
  })

  it('drops an answer that arrives after another drug was typed', async () => {
    let arrive!: (r: object) => void
    fetchMock.mockReturnValue(new Promise((resolve) => (arrive = resolve)))
    const { type } = renderForm()
    type('Paracetamol')
    fireEvent.click(screen.getByRole('button', { name: 'Check' }))
    type('Amoxicillin')
    arrive(answer({ safe: true, interactions: [] }))
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Check' }) as HTMLButtonElement).disabled).toBe(
        false
      )
    )
    expect(screen.queryByText(SAFE)).toBeNull()
  })

  it('checks on Enter without submitting the treatment', async () => {
    fetchMock.mockResolvedValue(answer({ safe: false, interactions: [], allergies: [] }))
    const { field, type } = renderForm()
    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    type('Amoxicillin')
    // false: the browser's own action, submitting the form, is prevented.
    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      type: 'drug_check',
      patientId: 'p1',
      newMedication: 'Amoxicillin',
    })
  })

  it('warns when no medical history is recorded', async () => {
    fetchMock.mockResolvedValue(answer({ safe: true, interactions: [], historyRecorded: false }))
    const { type } = renderForm()
    type('Paracetamol')
    fireEvent.click(screen.getByRole('button', { name: 'Check' }))
    expect(await screen.findByText(/Nothing is recorded about this patient/)).toBeTruthy()
  })

  it('says which part of the history is not recorded, and is green only when all is', async () => {
    const all = { allergiesRecorded: true, illnessesRecorded: true, medicinesRecorded: true }
    for (const [recorded, warning] of [
      [{ ...all, allergiesRecorded: false }, /Allergies are not recorded/],
      [{ ...all, illnessesRecorded: false }, /Illnesses are not recorded/],
      [{ ...all, medicinesRecorded: false }, /not recorded which medicines/],
      [all, null],
    ] as const) {
      fetchMock.mockResolvedValue(
        answer({ safe: true, interactions: [], historyRecorded: true, ...recorded })
      )
      const { type } = renderForm()
      type('Paracetamol')
      fireEvent.click(screen.getByRole('button', { name: 'Check' }))
      if (warning) {
        expect(await screen.findByText(warning)).toBeTruthy()
        expect(screen.getByText(/^Incomplete check/)).toBeTruthy()
        expect(screen.queryByText(SAFE)).toBeNull()
      } else {
        expect(await screen.findByText(SAFE)).toBeTruthy()
        expect(screen.queryByText(/Ask first/)).toBeNull()
      }
      cleanup()
    }
  })
})
