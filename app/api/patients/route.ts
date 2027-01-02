import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole, checkPatientLimit } from '@/lib/api-helpers'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { allergyColumns, allergyProblem } from '@/lib/allergies'
import { redactPatient } from '@/lib/patient-privacy'
import { MEDICAL_ROLES, medicalHistoryFor } from '@/lib/medical-history'

// Generate unique patient ID for the hospital
async function generatePatientId(hospitalId: string): Promise<string> {
  const today = new Date()
  const prefix = `PAT${today.getFullYear()}`

  const lastPatient = await prisma.patient.findFirst({
    where: {
      hospitalId,
      patientId: {
        startsWith: prefix,
      },
    },
    orderBy: {
      patientId: 'desc',
    },
  })

  if (lastPatient) {
    const lastNumber = parseInt(lastPatient.patientId.slice(-5))
    return `${prefix}${String(lastNumber + 1).padStart(5, '0')}`
  }

  return `${prefix}00001`
}

// GET - List patients
export async function GET(request: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { searchParams } = new URL(request.url)
    const page = Math.max(1, parseInt(searchParams.get('page') || '1') || 1)
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '10') || 10))
    const search = searchParams.get('search')?.trim() || ''
    const all = searchParams.get('all') === 'true'

    const skip = (page - 1) * limit

    const where: any = {
      hospitalId,
      isActive: true,
    }

    if (search) {
      const nameTokens = search.split(/\s+/).filter(Boolean)
      where.OR = [
        { patientId: { contains: search } },
        { firstName: { contains: search } },
        { lastName: { contains: search } },
        { phone: { contains: search } },
        { email: { contains: search } },
        {
          AND: nameTokens.map((token) => ({
            OR: [{ firstName: { contains: token } }, { lastName: { contains: token } }],
          })),
        },
      ]
    }

    const [patients, total] = await Promise.all([
      prisma.patient.findMany({
        where,
        select: {
          id: true,
          patientId: true,
          firstName: true,
          lastName: true,
          phone: true,
          email: true,
          gender: true,
          age: true,
          bloodGroup: true,
          city: true,
          state: true,
        },
        orderBy: { createdAt: 'desc' },
        skip: all ? undefined : skip,
        take: all ? undefined : limit,
      }),
      prisma.patient.count({ where }),
    ])

    return NextResponse.json({
      patients,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    })
  } catch (error) {
    logger.error({ err: error }, 'Error fetching patients:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch patients') },
      { status: 500 }
    )
  }
}

// POST - Create new patient
export async function POST(request: NextRequest) {
  const { error, user, hospitalId } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    // Check patient limit
    const patientLimit = await checkPatientLimit(hospitalId)
    if (!patientLimit.allowed) {
      return NextResponse.json(
        {
          error: await translateError('Patient limit reached'),
          message: `Your plan allows up to ${patientLimit.max} patients. Please upgrade to add more.`,
          current: patientLimit.current,
          max: patientLimit.max,
        },
        { status: 403 }
      )
    }

    const body = await request.json()
    const {
      firstName,
      lastName,
      dateOfBirth,
      age,
      gender,
      bloodGroup,
      phone,
      alternatePhone,
      email,
      address,
      city,
      state,
      pincode,
      aadharNumber,
      occupation,
      referredBy,
      emergencyContactName,
      emergencyContactPhone,
      emergencyContactRelation,
      medicalHistory,
      allergies,
    } = body

    // Validate required fields
    if (!firstName || !lastName || !phone) {
      return NextResponse.json(
        { error: await translateError('First name, last name, and phone are required') },
        { status: 400 }
      )
    }

    // The form doesn't ask them either (app/(dashboard)/patients/new).
    if (allergies && !MEDICAL_ROLES.includes(user.role)) {
      return NextResponse.json({ error: await translateError('Forbidden') }, { status: 403 })
    }

    if (allergies && allergyProblem(allergies)) {
      return NextResponse.json(
        { error: await translateError('Name what the patient is allergic to') },
        { status: 400 }
      )
    }

    // "Not asked yet" leaves nothing behind: nothing is known then.
    const asked = !!allergies && allergies.status !== 'NOT_RECORDED'

    // Check for duplicate phone within this hospital
    const existingPatient = await prisma.patient.findFirst({
      where: { hospitalId, phone },
    })

    if (existingPatient) {
      return NextResponse.json(
        { error: await translateError('A patient with this phone number already exists') },
        { status: 409 }
      )
    }

    // Generate patient ID for this hospital
    const patientId = await generatePatientId(hospitalId)

    // Create patient with medical history
    const patient = await prisma.patient.create({
      data: {
        patientId,
        firstName,
        lastName,
        dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : null,
        age,
        gender,
        bloodGroup,
        phone,
        alternatePhone,
        email,
        address,
        city,
        state,
        pincode,
        aadharNumber,
        occupation,
        referredBy,
        emergencyContactName,
        emergencyContactPhone,
        emergencyContactRelation,
        hospitalId,
        medicalHistory:
          medicalHistory || asked
            ? {
                create: { ...medicalHistory, ...(asked && allergyColumns(allergies)) },
              }
            : undefined,
      },
      include: {
        medicalHistory: true,
      },
    })

    // Whoever registers a patient may record the history, but reads back only what
    // their role sees.
    const { medicalHistory: recorded, ...rest } = redactPatient(patient, user.role)
    return NextResponse.json(
      { ...rest, ...medicalHistoryFor(recorded, user.role) },
      { status: 201 }
    )
  } catch (error) {
    logger.error({ err: error }, 'Error creating patient:')
    return NextResponse.json(
      { error: await translateError('Failed to create patient') },
      { status: 500 }
    )
  }
}
