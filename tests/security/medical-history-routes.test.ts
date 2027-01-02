/**
 * Nobody gets medical history that their role isn't shown, whichever route they
 * ask.
 *
 * The stand-in database answers every query the way Prisma would, by `select` and
 * `include`, and writes the name of the field into each text. Then every GET route
 * in the app is asked as each role, and its answer is searched for the fields that
 * role must not see. A new route, or a new field in an answer, is covered without
 * doing anything here.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { ALERT_FIELDS } from '@/lib/medical-history'
import { schemaText } from '../helpers/schema-db'

const state = vi.hoisted(() => ({ role: 'ADMIN' }))

vi.mock('@/lib/auth', () => ({
  auth: { api: { getSession: async () => ({ user: { id: 'user-1', staffId: 'staff-1' } }) } },
}))

vi.mock('@/lib/prisma', async () => {
  const { Prisma } = await import('@/lib/generated/prisma/client')
  const { standIn } = await import('../helpers/schema-db')
  const db = standIn(Prisma.Decimal, () => ({
    User: { role: state.role, hospitalId: 'clinic-1', isActive: true, mustChangePassword: false },
  }))
  return { default: db, prisma: db }
})

const schema = schemaText()
const fieldsOf = (model: string) =>
  [
    ...schema
      .split(`model ${model} {`)[1]
      .split('\n}')[0]
      .matchAll(/^ {2}(\w+) +\w/gm),
  ].map((match) => match[1])

// What is medical: the history itself, and what is written from it or about it.
const IDS = ['id', 'patientId', 'patient', 'createdAt', 'updatedAt']
const HISTORY = fieldsOf('MedicalHistory').filter((field) => !IDS.includes(field))
const TEXTS = [
  'Patient.aiSummary',
  'PatientRiskScore.factors',
  'PatientRiskScore.contraindications',
  'FormSubmission.data',
  'FormSubmission.signature',
  'FormSubmission.reviewNotes',
  'Treatment.chiefComplaint',
  'Treatment.diagnosis',
  'Treatment.findings',
  'Treatment.procedureNotes',
  'Treatment.complications',
  'Treatment.followUpNotes',
  'Prescription.diagnosis',
  'Prescription.notes',
]
function leaked(answer: string, role: string): string[] {
  const allowed: readonly string[] = role === 'LAB_TECH' ? ALERT_FIELDS : []
  return [
    ...HISTORY.filter((field) => !allowed.includes(field)).filter((field) =>
      answer.includes(`"${field}"`)
    ),
    ...HISTORY.filter((field) => !allowed.includes(field)).filter((field) =>
      answer.includes(`MedicalHistory.${field}`)
    ),
    ...TEXTS.filter((text) => answer.includes(text)),
  ]
}

// Signed in as staff. The others have their own sign-in, or none.
const OTHER = /\/api\/(patient-portal|public|cron|auth|health|ready|webhooks|devices\/ingest)\b/
const routes = Object.entries(import.meta.glob('../../app/api/**/route.ts'))
  .map(([path, load]) => [path.replace('../..', '').replace('/app', ''), load] as const)
  .filter(([path]) => !OTHER.test(path))
const QUERIES = ['', '?patientId=p1&type=treatment', '?patientId=p1&all=true&limit=5']

async function ask(load: () => Promise<unknown>, path: string, query: string) {
  const { GET } = (await load()) as { GET?: (...args: unknown[]) => Promise<Response> }
  if (!GET) return null
  const id = Promise.resolve({ id: 'x', documentId: 'x', provider: 'razorpay', path: ['x'] })
  const request = new NextRequest(`http://localhost${path.replace('/route.ts', '')}${query}`)
  const response = await GET(request, { params: id })
  const type = response.headers.get('content-type') ?? ''
  return {
    status: response.status,
    text: /json|html|csv|text/.test(type) ? await response.text() : '',
  }
}

describe('medical history in the answers of the API', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it.each(['LAB_TECH', 'ACCOUNTANT'])(
    'is not in any answer to %s',
    async (role) => {
      state.role = role
      const found: string[] = []
      let answered = 0
      for (const [path, load] of routes) {
        for (const query of QUERIES) {
          const answer = await ask(load, path, query).catch(() => null)
          if (answer?.status === 200) answered++
          const fields = answer ? leaked(answer.text, role) : []
          if (fields.length > 0) found.push(`${path}${query}: ${[...new Set(fields)].join(', ')}`)
        }
      }
      expect(found).toEqual([])
      // Most routes do answer the stand-in: an empty list isn't for lack of answers.
      expect(answered).toBeGreaterThan(60)
    },
    180_000
  )

  it('is found by this test where it is shown', async () => {
    state.role = 'DOCTOR'
    const seen = async (path: string) => {
      const [, load] = routes.find(([route]) => route === path)!
      return leaked((await ask(load, path, ''))!.text, 'DOCTOR')
    }
    expect(await seen('/api/patients/[id]/route.ts')).toEqual(
      expect.arrayContaining(['hasDiabetes', 'currentMedications', 'Treatment.diagnosis'])
    )
    expect(await seen('/api/appointments/[id]/route.ts')).toContain('otherConditions')
    expect(await seen('/api/forms/route.ts')).toContain('FormSubmission.data')
  })

  it('reaches a lab technician as far as they need it, where they need it', async () => {
    state.role = 'LAB_TECH'
    for (const path of ['/api/patients/[id]/route.ts', '/api/lab-orders/[id]/route.ts']) {
      const [, load] = routes.find(([route]) => route === path)!
      const { text } = (await ask(load, path, ''))!
      for (const field of ALERT_FIELDS) expect(text).toContain(`"${field}"`)
      expect(text).toContain('"medicalAccess":"alerts"')
    }
  })

  it('is missing for an accountant with a word about it', async () => {
    state.role = 'ACCOUNTANT'
    for (const path of ['/api/patients/[id]/route.ts', '/api/appointments/[id]/route.ts']) {
      const [, load] = routes.find(([route]) => route === path)!
      const { text } = (await ask(load, path, ''))!
      expect(text).toContain('"medicalAccess":"none"')
      expect(text).not.toContain('"medicalHistory"')
    }
  })
})
