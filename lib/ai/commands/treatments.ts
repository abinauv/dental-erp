/**
 * Treatment commands for the AI assistant: record, complete and list.
 */

import { prisma } from '@/lib/prisma'
import { findPatient, findDoctor, nextNumber } from './shared'

export async function execCreateTreatment(params: Record<string, string>, hospitalId: string) {
  const patient = await findPatient(hospitalId, params.patientName)
  if (!patient) return { success: false, message: `Patient "${params.patientName}" not found.` }

  const procedure = await prisma.procedure.findFirst({
    where: {
      hospitalId,
      isActive: true,
      OR: [{ name: { contains: params.procedureName } }, { code: params.procedureName }],
    },
  })
  if (!procedure)
    return {
      success: false,
      message: `Procedure "${params.procedureName}" not found. Check the procedure list.`,
    }

  const doctor = await findDoctor(hospitalId, params.doctorName)
  if (!doctor)
    return {
      success: false,
      message: params.doctorName
        ? `Doctor "${params.doctorName}" not found.`
        : 'No doctors available.',
    }

  const treatmentNo = await nextNumber(hospitalId, 'treatment', 'TRT')

  const treatment = await prisma.treatment.create({
    data: {
      hospitalId,
      treatmentNo,
      patientId: patient.id,
      procedureId: procedure.id,
      doctorId: doctor.id,
      cost: params.cost ? parseFloat(params.cost) : Number(procedure.basePrice),
      status: 'IN_PROGRESS',
      chiefComplaint: params.complaint || undefined,
      diagnosis: params.diagnosis || undefined,
      toothNumbers: params.toothNumbers || undefined,
    },
  })

  return {
    success: true,
    message: `Treatment ${treatment.treatmentNo} created: ${procedure.name} for ${patient.firstName} ${patient.lastName} by Dr. ${doctor.firstName}. Cost: ₹${Number(treatment.cost).toLocaleString('en-IN')}.`,
  }
}

export async function execCompleteTreatment(params: Record<string, string>, hospitalId: string) {
  let treatment
  if (params.treatmentNo) {
    treatment = await prisma.treatment.findFirst({
      where: {
        hospitalId,
        treatmentNo: params.treatmentNo,
        status: { in: ['PLANNED', 'IN_PROGRESS'] },
      },
      include: {
        patient: { select: { firstName: true, lastName: true } },
        procedure: { select: { name: true } },
      },
    })
  } else if (params.patientName) {
    const patient = await findPatient(hospitalId, params.patientName)
    if (!patient) return { success: false, message: `Patient "${params.patientName}" not found.` }
    treatment = await prisma.treatment.findFirst({
      where: { hospitalId, patientId: patient.id, status: { in: ['PLANNED', 'IN_PROGRESS'] } },
      include: {
        patient: { select: { firstName: true, lastName: true } },
        procedure: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
    })
  }
  if (!treatment) return { success: false, message: 'No active treatment found to complete.' }

  await prisma.treatment.update({
    where: { id: treatment.id },
    data: {
      status: 'COMPLETED',
      endTime: new Date(),
      procedureNotes: params.notes || undefined,
      followUpRequired: params.followUpDate ? true : false,
      followUpDate: params.followUpDate ? new Date(params.followUpDate) : undefined,
    },
  })

  return {
    success: true,
    message: `Treatment ${treatment.treatmentNo} (${treatment.procedure.name}) for ${treatment.patient.firstName} ${treatment.patient.lastName} marked as completed.`,
  }
}

export async function execShowTreatments(params: Record<string, string>, hospitalId: string) {
  const where: any = { hospitalId }
  if (params.patientName) {
    const patient = await findPatient(hospitalId, params.patientName)
    if (patient) where.patientId = patient.id
  }
  if (params.status) where.status = params.status

  const treatments = await prisma.treatment.findMany({
    where,
    include: {
      patient: { select: { firstName: true, lastName: true } },
      procedure: { select: { name: true } },
      doctor: { select: { firstName: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 15,
  })

  return {
    success: true,
    count: treatments.length,
    treatments: treatments.map((t) => ({
      treatmentNo: t.treatmentNo,
      patient: `${t.patient.firstName} ${t.patient.lastName}`,
      procedure: t.procedure.name,
      doctor: `Dr. ${t.doctor.firstName}`,
      cost: `₹${Number(t.cost).toLocaleString('en-IN')}`,
      status: t.status,
      date: t.createdAt.toISOString().split('T')[0],
    })),
  }
}

// ---------------------------------------------------------------------------
// 4. BILLING & PAYMENTS
// ---------------------------------------------------------------------------
