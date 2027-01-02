// @ts-nocheck
/**
 * An empty medical history is never "no allergies", "no illnesses" or "no risk".
 *
 * Every place that turns a history into words, for people or for the AI, is asked
 * about patients of whom nothing is known. It has to say that it isn't known, and
 * must not say or imply "none". A new place belongs in PLACES.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import React, { Suspense } from 'react'
import { NextRequest } from 'next/server'
import prisma from '../__mocks__/prisma'
import de from '@/messages/de-DE.json'

const state = vi.hoisted(() => ({ role: 'DOCTOR', history: null as unknown }))
vi.mock('@/lib/prisma', () => ({ prisma, default: prisma }))
vi.mock('@/lib/api-helpers', () => ({
  requireAuthAndRole: async () => ({
    error: null,
    user: { id: 'u1', role: state.role },
    hospitalId: 'h1',
    session: { user: { id: 'u1', role: state.role } },
  }),
}))
vi.mock('@/lib/ai/openrouter', () => ({
  complete: vi.fn(async () => ({ content: '{"safe":true,"interactions":[]}', usage: {} })),
  extractJSON: (text: string) => text,
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: 'o1' }),
  usePathname: () => '/',
}))

import { complete } from '@/lib/ai/openrouter'
import { buildContext, serializeContext } from '@/lib/ai/context-builder'
import { executeIntent } from '@/lib/ai/command-executors'
import { medicalHistoryFor } from '@/lib/medical-history'
import { POST as clinical } from '@/app/api/ai/clinical/route'
import { POST as analyze } from '@/app/api/ai/analyze/route'
import { GET as allergies } from '@/app/api/patients/[id]/allergies/route'
import { MedicalHistorySummary } from '@/components/patients/medical-history-summary'
import { PatientAllergies } from '@/components/patients/patient-allergies'
import { RoleProvider } from '@/components/layout/role-context'
import { TreatmentAssist } from '@/components/ai/treatment-assist'
import LabOrderPage from '@/app/(dashboard)/lab/orders/[id]/page'
import VideoRoom from '@/components/video/video-room'

const ids = { params: Promise.resolve({ id: 'p1' }) }
const post = (route, body) =>
  route(new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }))
const toTheAI = () => complete.mock.calls.map(([messages]) => messages.at(-1).content).join('\n')
const onScreen = async (element) => {
  await act(async () => {
    render(<Suspense fallback={null}>{element}</Suspense>)
  })
  return () => document.body.textContent
}
const shown = () => medicalHistoryFor(state.history, state.role)

// Each answers with the words that somebody, or the AI, reads.
const PLACES = {
  'what the chat knows about a patient': async () => {
    const who = { userId: 'u1', userName: 'A', userRole: state.role }
    const clinic = { hospitalId: 'h1', hospitalName: 'Clinic', hospitalPlan: 'FREE' }
    return serializeContext(await buildContext({ ...who, ...clinic, patientId: 'p1' }))
  },
  'the chat’s patient lookup': async () =>
    JSON.stringify(
      await executeIntent('check_patient', { query: 'x' }, { hospitalId: 'h1', role: state.role })
    ),
  'the medical history box': async () => {
    const { medicalAccess, medicalHistory } = shown()
    return onScreen(<MedicalHistorySummary access={medicalAccess} history={medicalHistory} />)
  },
  'the allergies line, with the infection risks for the lab': async () => {
    const text = await onScreen(
      <RoleProvider value={state.role}>
        <PatientAllergies patientId="p1" />
      </RoleProvider>
    )
    await waitFor(() => expect(text()).not.toContain('Checking'))
    return text
  },
  'a lab order': async () => {
    const text = await onScreen(
      <RoleProvider value={state.role}>
        <LabOrderPage params={Promise.resolve({ id: 'o1' })} />
      </RoleProvider>
    )
    await waitFor(() => expect(text()).toMatch(/LAB1[\s\S]*allerg/i))
    await waitFor(() => expect(text()).not.toContain('Checking'))
    return text
  },
}
// For those who treat the patient
const FOR_DOCTORS = {
  'the AI’s summary of a patient': async () => {
    await post(clinical, { type: 'patient_summary', patientId: 'p1', refresh: true })
    return toTheAI()
  },
  'the question of the drug check': async () => {
    await post(clinical, { type: 'drug_check', patientId: 'p1', newMedication: 'Ibuprofen' })
    return toTheAI().replace('"recordedHistory":null', 'nothing recorded')
  },
  'the answer of the drug check': async () => {
    const res = await post(clinical, { type: 'drug_check', patientId: 'p1', newMedication: 'X' })
    const answer = await res.json()
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => answer }))
    const text = await onScreen(<TreatmentAssist patientId="p1" />)
    fireEvent.change(screen.getByPlaceholderText(/Amoxicillin/), { target: { value: 'X' } })
    fireEvent.click(screen.getByRole('button', { name: 'Check' }))
    await screen.findAllByText(/Ask first/)
    return text
  },
  'the risk score': async () => {
    const res = await post(analyze, { type: 'risk_score', patientId: 'p1' })
    return complete.mock.calls.length
      ? complete.mock.calls[0][0][0].content.split('PATIENT MEDICAL HISTORY:')[1].split('\n\n')[0]
      : (await res.json()).error
  },
  'a video consultation': async () =>
    onScreen(
      <VideoRoom
        roomUrl="https://daily.co/r"
        roomName="r"
        token="t"
        provider="daily"
        participantName="A"
        isDoctor
        consultationId="c1"
        patient={{ id: 'p1', patientId: 'P1', firstName: 'A', lastName: 'B', ...shown() }}
      />
    ),
}

const blank = {
  hasAllergies: false,
  hasDiabetes: false,
  hasHepatitis: false,
  hasHiv: false,
  isPregnant: false,
  otherConditions: '',
  currentMedications: null,
  smokingStatus: 'NEVER',
  alcoholConsumption: 'NEVER',
}
const asked = { ...blank, allergiesAskedAt: new Date('2027-01-05T09:00:00Z') }

// Saying that a gap is not a "none" is what we want to read.
const HONEST = /[^.]*(doesn't mean|does not mean|do not assume|never turn)[^.]*\.?/gi
const NONE =
  /\bno (known |recorded )?(allerg|illness|disease|condition|medic(?!al history)|infection|risk|interaction|contraindication)|\b(none|healthy|unremarkable|free of|without)\b|✓/i
const implies = (text) => text.replace(HONEST, '').match(NONE)?.[0] ?? null
const NOT_KNOWN =
  /not recorded|nothing (is )?recorded|nobody (has )?recorded|aren't known|not known|no medical history on file/i

beforeEach(() => {
  complete.mockClear()
  const patient = () => ({
    id: 'p1',
    patientId: 'P1',
    firstName: 'A',
    lastName: 'B',
    age: 40,
    medicalHistory: state.history,
    treatmentPlans: [],
    appointments: [],
    invoices: [],
  })
  prisma.patient.findFirst.mockImplementation(async () => patient())
  prisma.patient.findUnique.mockImplementation(async () => patient())
  prisma.patient.update.mockResolvedValue({})
  for (const model of ['appointment', 'treatment', 'invoice', 'patientRiskScore']) {
    prisma[model].findMany.mockResolvedValue([])
  }
  prisma.patientRiskScore.findFirst.mockResolvedValue(null)
  global.fetch = vi.fn(async (url) =>
    String(url).includes('/allergies')
      ? allergies(new NextRequest('http://localhost/x'), ids)
      : {
          ok: true,
          json: async () => ({
            success: true,
            data: {
              id: 'o1',
              orderNumber: 'LAB1',
              patientId: 'p1',
              status: 'CREATED',
              workType: 'CROWN',
              orderDate: '2027-01-05T00:00:00.000Z',
              history: [],
              documents: [],
              ...shown(),
            },
          }),
        }
  )
})
afterEach(cleanup)

const read = async (place) => {
  const text = await place()
  return typeof text === 'function' ? text() : text
}

describe.each([
  ['no record at all', null],
  ['a record with nothing in it', blank],
])('with %s', (_, history) => {
  it.each([
    ...Object.keys({ ...PLACES, ...FOR_DOCTORS }).map((name) => ['DOCTOR', name]),
    ...Object.keys(PLACES).map((name) => ['LAB_TECH', name]),
  ])('%s: %s says that it is not known', async (role, name) => {
    Object.assign(state, { role, history })
    const text = await read({ ...PLACES, ...FOR_DOCTORS }[name])
    expect(implies(text), text).toBeNull()
    expect(text).toMatch(NOT_KNOWN)
  })
})

describe('once somebody asked about allergies', () => {
  it.each([
    ...Object.keys({ ...PLACES, ...FOR_DOCTORS }).map((name) => ['DOCTOR', name]),
    ...Object.keys(PLACES).map((name) => ['LAB_TECH', name]),
  ])('%s: %s still says that the rest is not known', async (role, name) => {
    Object.assign(state, { role, history: asked })
    const text = await read({ ...PLACES, ...FOR_DOCTORS }[name])
    // "No known allergies" is now right, and nothing else
    const rest = text.replace(/No known allergies[^.]{0,40}(2027-01-05|2027\))/g, '')
    expect(implies(rest), text).toBeNull()
    if (!(role === 'DOCTOR' && name.startsWith('the allergies line'))) {
      expect(rest).toMatch(NOT_KNOWN)
    }
  })

  it('the chat and the checks say on which day', async () => {
    Object.assign(state, { role: 'DOCTOR', history: asked })
    for (const name of ['what the chat knows about a patient', 'the chat’s patient lookup']) {
      expect(await read(PLACES[name])).toContain('asked on 2027-01-05')
    }
    for (const name of ['the risk score', 'the question of the drug check']) {
      complete.mockClear()
      expect(await read(FOR_DOCTORS[name])).toContain('asked on 2027-01-05')
    }
  })
})

it('the German texts don’t imply it either', () => {
  const { patients, treatments } = de
  const { noHistory, notRecorded, nothingFoundYet } = treatments.assist
  const texts = [
    patients.detail.nothingRecorded,
    ...['notRecorded', 'noAlerts', 'alertsUnknown', 'notShown'].map((k) => patients.medical[k]),
    ...['NOT_RECORDED', 'failed', 'notShown', 'loading'].map((k) => patients.allergies.state[k]),
    patients.allergies.askTheClinic,
    patients.allergies.infections.notRecorded,
    patients.allergies.infections.unknown,
    noHistory,
    nothingFoundYet,
    ...Object.values(notRecorded),
  ]
  for (const text of texts) {
    const rest = text.replace(/[^.]*(heißt nicht|nicht davon ausgehen)[^.]*\.?/g, '')
    expect(rest, text).not.toMatch(/\bkeine?[nrs]?\b|✓|unauffällig|gesund\b/i)
  }
})

it('notices the sentences it is there for', () => {
  for (const text of [
    'recorded, with no allergies or illnesses in it',
    'No known allergies',
    'No infection risks are recorded.',
    'Allergies: none',
    '✓ No interactions detected',
    'The patient is healthy.',
  ]) {
    expect(implies(text), text).not.toBeNull()
  }
})
