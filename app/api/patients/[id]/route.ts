import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import prisma from '@/lib/prisma'
import { Prisma } from '@/lib/generated/prisma/client'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { redactPatient, seesCharges, seesIdNumber } from '@/lib/patient-privacy'
import { medicalHistoryFor, withoutClinicalText } from '@/lib/medical-history'

// GET /api/patients/[id] - Get a specific patient with all details
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, user, hospitalId } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params

    const patient = await prisma.patient.findFirst({
      where: { id, hospitalId },
      include: {
        medicalHistory: true,
        appointments: {
          take: 10,
          orderBy: { scheduledDate: 'desc' },
          include: {
            doctor: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
        },
        treatments: {
          take: 10,
          orderBy: { createdAt: 'desc' },
          include: {
            procedure: {
              select: {
                name: true,
                category: true,
              },
            },
            doctor: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
        },
        invoices: {
          take: 10,
          orderBy: { createdAt: 'desc' },
          include: {
            payments: true,
          },
        },
        documents: {
          where: { isArchived: false },
          orderBy: { createdAt: 'desc' },
          take: 20,
        },
        dentalChart: true,
      },
    })

    if (!patient) {
      return NextResponse.json(
        { error: await translateError('Patient not found') },
        { status: 404 }
      )
    }

    // Counted for this patient alone: as a `_count` in the query above, MySQL
    // would first count the records of every patient there is.
    const ofPatient = { where: { patientId: patient.id } }
    const [appointmentCount, treatmentCount, invoiceCount, documentCount] = await Promise.all([
      prisma.appointment.count(ofPatient),
      prisma.treatment.count(ofPatient),
      prisma.invoice.count(ofPatient),
      prisma.document.count(ofPatient),
    ])

    const withCharges = seesCharges(user.role)
    const { invoices, medicalHistory, treatments, ...rest } = redactPatient(patient, user.role)

    return NextResponse.json({
      success: true,
      patient: {
        ...rest,
        ...medicalHistoryFor(medicalHistory, user.role),
        treatments: treatments
          .map((treatment) => withoutClinicalText(treatment, user.role))
          .map(({ cost, ...treatment }) => (withCharges ? { cost, ...treatment } : treatment)),
        // Left out, not empty: the page hides its billing tab then.
        ...(withCharges && { invoices }),
        _count: {
          appointments: appointmentCount,
          treatments: treatmentCount,
          invoices: invoiceCount,
          documents: documentCount,
        },
      },
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Error fetching patient:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch patient') },
      { status: 500 }
    )
  }
}

// PUT /api/patients/[id] - Update a patient
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, user, hospitalId } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params
    const body = await req.json()

    // Check if patient exists and belongs to this hospital
    const existingPatient = await prisma.patient.findFirst({
      where: { id, hospitalId },
    })

    if (!existingPatient) {
      return NextResponse.json(
        { error: await translateError('Patient not found') },
        { status: 404 }
      )
    }

    const {
      firstName,
      lastName,
      email,
      phone,
      alternatePhone,
      dateOfBirth,
      age,
      gender,
      bloodGroup,
      aadharNumber,
      address,
      city,
      state,
      pincode,
      occupation,
      referredBy,
      emergencyContactName,
      emergencyContactPhone,
      emergencyContactRelation,
    } = body

    const patient = await prisma.patient.update({
      where: { id },
      data: {
        firstName,
        lastName,
        email,
        phone,
        alternatePhone,
        dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : undefined,
        age,
        gender,
        bloodGroup,
        // From the roles that see it; the others can't have meant to change it
        ...(seesIdNumber(user.role) && { aadharNumber }),
        address,
        city,
        state,
        pincode,
        occupation,
        referredBy,
        emergencyContactName,
        emergencyContactPhone,
        emergencyContactRelation,
        // Clear cached AI summary so it regenerates on next view
        aiSummary: Prisma.JsonNull,
        aiSummaryAt: null,
      },
    })

    return NextResponse.json({
      success: true,
      patient: redactPatient(patient, user.role),
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Error updating patient:')
    return NextResponse.json(
      { error: await translateError('Failed to update patient') },
      { status: 500 }
    )
  }
}

// DELETE /api/patients/[id] - Soft delete a patient. For admins, like the other
// deletions: it cancels the patient's appointments and no screen undoes it.
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN'])

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params

    const patient = await prisma.patient.findFirst({
      where: { id, hospitalId },
    })

    if (!patient) {
      return NextResponse.json(
        { error: await translateError('Patient not found') },
        { status: 404 }
      )
    }

    // Cancel any pending/scheduled appointments for this patient
    await prisma.appointment.updateMany({
      where: {
        patientId: id,
        hospitalId,
        status: { in: ['SCHEDULED', 'CONFIRMED'] },
      },
      data: {
        status: 'CANCELLED',
        notes: 'Auto-cancelled: Patient deactivated',
      },
    })

    // Soft delete
    await prisma.patient.update({
      where: { id },
      data: { isActive: false },
    })

    return NextResponse.json({
      success: true,
      message: 'Patient deactivated successfully',
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Error deleting patient:')
    return NextResponse.json(
      { error: await translateError('Failed to delete patient') },
      { status: 500 }
    )
  }
}
