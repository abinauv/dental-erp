// @ts-nocheck
// The allergy label has tests of its own. These check that every page where
// somebody treats, prescribes or books shows it, for the right patient.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import React, { Suspense } from 'react'

const nav = vi.hoisted(() => ({ query: '', push: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, refresh: vi.fn(), back: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.query),
  useParams: () => ({ id: 'p1' }),
  usePathname: () => '/',
}))
vi.mock('@/components/patients/patient-allergies', () => ({
  PatientAllergies: ({ patientId, infections }) => (
    <div data-testid="allergies" data-infections={infections}>
      {patientId}
    </div>
  ),
}))
vi.mock('@/components/dental-chart', () => ({ DentalChart: () => null }))
vi.mock('@/components/treatments/dental-chart', () => ({ DentalChart: () => null }))
vi.mock('@/components/ai/patient-360', () => ({ Patient360: () => null }))
vi.mock('@/components/ai/treatment-assist', () => ({ TreatmentAssist: () => null }))
vi.mock('@/components/ai/duplicate-detector', () => ({ DuplicateDetector: () => null }))
vi.mock('@/components/forms/patient-form-submissions', () => ({
  PatientFormSubmissions: () => null,
}))
vi.mock('@/components/insurance/patient-insurance', () => ({ PatientInsurance: () => null }))
vi.mock('@/components/clinical/voice-input', () => ({ VoiceInput: () => null }))

import { TreatmentEditor } from '@/components/treatments/treatment-editor'
import { TreatmentPlanEditor } from '@/components/treatments/treatment-plan-editor'
import TreatmentPage from '@/app/(dashboard)/treatments/[id]/page'
import PlanPage from '@/app/(dashboard)/treatments/plans/[id]/page'
import NewPrescriptionPage from '@/app/(dashboard)/prescriptions/new/page'
import PrescriptionPage from '@/app/(dashboard)/prescriptions/[id]/page'
import NewAppointmentPage from '@/app/(dashboard)/appointments/new/page'
import AppointmentPage from '@/app/(dashboard)/appointments/[id]/page'
import EditAppointmentPage from '@/app/(dashboard)/appointments/[id]/edit/page'
import PatientPage from '@/app/(dashboard)/patients/[id]/page'
import EditPatientPage from '@/app/(dashboard)/patients/[id]/edit/page'
import NewPatientPage from '@/app/(dashboard)/patients/new/page'
import LabOrderPage from '@/app/(dashboard)/lab/orders/[id]/page'
import { LabOrderEditor } from '@/components/lab/lab-order-editor'
import { RoleProvider } from '@/components/layout/role-context'

const person = (id, firstName) => ({
  id,
  patientId: id.toUpperCase(),
  firstName,
  lastName: 'X',
  phone: `98${id}`,
  email: null,
  dateOfBirth: null,
  gender: 'FEMALE',
  bloodGroup: null,
  medicalHistory: null,
})
const kavya = person('p1', 'Kavya')
const rahul = person('p2', 'Rahul')
const doctor = { id: 'd1', firstName: 'Priya', lastName: 'Kumar', specialization: null }
const procedure = {
  id: 'pr1',
  code: 'D1',
  name: 'Filling',
  category: 'RESTORATIVE',
  basePrice: '1',
}
const at = '2027-01-05T00:00:00.000Z'

