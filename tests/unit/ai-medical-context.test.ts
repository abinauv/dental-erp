import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', async () => {
  const { Prisma } = await import('@/lib/generated/prisma/client')
  const { standIn } = await import('../helpers/schema-db')
  const db = standIn(Prisma.Decimal)
  return { default: db, prisma: db }
})

import { buildContext, serializeContext } from '@/lib/ai/context-builder'
import { executeIntent } from '@/lib/ai/command-executors'

/** What the model is told about a patient when someone with this role asks. */
async function told(role: string) {
  const user = { userId: 'u1', userName: 'A', userRole: role }
  const clinic = { hospitalId: 'h1', hospitalName: 'Clinic', hospitalPlan: 'FREE' }
  return serializeContext(await buildContext({ ...user, ...clinic, patientId: 'p1' }))
}
const answered = async (role: string) =>
  JSON.stringify(await executeIntent('check_patient', { query: 'x' }, { hospitalId: 'h1', role }))

describe.each([
  ['the chat’s knowledge of a patient', told],
  ['the chat’s patient lookup', answered],
])('%s', (_name, ask) => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['ADMIN', 'DOCTOR', 'RECEPTIONIST'])('has the whole history for %s', async (role) => {
    const text = await ask(role)
    expect(text).toContain('MedicalHistory.drugAllergies')
    expect(text).toContain('Diabetes (MedicalHistory.diabetesType)')
    expect(text).toContain('MedicalHistory.otherConditions')
  })

  it('has allergies and infection risks for a lab technician', async () => {
    const text = await ask('LAB_TECH')
    expect(text).toContain('MedicalHistory.materialAllergies')
    expect(text).toContain('Hepatitis (MedicalHistory.hepatitisType), HIV')
    expect(text).not.toMatch(/diabetes|epilepsy|pregnant|otherConditions|currentMedications/i)
    expect(text).toContain('Anything else is not shown to it')
  })

  it('has nothing for an accountant, and says so', async () => {
    const text = await ask('ACCOUNTANT')
    expect(text).not.toMatch(/MedicalHistory\.|diabetes|hepatitis|HIV|risk score/i)
    expect(text).toContain('not shown to this role')
  })
})
