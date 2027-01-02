import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { prisma } from '@/lib/prisma'
import { Prisma } from '@/lib/generated/prisma/client'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import {
  allergyColumns,
  allergyProblem,
  allergyRecord,
  infectionRisks,
  type AllergyInput,
} from '@/lib/allergies'
import { MEDICAL_ROLES, medicalAccess, medicalHistoryFor } from '@/lib/medical-history'

type Context = { params: Promise<{ id: string }> }

const find = (id: string, hospitalId: string) =>
  prisma.patient.findFirst({
    where: { id, hospitalId },
    select: { id: true, medicalHistory: true },
  })

const fail = async (message: string, status: number, extra?: object) =>
  NextResponse.json({ error: await translateError(message), ...extra }, { status })

// GET /api/patients/[id]/allergies — what the allergy label shows, as far as
// the role sees it. For a role that sees nothing there is only `medicalAccess`: a
// missing `allergies` never means that nothing is recorded.
export async function GET(_req: NextRequest, { params }: Context) {
  const { error, user, hospitalId } = await requireAuthAndRole()
  if (error || !hospitalId) return error || fail('Unauthorized', 401)

  const access = medicalAccess(user.role)
  if (access === 'none') return NextResponse.json({ medicalAccess: access })

  try {
    const patient = await find((await params).id, hospitalId)
    if (!patient) return fail('Patient not found', 404)
    const shown = medicalHistoryFor(patient.medicalHistory, user.role)
    return NextResponse.json({
      medicalAccess: shown.medicalAccess,
      allergies: allergyRecord(shown.medicalHistory),
      infections: infectionRisks(shown.medicalHistory),
      canEdit: access === 'full',
    })
  } catch (err) {
    logger.error({ err }, 'Error reading allergies:')
    return fail('Failed to load the allergies', 500)
  }
}

// PUT /api/patients/[id]/allergies — { allergies, askedAt }
// `askedAt` is the date of the record the person was looking at. If somebody
// recorded something else since, nothing is overwritten.
export async function PUT(req: NextRequest, { params }: Context) {
  const { error, hospitalId } = await requireAuthAndRole(MEDICAL_ROLES)
  if (error || !hospitalId) return error || fail('Unauthorized', 401)

  try {
    const { id } = await params
    const body = await req.json().catch(() => null)
    const input = body?.allergies as AllergyInput
    const problem = allergyProblem(input)
    if (problem) {
      return fail(
        problem === 'substanceMissing'
          ? 'Name what the patient is allergic to'
          : problem === 'tooLong'
            ? 'The text about the allergy is too long'
            : 'Choose whether the patient has allergies',
        400
      )
    }

    const patient = await find(id, hospitalId)
    if (!patient) return fail('Patient not found', 404)
    const current = allergyRecord(patient.medicalHistory)
    if (current.askedAt !== (body.askedAt ?? null)) {
      return fail('The allergies were changed in the meantime. Check them again.', 409, {
        allergies: current,
      })
    }

    // The AI summary of the patient was written without this.
    await prisma.patient.update({
      where: { id },
      data: { aiSummary: Prisma.JsonNull, aiSummaryAt: null },
    })
    const columns = allergyColumns(input)
    const saved = await prisma.medicalHistory.upsert({
      where: { patientId: id },
      create: { patientId: id, ...columns },
      update: columns,
    })
    return NextResponse.json({ allergies: allergyRecord(saved) })
  } catch (err) {
    logger.error({ err }, 'Error saving allergies:')
    return fail('Failed to save the allergies', 500)
  }
}
