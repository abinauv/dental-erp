/**
 * Appointment commands for the AI assistant: book, cancel, reschedule,
 * complete and list.
 */

import { prisma } from '@/lib/prisma'
import { findPatient, findDoctor, nextNumber } from './shared'

export async function execBookAppointment(params: Record<string, string>, hospitalId: string) {
  const patient = await findPatient(hospitalId, params.patientName)
  if (!patient)
    return {
      success: false,
      message: `Patient "${params.patientName}" not found. Create them first using the create_patient action.`,
    }

  const doctor = await findDoctor(hospitalId, params.doctorName)
  if (!doctor)
    return {
      success: false,
      message: params.doctorName
        ? `Doctor "${params.doctorName}" not found.`
        : 'No doctors available.',
    }

  const date = params.date || new Date().toISOString().split('T')[0]
  const time = params.time || '10:00'

  const conflict = await prisma.appointment.findFirst({
    where: {
      hospitalId,
      doctorId: doctor.id,
      scheduledDate: new Date(date + 'T00:00:00'),
      scheduledTime: time,
      status: { in: ['SCHEDULED', 'CONFIRMED', 'CHECKED_IN'] },
    },
  })
  if (conflict) {
    return {
      success: false,
      message: `Dr. ${doctor.firstName} already has a booking at ${time} on ${date}. Pick another time.`,
    }
  }

  const appointmentNo = await nextNumber(hospitalId, 'appointment', 'APT')

  await prisma.appointment.create({
    data: {
      hospitalId,
      appointmentNo,
      patientId: patient.id,
      doctorId: doctor.id,
      scheduledDate: new Date(date + 'T00:00:00'),
      scheduledTime: time,
      duration: params.duration ? parseInt(params.duration) : 30,
      appointmentType: (params.type as any) || 'CONSULTATION',
      status: 'SCHEDULED',
      priority: params.type === 'EMERGENCY' ? 'URGENT' : 'NORMAL',
      chiefComplaint: params.complaint || undefined,
    },
  })

  return {
    success: true,
    message: `Appointment ${appointmentNo} booked for ${patient.firstName} ${patient.lastName} with Dr. ${doctor.firstName} on ${date} at ${time}.`,
  }
}

export async function execCancelAppointment(params: Record<string, string>, hospitalId: string) {
  let appointment
  if (params.appointmentNo) {
    appointment = await prisma.appointment.findFirst({
      where: {
        hospitalId,
        appointmentNo: params.appointmentNo,
        status: { in: ['SCHEDULED', 'CONFIRMED'] },
      },
      include: {
        patient: { select: { firstName: true, lastName: true } },
        doctor: { select: { firstName: true } },
      },
    })
  } else if (params.patientName) {
    const patient = await findPatient(hospitalId, params.patientName)
    if (!patient) return { success: false, message: `Patient "${params.patientName}" not found.` }
    appointment = await prisma.appointment.findFirst({
      where: { hospitalId, patientId: patient.id, status: { in: ['SCHEDULED', 'CONFIRMED'] } },
      include: {
        patient: { select: { firstName: true, lastName: true } },
        doctor: { select: { firstName: true } },
      },
      orderBy: { scheduledDate: 'asc' },
    })
  }
  if (!appointment) return { success: false, message: 'No upcoming appointment found to cancel.' }

  await prisma.appointment.update({
    where: { id: appointment.id },
    data: {
      status: 'CANCELLED',
      cancelledAt: new Date(),
      cancellationReason: params.reason || 'Cancelled via AI chat',
    },
  })

  return {
    success: true,
    message: `Appointment ${appointment.appointmentNo} for ${appointment.patient.firstName} ${appointment.patient.lastName} on ${appointment.scheduledDate.toISOString().split('T')[0]} at ${appointment.scheduledTime} has been cancelled.`,
  }
}

