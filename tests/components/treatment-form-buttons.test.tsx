// @ts-nocheck
// The buttons inside the treatment form, with the real tooth chart and AI panel:
// using them must not submit the form.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import React from 'react'

vi.mock('@/components/clinical/voice-input', () => ({ VoiceInput: () => null }))

import { TreatmentEditor } from '@/components/treatments/treatment-editor'

const treatment = {
  id: 't1',
  treatmentNo: 'TRT0001',
  status: 'PLANNED',
  patientId: 'p1',
  doctorId: 'd1',
  procedureId: 'pr1',
  appointmentId: null,
  patient: { id: 'p1', patientId: 'PAT001', firstName: 'Rahul', lastName: 'Sharma', phone: '98' },
  procedure: { id: 'pr1', code: 'SC', name: 'Scaling', category: 'PREVENTIVE', basePrice: 1200 },
  toothNumbers: '16',
  chiefComplaint: '',
  followUpRequired: false,
  followUpDate: null,
  cost: '1200',
}

const saves = () => global.fetch.mock.calls.filter(([url, init]) => init?.method === 'PUT')

beforeEach(() => {
  global.fetch = vi.fn(async (url: string) => ({
    ok: true,
    json: async () =>
      url.startsWith('/api/treatments/t1')
        ? treatment
        : { patients: [], doctors: [], procedures: [] },
  }))
})

describe('buttons inside the treatment form', () => {
  it('picks teeth without saving, then saves them all', async () => {
    render(<TreatmentEditor treatmentId="t1" />)
    fireEvent.click(await screen.findByTitle(/^46:/))
    fireEvent.click(screen.getByTitle(/^47:/))
    expect(saves()).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }))
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(JSON.parse(saves()[0][1].body).toothNumbers).toBe('16,46,47')
  })

  it('leaves only the save button able to submit', async () => {
    const { container } = render(<TreatmentEditor treatmentId="t1" />)
    await screen.findByTitle(/^46:/)
    const submitters = [...container.querySelectorAll('form button')].filter(
      (b) => b.type === 'submit'
    )
    expect(submitters.map((b) => b.textContent)).toEqual(['Save Changes'])
  })
})
