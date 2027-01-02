import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { prisma } from '@/lib/prisma'
import { LabOrderStatus, QualityCheckStatus } from '@/lib/generated/prisma/enums'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { ALERT_SELECT, medicalHistoryFor } from '@/lib/medical-history'

// Only orders that have not been sent anywhere yet may be removed.
const DELETABLE_STATUSES: LabOrderStatus[] = [LabOrderStatus.CREATED, LabOrderStatus.CANCELLED]

// GET - Fetch single lab order by ID
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, user, hospitalId } = await requireAuthAndRole(['ADMIN', 'DOCTOR', 'LAB_TECH'])

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params

    const order = await prisma.labOrder.findFirst({
      where: { id, hospitalId, deletedAt: null },
      include: {
        labVendor: {
          select: {
            name: true,
            phone: true,
            email: true,
            address: true,
            avgTurnaround: true,
            rating: true,
          },
        },
        patient: {
          select: {
            patientId: true,
            firstName: true,
            lastName: true,
            phone: true,
            email: true,
            // For whoever handles the impression: allergies and infection risks
            medicalHistory: { select: ALERT_SELECT },
          },
        },
        history: {
          orderBy: { createdAt: 'desc' },
          include: { changedByUser: { select: { name: true } } },
        },
        documents: {
          orderBy: { createdAt: 'desc' },
          include: { uploadedByUser: { select: { name: true } } },
        },
      },
    })

    if (!order) {
      return NextResponse.json(
        { error: await translateError('Lab order not found') },
        { status: 404 }
      )
    }

    const createdByUser = order.createdBy
      ? await prisma.user.findUnique({
          where: { id: order.createdBy },
          select: { name: true },
        })
      : null

    const { labVendor, patient, history, documents, ...rest } = order

    return NextResponse.json({
      success: true,
      data: {
        ...rest,
        vendorName: labVendor.name,
        vendorPhone: labVendor.phone,
        vendorEmail: labVendor.email,
        vendorAddress: labVendor.address,
        avgTurnaroundDays: labVendor.avgTurnaround,
        vendorRating: labVendor.rating,
        patientCode: patient.patientId,
        firstName: patient.firstName,
        lastName: patient.lastName,
        patientName: `${patient.firstName} ${patient.lastName}`,
        patientPhone: patient.phone,
        patientEmail: patient.email,
        ...medicalHistoryFor(patient.medicalHistory, user.role),
        createdByName: createdByUser?.name ?? null,
        history: history.map(({ changedByUser, ...h }) => ({
          ...h,
          changedByName: changedByUser?.name ?? null,
        })),
        documents: documents.map(({ uploadedByUser, ...d }) => ({
          ...d,
          uploadedByName: uploadedByUser?.name ?? null,
        })),
      },
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Error fetching lab order:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch lab order') },
      { status: 500 }
    )
  }
}

// PUT - Update lab order
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId, session } = await requireAuthAndRole(['ADMIN', 'DOCTOR', 'LAB_TECH'])

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params
    const body = await request.json()

    const existing = await prisma.labOrder.findFirst({
      where: { id, hospitalId, deletedAt: null },
      select: { id: true, status: true },
    })

    if (!existing) {
      return NextResponse.json(
        { error: await translateError('Lab order not found') },
        { status: 404 }
      )
    }

    const currentStatus = existing.status

    const {
      patientId,
      labVendorId,
      workType,
      description,
      toothNumbers,
      shadeGuide,
      orderDate,
      expectedDate,
      sentDate,
      receivedDate,
      deliveredDate,
      estimatedCost,
      actualCost,
      status,
      qualityCheck,
      qualityNotes,
      priority,
      notes,
      specialInstructions,
    } = body

    if (!patientId || !labVendorId || !workType || !orderDate || estimatedCost == null) {
      return NextResponse.json(
        { error: await translateError('Missing required fields') },
        { status: 400 }
      )
    }

    // As when creating: both are this clinic's own
    const [patient, vendor] = await Promise.all([
      prisma.patient.findFirst({
        where: { id: String(patientId), hospitalId },
        select: { id: true },
      }),
      prisma.labVendor.findFirst({
        where: { id: String(labVendorId), hospitalId },
        select: { id: true },
      }),
    ])
    if (!patient) {
      return NextResponse.json(
        { error: await translateError('Patient not found') },
        { status: 404 }
      )
    }
    if (!vendor) {
      return NextResponse.json(
        { error: await translateError('Lab vendor not found') },
        { status: 404 }
      )
    }

    await prisma.$transaction(async (tx) => {
      await tx.labOrder.update({
        where: { id },
        data: {
          patient: { connect: { id: patientId } },
          labVendor: { connect: { id: labVendorId } },
          workType,
          description: description || null,
          toothNumbers: toothNumbers || null,
          shadeGuide: shadeGuide || null,
          orderDate: new Date(orderDate),
          expectedDate: expectedDate ? new Date(expectedDate) : null,
          sentDate: sentDate ? new Date(sentDate) : null,
          receivedDate: receivedDate ? new Date(receivedDate) : null,
          deliveredDate: deliveredDate ? new Date(deliveredDate) : null,
          estimatedCost,
          actualCost: actualCost ?? null,
          ...(status ? { status } : {}),
          qualityCheck: qualityCheck || QualityCheckStatus.PENDING,
          qualityNotes: qualityNotes || null,
          ...(priority ? { priority } : {}),
          notes: notes || null,
          specialInstructions: specialInstructions || null,
        },
      })

      if (status && status !== currentStatus) {
        await tx.labOrderHistory.create({
          data: {
            labOrderId: id,
            statusFrom: currentStatus,
            statusTo: status,
            changedBy: session?.user?.id ?? null,
            notes: `Status changed from ${currentStatus} to ${status}`,
          },
        })
      }
    })

    return NextResponse.json({ success: true, message: 'Lab order updated successfully' })
  } catch (error: any) {
    logger.error({ err: error }, 'Error updating lab order:')
    return NextResponse.json(
      { error: await translateError('Failed to update lab order') },
      { status: 500 }
    )
  }
}

// DELETE - Soft delete lab order
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'DOCTOR', 'LAB_TECH'])

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params

    const existing = await prisma.labOrder.findFirst({
      where: { id, hospitalId, deletedAt: null },
      select: { id: true, status: true },
    })

    if (!existing) {
      return NextResponse.json(
        { error: await translateError('Lab order not found') },
        { status: 404 }
      )
    }

    if (!DELETABLE_STATUSES.includes(existing.status)) {
      return NextResponse.json(
        {
          error: await translateError(
            'Cannot delete lab order that is in progress. Please cancel it first.'
          ),
        },
        { status: 400 }
      )
    }

    await prisma.labOrder.update({
      where: { id },
      data: { deletedAt: new Date() },
    })

    return NextResponse.json({ success: true, message: 'Lab order deleted successfully' })
  } catch (error: any) {
    logger.error({ err: error }, 'Error deleting lab order:')
    return NextResponse.json(
      { error: await translateError('Failed to delete lab order') },
      { status: 500 }
    )
  }
}