const answers = {
  '/api/patients/p101': {
    patient: {
      ...person('p101', 'Meera'),
      isActive: true,
      appointments: [],
      treatments: [],
      invoices: [],
      documents: [],
      _count: { appointments: 0, treatments: 0, invoices: 0, documents: 0 },
    },
  },
  '/api/patients/p1/timeline': { timeline: [] },
  '/api/patients/p1': {
    patient: {
      ...kavya,
      appointments: [],
      treatments: [],
      invoices: [],
      documents: [],
      _count: { appointments: 0, treatments: 0, invoices: 0, documents: 0 },
    },
  },
  '/api/patients': { patients: [kavya, rahul], data: [kavya, rahul] },
  '/api/staff/doctors': { doctors: [doctor] },
  '/api/staff': { staff: [doctor] },
  '/api/procedures': { procedures: [procedure] },
  '/api/treatments/t1': {
    id: 't1',
    treatmentNo: 'T1',
    status: 'PLANNED',
    patientId: 'p1',
    doctorId: 'd1',
    procedureId: 'pr1',
    cost: '1',
    createdAt: at,
    updatedAt: at,
    patient: kavya,
    doctor,
    procedure,
    appointment: null,
    invoiceItems: [],
  },
  '/api/treatment-plans/pl1': {
    id: 'pl1',
    planNumber: 'PL1',
    title: 'Plan',
    status: 'DRAFT',
    estimatedCost: '1',
    createdAt: at,
    updatedAt: at,
    patient: kavya,
    items: [],
  },
  '/api/prescriptions/p1': {
    data: {
      id: 'rx1',
      prescriptionNo: 'RX1',
      createdAt: at,
      patient: kavya,
      doctor,
      medications: [],
    },
    hospital: { name: 'Clinic' },
  },
  '/api/lab-orders/o1': {
    data: {
      id: 'o1',
      orderNumber: 'LAB1',
      patientId: 'p1',
      patientCode: 'P1',
      patientName: 'Kavya X',
      firstName: 'Kavya',
      lastName: 'X',
      patientPhone: '98p1',
      medicalAccess: 'alerts',
      medicalHistory: { hasHepatitis: true, hepatitisType: 'B' },
      labVendorId: 'v1',
      vendorName: 'Smile Lab',
      workType: 'CROWN',
      status: 'CREATED',
      orderDate: at,
      history: [],
      documents: [],
    },
    success: true,
  },
  '/api/lab-vendors': { data: [{ id: 'v1', name: 'Smile Lab' }] },
  '/api/appointments/a1': {
    id: 'a1',
    appointmentNo: 'A1',
    status: 'SCHEDULED',
    scheduledDate: at,
    scheduledTime: '10:00',
    duration: 30,
    appointmentType: 'CHECK_UP',
    priority: 'NORMAL',
    createdAt: at,
    updatedAt: at,
    doctorId: 'd1',
    patient: kavya,
    doctor,
    treatments: [],
  },
}

beforeEach(() => {
  nav.query = ''
  global.fetch = vi.fn(async (url) => {
    const key = Object.keys(answers).find((path) => String(url).startsWith(path))
    return { ok: true, json: async () => answers[key] ?? {} }
  })
})

const show = (element) =>
  act(async () => {
    render(<Suspense fallback={null}>{element}</Suspense>)
  })
const label = () => screen.getByTestId('allergies')
const params = (id) => Promise.resolve({ id })

