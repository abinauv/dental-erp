import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

// GET - Get unbilled treatments for a patient
export async function GET(request: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'ACCOUNTANT', 'RECEPTIONIST'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { searchParams } = new URL(request.url)
    const patientId = searchParams.get('patientId')

    if (!patientId) {
      return NextResponse.json(
        { error: await translateError('Patient ID is required') },
        { status: 400 }
      )
    }

    // Check if patient exists
    const patient = await prisma.patient.findUnique({
      where: { id: patientId, hospitalId },
      select: {
        id: true,
        patientId: true,
        firstName: true,
        lastName: true,
      },
    })

    if (!patient) {
      return NextResponse.json(
        { error: await translateError('Patient not found') },
        { status: 404 }
      )
    }

    // Find treatments that are not linked to any invoice item
    const treatments = await prisma.treatment.findMany({
      where: {
        hospitalId,
        patientId,
        status: { in: ['COMPLETED', 'IN_PROGRESS'] },
        // On no invoice, or only on cancelled ones
        invoiceItems: {
          none: { invoice: { status: { not: 'CANCELLED' } } },
        },
      },
      include: {
        procedure: {
          select: {
            id: true,
            code: true,
            name: true,
            category: true,
            basePrice: true,
          },
        },
        doctor: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    })

    // Format treatments for invoice creation
    const unbilledItems = treatments.map((treatment) => ({
      treatmentId: treatment.id,
      treatmentNo: treatment.treatmentNo,
      description: treatment.procedure
        ? `${treatment.procedure.name} (${treatment.procedure.code})`
        : 'Treatment',
      procedure: treatment.procedure,
      doctor: treatment.doctor
        ? `Dr. ${treatment.doctor.firstName} ${treatment.doctor.lastName}`
        : null,
      toothNumbers: treatment.toothNumbers,
      completedAt: treatment.endTime,
      quantity: 1,
      unitPrice: Number(treatment.cost || treatment.procedure?.basePrice || 0),
      taxable: true,
    }))

    // Calculate total unbilled amount
    const totalUnbilled = unbilledItems.reduce((sum, item) => sum + item.unitPrice, 0)

    return NextResponse.json({
      patient,
      treatments: unbilledItems,
      summary: {
        totalTreatments: unbilledItems.length,
        totalUnbilled,
      },
    })
  } catch (error) {
    logger.error({ err: error }, 'Error fetching unbilled treatments:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch unbilled treatments') },
      { status: 500 }
    )
  }
}
