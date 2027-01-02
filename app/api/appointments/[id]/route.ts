import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { handleCancellationWaitlist } from '@/lib/services/smart-scheduler'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'

// GET - Get single appointment
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params

    const appointment = await prisma.appointment.findFirst({
      where: { id, hospitalId },
      // What the appointment page shows. The patient's own page has the rest.
      include: {
        patient: {
          select: {
            id: true,
            patientId: true,
            firstName: true,
            lastName: true,
            phone: true,
            email: true,
            address: true,
            city: true,
            medicalHistory: {
              select: {
                hasAllergies: true,
                drugAllergies: true,
                hasDiabetes: true,
                hasHypertension: true,
                hasHeartDisease: true,
                currentMedications: true,
              },
            },
          },
        },
        doctor: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            specialization: true,
            phone: true,
          },
        },
        treatments: {
          select: {
            id: true,
            treatmentNo: true,
            status: true,
            procedure: { select: { name: true, code: true } },
          },
        },
        reminders: {
          select: {
            id: true,
            reminderType: true,
            status: true,
            scheduledFor: true,
            sentAt: true,
          },
        },
      },
    })

    if (!appointment) {
      return NextResponse.json(
        { error: await translateError('Appointment not found') },
        { status: 404 }
      )
    }

    return NextResponse.json(appointment)
  } catch (error) {
    logger.error({ err: error }, 'Error fetching appointment:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch appointment') },
      { status: 500 }
    )
  }
}

// PUT - Update appointment
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, hospitalId } = await requireAuthAndRole()

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params
    const body = await request.json()
    const {
      scheduledDate,
      scheduledTime,
      duration,
      chairNumber,
      appointmentType,
      status,
      priority,
      chiefComplaint,
      notes,
      doctorId,
    } = body

    // Check if appointment exists and belongs to this hospital
    const existingAppointment = await prisma.appointment.findFirst({
      where: { id, hospitalId },
    })

    if (!existingAppointment) {
      return NextResponse.json(
        { error: await translateError('Appointment not found') },
        { status: 404 }
      )
    }

    // A new doctor must work at this clinic
    if (doctorId !== undefined && doctorId !== existingAppointment.doctorId) {
      const doctor = await prisma.staff.findFirst({
        where: { id: String(doctorId), hospitalId },
        select: { id: true },
      })
      if (!doctor) {
        return NextResponse.json(
          { error: await translateError('Doctor not found') },
          { status: 404 }
        )
      }
    }

    // Build update data
    const updateData: any = {}

    if (scheduledDate !== undefined) {
      updateData.scheduledDate = new Date(scheduledDate)
    }
    if (scheduledTime !== undefined) updateData.scheduledTime = scheduledTime
    if (duration !== undefined) updateData.duration = duration
    if (chairNumber !== undefined) updateData.chairNumber = chairNumber
    if (appointmentType !== undefined) updateData.appointmentType = appointmentType
    if (status !== undefined) updateData.status = status
    if (priority !== undefined) updateData.priority = priority
    if (chiefComplaint !== undefined) updateData.chiefComplaint = chiefComplaint
    if (notes !== undefined) updateData.notes = notes
    if (doctorId !== undefined) updateData.doctorId = doctorId

    // If rescheduling, check for conflicts
    if (
      (scheduledDate || scheduledTime || doctorId) &&
      status !== 'CANCELLED' &&
      status !== 'NO_SHOW'
    ) {
      const checkDate = scheduledDate ? new Date(scheduledDate) : existingAppointment.scheduledDate
      const checkTime = scheduledTime || existingAppointment.scheduledTime
      const checkDoctorId = doctorId || existingAppointment.doctorId

      const conflictingAppointment = await prisma.appointment.findFirst({
        where: {
          hospitalId,
          id: { not: id },
          doctorId: checkDoctorId,
          scheduledDate: checkDate,
          scheduledTime: checkTime,
          status: {
            notIn: ['CANCELLED', 'NO_SHOW', 'RESCHEDULED'],
          },
        },
      })

      if (conflictingAppointment) {
        return NextResponse.json(
          { error: await translateError('Doctor already has an appointment at this time') },
          { status: 409 }
        )
      }
    }

    // Handle cancellation
    if (status === 'CANCELLED') {
      updateData.cancelledAt = new Date()
      if (body.cancellationReason) {
        updateData.cancellationReason = body.cancellationReason
      }
    }

    const appointment = await prisma.appointment.update({
      where: { id },
      data: updateData,
      include: {
        patient: {
          select: {
            id: true,
            patientId: true,
            firstName: true,
            lastName: true,
            phone: true,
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
    })

    // Smart Scheduler: When appointment is cancelled, notify matching waitlist patients
    if (status === 'CANCELLED' && existingAppointment.status !== 'CANCELLED') {
      try {
        const waitlistResult = await handleCancellationWaitlist({
          hospitalId,
          doctorId: existingAppointment.doctorId,
          scheduledDate: existingAppointment.scheduledDate,
          scheduledTime: existingAppointment.scheduledTime,
          duration: existingAppointment.duration,
        })

        if (waitlistResult.matchedPatients.length > 0) {
          // Return the waitlist notification info alongside the appointment
          return NextResponse.json({
            ...appointment,
            _waitlistNotifications: {
              patientsNotified: waitlistResult.matchedPatients.length,
              patients: waitlistResult.matchedPatients.map((p) => ({
                name: p.patientName,
                phone: p.patientPhone,
              })),
              slotDetails: waitlistResult.slotDetails,
            },
          })
        }
      } catch (err) {
        // Don't fail the cancellation if waitlist notification fails
        logger.error({ err }, 'Smart scheduler error:')
      }
    }

    return NextResponse.json(appointment)
  } catch (error) {
    logger.error({ err: error }, 'Error updating appointment:')
    return NextResponse.json(
      { error: await translateError('Failed to update appointment') },
      { status: 500 }
    )
  }
}

// DELETE - Delete appointment
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN', 'RECEPTIONIST'])

  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const { id } = await params

    // Check if appointment exists and belongs to this hospital
    const appointment = await prisma.appointment.findFirst({
      where: { id, hospitalId },
      include: { treatments: true },
    })

    if (!appointment) {
      return NextResponse.json(
        { error: await translateError('Appointment not found') },
        { status: 404 }
      )
    }

    // Don't allow deletion if treatments are linked
    if (appointment.treatments.length > 0) {
      return NextResponse.json(
        {
          error: await translateError(
            'Cannot delete appointment with linked treatments. Cancel it instead.'
          ),
        },
        { status: 400 }
      )
    }

    // From check-in on, the visit is part of the patient's record
    if (['CHECKED_IN', 'IN_PROGRESS', 'COMPLETED'].includes(appointment.status)) {
      return NextResponse.json(
        {
          error: await translateError(
            'Cannot delete an appointment once the patient has checked in'
          ),
        },
        { status: 400 }
      )
    }

    // Delete appointment (reminders will cascade)
    await prisma.appointment.delete({
      where: { id },
    })

    return NextResponse.json({ message: 'Appointment deleted successfully' })
  } catch (error) {
    logger.error({ err: error }, 'Error deleting appointment:')
    return NextResponse.json(
      { error: await translateError('Failed to delete appointment') },
      { status: 500 }
    )
  }
}