describe('the allergy label', () => {
  it.each([
    ['a patient', () => <PatientPage params={params('p1')} />],
    ['editing a patient', () => <EditPatientPage />],
    ['a treatment', () => <TreatmentPage params={params('t1')} />],
    ['editing a treatment', () => <TreatmentEditor treatmentId="t1" />],
    ['a treatment plan', () => <PlanPage params={params('pl1')} />],
    ['editing a treatment plan', () => <TreatmentPlanEditor planId="pl1" />],
    ['a prescription', () => <PrescriptionPage params={params('rx1')} />],
    ['an appointment', () => <AppointmentPage params={params('a1')} />],
    ['editing an appointment', () => <EditAppointmentPage params={params('a1')} />],
  ])('is on the page for %s, outside the page’s form', async (_, page) => {
    await show(page())
    await waitFor(() => expect(label()).toHaveTextContent('p1'))
    expect(label().closest('form')).toBeNull()
  })

  it.each([
    // The page itself names the infection risks; the form leaves that to the label.
    ['a lab order', () => <LabOrderPage params={params('o1')} />, 'false', 1],
    ['editing a lab order', () => <LabOrderEditor orderId="o1" />, null, 0],
  ])('is on the page for %s, with the infection risks once', async (_, page, infections, named) => {
    await show(page())
    await waitFor(() => expect(label()).toHaveTextContent('p1'))
    expect(label().getAttribute('data-infections')).toBe(infections)
    expect(label().closest('form')).toBeNull()
    expect(screen.queryAllByText('Hepatitis (B)')).toHaveLength(named)
  })

  it.each([
    ['recording a treatment', () => <TreatmentEditor />, /search patient/i],
    ['planning a treatment', () => <TreatmentPlanEditor />, /search patient/i],
    ['writing a prescription', () => <NewPrescriptionPage />, /search patient/i],
    ['booking an appointment', () => <NewAppointmentPage />, /search/i],
  ])('follows the chosen patient when %s', async (_, page, searchField) => {
    await show(page())
    const choose = async (name) => {
      fireEvent.change(await screen.findByPlaceholderText(searchField), { target: { value: name } })
      fireEvent.click(await screen.findByText(new RegExp(`${name}\\s+X`), {}, { timeout: 3000 }))
    }
    await waitFor(() => expect(label()).toBeEmptyDOMElement())
    await choose('Kavya')
    expect(label()).toHaveTextContent('p1')
    expect(label().closest('form')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    expect(label()).toBeEmptyDOMElement()
    await choose('Rahul')
    expect(label()).toHaveTextContent('p2')
  })

  it.each([
    ['a treatment', () => <TreatmentEditor />],
    ['a treatment plan', () => <TreatmentPlanEditor />],
    ['a lab order', () => <LabOrderEditor />],
    ['an appointment', () => <NewAppointmentPage />],
    ['the patient’s own page', () => <PatientPage params={params('p101')} />],
  ])('is there from the start for a patient who comes with the link to %s', async (_, page) => {
    nav.query = 'patientId=p101'
    let answer
    const others = global.fetch
    global.fetch = vi.fn((url) =>
      String(url).endsWith('/p101') ? new Promise((resolve) => (answer = resolve)) : others(url)
    )
    await show(page())
    // The server hasn't said anything about the patient yet
    expect(screen.queryAllByText(/Meera/)).toHaveLength(0)
    const first = label()
    expect(first).toHaveTextContent('p101')
    await act(async () => answer(await others('/api/patients/p101')))
    expect((await screen.findAllByText(/Meera/))[0]).toBeInTheDocument()
    // Still the same one: a new one would ask the server again
    expect(label()).toBe(first)
    expect(first).toHaveTextContent('p101')
  })

  it('goes again when that patient does not exist', async () => {
    nav.query = 'patientId=gone'
    const others = global.fetch
    global.fetch = vi.fn((url) =>
      String(url).endsWith('/gone') ? Promise.resolve({ ok: false, status: 404 }) : others(url)
    )
    await show(<TreatmentEditor />)
    await waitFor(() => expect(label()).toBeEmptyDOMElement())
  })
})

describe('registering a patient without asking about allergies', () => {
  it.each(['LAB_TECH', 'ACCOUNTANT'])('as %s', async (role) => {
    await show(
      <RoleProvider value={role}>
        <NewPatientPage />
      </RoleProvider>
    )
    expect(screen.queryByText('Allergies')).toBeNull()
    for (const [name, value] of [
      [/^First Name/, 'Kavya'],
      [/^Last Name/, 'Iyengar'],
      [/^Phone/, '9841055501'],
    ]) {
      fireEvent.change(screen.getByLabelText(name), { target: { value } })
    }
    fireEvent.submit(document.querySelector('form'))
    await waitFor(() => expect(fetch.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(true))
    const [, options] = fetch.mock.calls.find(([, o]) => o?.method === 'POST')
    expect(JSON.parse(options.body)).not.toHaveProperty('allergies')
  })
})

describe('registering a patient', () => {
  const fill = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
  const save = () => fireEvent.submit(document.querySelector('form'))
  const sent = () => {
    const call = fetch.mock.calls.find(([, o]) => o?.method === 'POST')
    return call && JSON.parse(call[1].body)
  }
  beforeEach(async () => {
    await show(<NewPatientPage />)
    fill(/^First Name/, 'Kavya')
    fill(/^Last Name/, 'Iyengar')
    fill(/^Phone/, '9841055501')
  })

  it('does not claim that somebody asked', async () => {
    expect(screen.getByRole('radio', { name: 'Not asked yet' })).toBeChecked()
    save()
    await waitFor(() => expect(sent()?.allergies.status).toBe('NOT_RECORDED'))
  })

  it('asks for the substance when the patient is allergic', async () => {
    fireEvent.click(screen.getByRole('radio', { name: 'Yes, the patient is allergic' }))
    save()
    expect(await screen.findByRole('alert')).toHaveTextContent(/Write down what the patient/)
    expect(sent()).toBeUndefined()
    fill('Dental materials, latex', 'Latex')
    save()
    await waitFor(() =>
      expect(sent()?.allergies).toMatchObject({ status: 'ALLERGIC', material: 'Latex' })
    )
  })
})
