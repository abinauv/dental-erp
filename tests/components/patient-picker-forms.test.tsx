// The forms that pick a patient: the server searches, as a clinic has far more
// patients than the newest few that fit in a list.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import React from 'react'

const params = vi.hoisted(() => ({ current: new URLSearchParams() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
  useSearchParams: () => params.current,
}))
vi.mock('@/components/clinical/voice-input', () => ({ VoiceInput: () => null }))

import { LabOrderEditor } from '@/components/lab/lab-order-editor'
import { TreatmentEditor } from '@/components/treatments/treatment-editor'
import { TreatmentPlanEditor } from '@/components/treatments/treatment-plan-editor'

const patient = (id: string, firstName: string, isActive = true) => ({
  id,
  patientId: `PAT-${id}`,
  firstName,
  lastName: 'Rao',
  phone: '9000000001',
  isActive,
})
const records: Record<string, ReturnType<typeof patient>> = {
  old: patient('old', 'Meera'),
  archived: patient('archived', 'Gone', false),
}

function urls() {
  return vi.mocked(global.fetch).mock.calls.map(([url]) => String(url))
}

beforeEach(() => {
  params.current = new URLSearchParams()
  global.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost')
    const id = url.pathname.match(/^\/api\/patients\/(.+)$/)?.[1]
    const json = id
      ? { patient: records[id] }
      : url.pathname === '/api/patients'
        ? { patients: [url.searchParams.has('search') ? records.old : patient('new', 'Newest')] }
        : { doctors: [], procedures: [], data: [] }
    return { ok: true, json: async () => json } as Response
  })
})

describe.each([
  ['lab order', LabOrderEditor],
  ['treatment', TreatmentEditor],
  ['treatment plan', TreatmentPlanEditor],
])('picking a patient in the %s form', (_, Editor: React.ComponentType) => {
  it('shows the newest, and finds any other by asking the server', async () => {
    render(<Editor />)
    expect(await screen.findByText('Newest Rao')).toBeInTheDocument()
    expect(urls()).toContain('/api/patients?limit=10')

    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'meera rao ' } })
    fireEvent.click(await screen.findByText('Meera Rao'))
    expect(urls()).toContain('/api/patients?limit=10&search=meera+rao')
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument()
  })

  it('opens with the patient it was opened for, however long ago they came', async () => {
    params.current = new URLSearchParams({ patientId: 'old' })
    render(<Editor />)
    expect(await screen.findByRole('button', { name: 'Change' })).toBeInTheDocument()
    expect(screen.getByText('Meera Rao')).toBeInTheDocument()
  })

  it('leaves the choice open if that patient is archived', async () => {
    params.current = new URLSearchParams({ patientId: 'archived' })
    render(<Editor />)
    expect(await screen.findByText('Newest Rao')).toBeInTheDocument()
    await waitFor(() => expect(urls()).toContain('/api/patients/archived'))
    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument()
  })
})
