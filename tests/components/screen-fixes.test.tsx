// @ts-nocheck
// Screens that broke with real data: the treatment page crashed on every
// treatment (it read a `prescriptions` list the API never sends), the patient
// page's medical history card read fields that don't exist and showed nothing,
// and blood groups showed as stored (O_POSITIVE).
import { describe, it, expect, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import React, { Suspense } from 'react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), back: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}))
// Panels with their own tests; they need the AI provider, a canvas and more.
vi.mock('@/components/dental-chart', () => ({ DentalChart: () => null }))
vi.mock('@/components/ai/patient-360', () => ({ Patient360: () => null }))
vi.mock('@/components/ai/treatment-assist', () => ({ TreatmentAssist: () => null }))
vi.mock('@/components/forms/patient-form-submissions', () => ({
  PatientFormSubmissions: () => null,
}))
vi.mock('@/components/insurance/patient-insurance', () => ({ PatientInsurance: () => null }))
vi.mock('@/components/clinical/voice-input', () => ({ VoiceInput: () => null }))

import TreatmentDetailPage from '@/app/(dashboard)/treatments/[id]/page'
import PatientDetailPage from '@/app/(dashboard)/patients/[id]/page'
import { bloodGroupLabel } from '@/lib/patient-format'

const patient = {
  id: 'p1',
  patientId: 'PAT0001',
  firstName: 'Rahul',
  lastName: 'Sharma',
  phone: '9876543301',
  email: null,
  dateOfBirth: null,
  gender: 'MALE',
  bloodGroup: 'O_POSITIVE',
}

function api(byPath) {
  global.fetch = vi.fn(async (url) => {
    const path = String(url)
    const body = Object.entries(byPath).find(([prefix]) => path.startsWith(prefix))?.[1] ?? {}
    return { ok: true, json: async () => body }
  })
}

async function show(element) {
  await act(async () => {
    render(<Suspense fallback={null}>{element}</Suspense>)
  })
}

describe('treatment page', () => {
  it('opens, links its invoice and books the follow-up for the patient', async () => {
    api({
      '/api/treatments/t1': {
        id: 't1',
        treatmentNo: 'TRT-0042',
        chiefComplaint: null,
        diagnosis: 'Caries',
        findings: null,
        procedureNotes: null,
        materialsUsed: null,
        complications: null,
        toothNumbers: '36',
        status: 'COMPLETED',
        cost: '1500',
        startTime: null,
        endTime: null,
        followUpRequired: true,
        followUpDate: null,
        createdAt: '2026-11-02T10:00:00.000Z',
        updatedAt: '2026-11-02T10:00:00.000Z',
        patient,
        doctor: {
          id: 'd1',
          firstName: 'Priya',
          lastName: 'Kumar',
          specialization: null,
          phone: null,
        },
        procedure: {
          id: 'pr1',
          code: 'D2391',
          name: 'Composite filling',
          category: 'RESTORATIVE',
          description: null,
          defaultDuration: 30,
          basePrice: '1500',
          preInstructions: null,
          postInstructions: null,
        },
        appointment: null,
        // What the API sends: invoice items, and no prescriptions at all.
        invoiceItems: [
          {
            id: 'ii1',
            invoice: {
              id: 'inv1',
              invoiceNo: 'INV-202611-0042',
              status: 'PAID',
              totalAmount: '1500',
            },
          },
          {
            id: 'ii2',
            invoice: {
              id: 'inv1',
              invoiceNo: 'INV-202611-0042',
              status: 'PAID',
              totalAmount: '1500',
            },
          },
        ],
      },
    })
    await show(<TreatmentDetailPage params={Promise.resolve({ id: 't1' })} />)

    expect(await screen.findByText('TRT-0042')).toBeInTheDocument()
    const invoice = screen
      .getAllByRole('link')
      .find((a) => a.getAttribute('href') === '/billing/invoices/inv1')
    expect(invoice).toHaveTextContent('INV-202611-0042')
    expect(screen.getAllByText('INV-202611-0042')).toHaveLength(1)
    const followUp = screen
      .getAllByRole('link')
      .find((a) => a.getAttribute('href')?.startsWith('/appointments/new'))
    expect(followUp.getAttribute('href')).toBe('/appointments/new?patientId=p1')
    expect(screen.getByText('O+')).toBeInTheDocument()
  })
})

describe('patient page', () => {
  const page = (medicalHistory, medicalAccess = 'full') => {
    api({
      '/api/patients/p1/timeline': { timeline: [] },
      '/api/patients/p1': {
        patient: {
          ...patient,
          address: null,
          city: null,
          state: null,
          pincode: null,
          occupation: null,
          medicalAccess,
          medicalHistory,
          appointments: [],
          treatments: [],
          invoices: [],
          documents: [],
          _count: { appointments: 0, treatments: 0, invoices: 0, documents: 0 },
        },
      },
    })
    return show(<PatientDetailPage params={Promise.resolve({ id: 'p1' })} />)
  }
  const none = {
    hasAllergies: false,
    drugAllergies: null,
    foodAllergies: null,
    materialAllergies: null,
    hasDiabetes: false,
    diabetesType: null,
    hasHypertension: false,
    hasHeartDisease: false,
    heartCondition: null,
    hasBleedingDisorder: false,
    hasAsthma: false,
    hasThyroid: false,
    thyroidType: null,
    hasHepatitis: false,
    hepatitisType: null,
    hasHiv: false,
    hasEpilepsy: false,
    isPregnant: false,
    otherConditions: null,
    currentMedications: null,
  }

  it('shows the medical history as recorded: allergies, conditions, medications', async () => {
    await page({
      ...none,
      hasAllergies: true,
      drugAllergies: 'Penicillin',
      hasDiabetes: true,
      diabetesType: 'Type 2',
      hasHypertension: true,
      otherConditions: 'Migraine',
      currentMedications: 'Metformin 500 mg',
    })
    expect(await screen.findByText('Drugs: Penicillin')).toBeInTheDocument()
    expect(screen.getByText('Diabetes (Type 2)')).toBeInTheDocument()
    expect(screen.getByText('Hypertension')).toBeInTheDocument()
    expect(screen.getByText('Migraine')).toBeInTheDocument()
    expect(screen.getByText('Metformin 500 mg')).toBeInTheDocument()
    expect(screen.getAllByText('O+').length).toBeGreaterThan(0)
    expect(screen.queryByText('O_POSITIVE')).not.toBeInTheDocument()
  })

  it('says when allergies are noted without details, and when nothing is recorded', async () => {
    await page({ ...none, hasAllergies: true })
    expect(await screen.findByText('Allergies noted, not specified')).toBeInTheDocument()
  })

  it('says so when the history has nothing in it', async () => {
    await page({ ...none })
    expect(await screen.findByText('No medical history recorded')).toBeInTheDocument()
  })

  it('tells a role without access that the history is not shown, not that there is none', async () => {
    await page(undefined, 'none')
    expect(await screen.findByText(/isn't shown to your role/)).toBeInTheDocument()
    expect(screen.queryByText('No medical history recorded')).not.toBeInTheDocument()
  })
})

describe('bloodGroupLabel', () => {
  it('writes blood groups as the forms do', () => {
    expect(bloodGroupLabel('AB_NEGATIVE')).toBe('AB-')
    expect(bloodGroupLabel('O_POSITIVE')).toBe('O+')
    expect(bloodGroupLabel(null)).toBe('')
  })
})
