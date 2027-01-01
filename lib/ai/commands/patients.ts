/**
 * Patient commands for the AI assistant: create, update, search, and a
 * one-patient overview.
 */

import { prisma } from '@/lib/prisma'
import { findPatient, nextNumber } from './shared'

export async function execCreatePatient(params: Record<string, string>, hospitalId: string) {
  if (!params.firstName || !params.lastName) {
    return { success: false, message: 'First name and last name are required to create a patient.' }
  }
  if (!params.phone) {
    return { success: false, message: 'Phone number is required to create a patient.' }
  }

  // Check for duplicates
  const existing = await prisma.patient.findFirst({
    where: {
      hospitalId,
      firstName: { contains: params.firstName },
      lastName: { contains: params.lastName },
      phone: params.phone,
    },
  })
  if (existing) {
    return {
      success: false,
      message: `A patient named ${existing.firstName} ${existing.lastName} with phone ${existing.phone} already exists (ID: ${existing.patientId}).`,
    }
  }

  const patientId = await nextNumber(hospitalId, 'patient', 'PAT')

  const patient = await prisma.patient.create({
    data: {
      hospitalId,
      patientId,
      firstName: params.firstName,
      lastName: params.lastName,
      phone: params.phone,
      age: params.age ? parseInt(params.age) : undefined,
      gender: (params.gender as any) || undefined,
      email: params.email || undefined,
      address: params.address || undefined,
      city: params.city || undefined,
      bloodGroup: (params.bloodGroup as any) || undefined,
      dateOfBirth: params.dateOfBirth ? new Date(params.dateOfBirth) : undefined,
    },
  })

  return {
    success: true,
    message: `Patient created: ${patient.firstName} ${patient.lastName} (ID: ${patient.patientId}, Phone: ${patient.phone}).`,
    patientId: patient.patientId,
  }
}

export async function execUpdatePatient(params: Record<string, string>, hospitalId: string) {
  const patient = await findPatient(hospitalId, params.query)
  if (!patient) return { success: false, message: `Patient "${params.query}" not found.` }

  const data: any = {}
  if (params.phone) data.phone = params.phone
  if (params.email) data.email = params.email
  if (params.address) data.address = params.address
  if (params.city) data.city = params.city
  if (params.age) data.age = parseInt(params.age)
  if (params.firstName) data.firstName = params.firstName
  if (params.lastName) data.lastName = params.lastName
  if (params.gender) data.gender = params.gender
  if (params.bloodGroup) data.bloodGroup = params.bloodGroup

  if (Object.keys(data).length === 0) {
    return { success: false, message: 'No fields provided to update.' }
  }

  await prisma.patient.update({ where: { id: patient.id }, data })

  return {
    success: true,
    message: `Updated patient ${patient.firstName} ${patient.lastName}: ${Object.keys(data).join(', ')} changed.`,
  }
}

export async function execSearchPatients(params: Record<string, string>, hospitalId: string) {
  const where: any = { hospitalId }
  if (params.query) {
    where.OR = [
      { firstName: { contains: params.query } },
      { lastName: { contains: params.query } },
      { phone: { contains: params.query } },
      { patientId: params.query },
    ]
  }
  if (params.gender) where.gender = params.gender
  if (params.minAge) where.age = { gte: parseInt(params.minAge) }

  const patients = await prisma.patient.findMany({
    where,
    select: {
      patientId: true,
      firstName: true,
      lastName: true,
      phone: true,
      age: true,
      gender: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 20,
  })

  return {
    success: true,
    count: patients.length,
    patients: patients.map((p) => ({
      id: p.patientId,
      name: `${p.firstName} ${p.lastName}`,
      phone: p.phone,
      age: p.age,
      gender: p.gender,
    })),
  }
}

// ---------------------------------------------------------------------------
// 2. APPOINTMENT MANAGEMENT
// ---------------------------------------------------------------------------

export async function execCheckPatient(params: Record<string, string>, hospitalId: string) {
  const q = params.query
  const patient = await prisma.patient.findFirst({
    where: {
      hospitalId,
      OR: [
        { patientId: q },
        { firstName: { contains: q } },
        { lastName: { contains: q } },
        { phone: { contains: q } },
      ],
    },
    include: {
      medicalHistory: true,
      treatmentPlans: { orderBy: { createdAt: 'desc' }, take: 3 },
      appointments: { orderBy: { scheduledDate: 'desc' }, take: 3 },
      invoices: { where: { status: { in: ['PENDING', 'PARTIALLY_PAID', 'OVERDUE'] } } },
    },
  })
  if (!patient) return { success: false, message: `Patient "${q}" not found.` }

  const flags: string[] = []
  if (patient.medicalHistory) {
    const h = patient.medicalHistory
    if (h.drugAllergies) flags.push(`Allergies: ${h.drugAllergies}`)
    if (h.hasDiabetes) flags.push('Diabetes')
    if (h.hasHypertension) flags.push('Hypertension')
    if (h.isPregnant) flags.push('Pregnant')
    if (h.hasBleedingDisorder) flags.push('Bleeding Disorder')
  }

  return {
    success: true,
    summary: {
      name: `${patient.firstName} ${patient.lastName}`,
      id: patient.patientId,
      age: patient.age,
      phone: patient.phone,
      gender: patient.gender,
      email: patient.email,
      medicalFlags: flags,
      outstandingBalance: `₹${patient.invoices.reduce((s, i) => s + Number(i.balanceAmount), 0).toLocaleString('en-IN')}`,
      recentAppointments: patient.appointments.map(
        (a) => `${a.scheduledDate.toISOString().split('T')[0]} – ${a.appointmentType} (${a.status})`
      ),
      treatmentPlans: patient.treatmentPlans.map((tp) => `${tp.title} – ${tp.status}`),
    },
  }
}

// ---------------------------------------------------------------------------
// Dispatcher — maps intent name to executor
// ---------------------------------------------------------------------------