export async function execRescheduleAppointment(
  params: Record<string, string>,
  hospitalId: string
) {
  if (!params.newDate && !params.newTime) {
    return { success: false, message: 'Provide a new date and/or time to reschedule.' }
  }

  let appointment
  if (params.appointmentNo) {
    appointment = await prisma.appointment.findFirst({
      where: {
        hospitalId,
        appointmentNo: params.appointmentNo,
        status: { in: ['SCHEDULED', 'CONFIRMED'] },
      },
      include: {
        patient: { select: { firstName: true, lastName: true } },
        doctor: { select: { firstName: true, id: true } },
      },
    })
  } else if (params.patientName) {
    const patient = await findPatient(hospitalId, params.patientName)
    if (!patient) return { success: false, message: `Patient "${params.patientName}" not found.` }
    appointment = await prisma.appointment.findFirst({
      where: { hospitalId, patientId: patient.id, status: { in: ['SCHEDULED', 'CONFIRMED'] } },
      include: {
        patient: { select: { firstName: true, lastName: true } },
        doctor: { select: { firstName: true, id: true } },
      },
      orderBy: { scheduledDate: 'asc' },
    })
  }
  if (!appointment)
    return { success: false, message: 'No upcoming appointment found to reschedule.' }

  const newDate = params.newDate || appointment.scheduledDate.toISOString().split('T')[0]
  const newTime = params.newTime || appointment.scheduledTime

  // Check conflict on new slot
  const conflict = await prisma.appointment.findFirst({
    where: {
      hospitalId,
      doctorId: appointment.doctor.id,
      scheduledDate: new Date(newDate + 'T00:00:00'),
      scheduledTime: newTime,
      status: { in: ['SCHEDULED', 'CONFIRMED', 'CHECKED_IN'] },
      id: { not: appointment.id },
    },
  })
  if (conflict) {
    return {
      success: false,
      message: `Dr. ${appointment.doctor.firstName} already has a booking at ${newTime} on ${newDate}.`,
    }
  }

  await prisma.appointment.update({
    where: { id: appointment.id },
    data: {
      scheduledDate: new Date(newDate + 'T00:00:00'),
      scheduledTime: newTime,
      status: 'RESCHEDULED',
    },
  })

  return {
    success: true,
    message: `Appointment ${appointment.appointmentNo} for ${appointment.patient.firstName} ${appointment.patient.lastName} rescheduled to ${newDate} at ${newTime}.`,
  }
}

export async function execCompleteAppointment(params: Record<string, string>, hospitalId: string) {
  let appointment
  if (params.appointmentNo) {
    appointment = await prisma.appointment.findFirst({
      where: {
        hospitalId,
        appointmentNo: params.appointmentNo,
        status: { in: ['SCHEDULED', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'] },
      },
      include: { patient: { select: { firstName: true, lastName: true } } },
    })
  } else if (params.patientName) {
    const patient = await findPatient(hospitalId, params.patientName)
    if (!patient) return { success: false, message: `Patient "${params.patientName}" not found.` }
    appointment = await prisma.appointment.findFirst({
      where: {
        hospitalId,
        patientId: patient.id,
        status: { in: ['SCHEDULED', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'] },
      },
      include: { patient: { select: { firstName: true, lastName: true } } },
      orderBy: { scheduledDate: 'desc' },
    })
  }
  if (!appointment) return { success: false, message: 'No active appointment found to complete.' }

  await prisma.appointment.update({
    where: { id: appointment.id },
    data: { status: 'COMPLETED', checkedOutAt: new Date() },
  })

  return {
    success: true,
    message: `Appointment ${appointment.appointmentNo} for ${appointment.patient.firstName} ${appointment.patient.lastName} marked as completed.`,
  }
}

export async function execShowAppointments(params: Record<string, string>, hospitalId: string) {
  const date = params.date || new Date().toISOString().split('T')[0]
  const where: any = { hospitalId, scheduledDate: new Date(date + 'T00:00:00') }
  if (params.status) where.status = params.status
  if (params.doctorName) {
    const doctor = await findDoctor(hospitalId, params.doctorName)
    if (doctor) where.doctorId = doctor.id
  }

  const appts = await prisma.appointment.findMany({
    where,
    include: {
      patient: { select: { firstName: true, lastName: true } },
      doctor: { select: { firstName: true, lastName: true } },
    },
    orderBy: { scheduledTime: 'asc' },
  })
  return {
    success: true,
    date,
    count: appts.length,
    appointments: appts.map((a) => ({
      appointmentNo: a.appointmentNo,
      time: a.scheduledTime,
      patient: `${a.patient.firstName} ${a.patient.lastName}`,
      doctor: `Dr. ${a.doctor.firstName} ${a.doctor.lastName}`,
      type: a.appointmentType,
      status: a.status,
    })),
  }
}

// ---------------------------------------------------------------------------
// 3. TREATMENT & CLINICAL
// ---------------------------------------------------------------------------
